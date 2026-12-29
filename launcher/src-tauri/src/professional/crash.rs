//! Análisis de cierres inesperados y modo seguro.

use super::backups::create_instance_backup;
use super::instance_root;
use serde::Serialize;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::{fs, io::Read, path::PathBuf};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashAnalysis {
    pub detected: bool,
    pub summary: String,
    pub suspected_mods: Vec<String>,
    pub actions: Vec<String>,
}

#[tauri::command]
pub fn analyze_latest_crash(instance_id: String) -> Result<CrashAnalysis, String> {
    let root = instance_root(&instance_id)?;
    let candidates = [root.join("crash-reports"), root.join("logs")];
    let mut latest: Option<PathBuf> = None;
    for directory in candidates {
        if !directory.exists() {
            continue;
        }
        for entry in fs::read_dir(directory)
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
        {
            if entry.path().is_file()
                && latest
                    .as_ref()
                    .map(|p| {
                        entry.metadata().ok().and_then(|m| m.modified().ok())
                            > fs::metadata(p).ok().and_then(|m| m.modified().ok())
                    })
                    .unwrap_or(true)
            {
                latest = Some(entry.path());
            }
        }
    }
    let Some(path) = latest else {
        return Ok(CrashAnalysis {
            detected: false,
            summary: "No se encontraron cierres registrados".into(),
            suspected_mods: Vec::new(),
            actions: Vec::new(),
        });
    };
    let mut text = String::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(2_000_000)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    let mut mods = Vec::new();
    for line in text.lines() {
        let lower = line.to_lowercase();
        if (lower.contains("mod") || lower.contains("mixin"))
            && (lower.contains("caused by")
                || lower.contains("failed")
                || lower.contains("exception"))
        {
            let sample = line.trim().chars().take(140).collect::<String>();
            if !mods.contains(&sample) {
                mods.push(sample);
            }
            if mods.len() == 5 {
                break;
            }
        }
    }
    let summary = if text.contains("OutOfMemoryError") {
        "Minecraft agotó la memoria asignada"
    } else if text.contains("MixinApplyError") {
        "Un mod o mixin es incompatible"
    } else if text.contains("UnsupportedClassVersionError") {
        "La versión de Java no es compatible"
    } else {
        "Minecraft terminó con un error registrado"
    };
    Ok(CrashAnalysis {
        detected: true,
        summary: summary.into(),
        suspected_mods: mods,
        actions: vec![
            "Crear respaldo".into(),
            "Desactivar contenido sospechoso".into(),
            "Reparar archivos oficiales".into(),
        ],
    })
}

#[tauri::command]
pub fn enable_safe_mode(instance_id: String) -> Result<String, String> {
    let mods = instance_root(&instance_id)?.join("mods");
    if !mods.exists() {
        return Err("La instancia no contiene mods".into());
    }
    let backup = create_instance_backup(instance_id.clone())?;
    let mut disabled = 0;
    for entry in fs::read_dir(&mods)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
    {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let essential = name.contains("fabric-api")
            || name.contains("fabricloader")
            || name.contains("valiand-client");
        if path.extension().and_then(|v| v.to_str()) == Some("jar") && !essential {
            fs::rename(&path, path.with_extension("jar.disabled")).map_err(|e| e.to_string())?;
            disabled += 1;
        }
    }
    Ok(format!(
        "Modo seguro activado: {disabled} mods desactivados. Respaldo: {backup}"
    ))
}
