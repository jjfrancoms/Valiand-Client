//! Contenido de una instancia (mods, packs, shaders) y verificación de integridad.

use super::instance_root;
use serde::Serialize;
use sha2::{Digest, Sha256};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentEntry {
    pub name: String,
    pub kind: String,
    pub enabled: bool,
    pub size: u64,
    pub sha256: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrityReport {
    pub valid: bool,
    pub verified_files: usize,
    pub missing_files: Vec<String>,
    pub modified_files: Vec<String>,
    pub unmanaged_files: Vec<String>,
    pub summary: String,
}

pub(crate) fn content_directory(instance_id: &str, kind: &str) -> Result<PathBuf, String> {
    let folder = match kind {
        "mod" => "mods",
        "resourcepack" => "resourcepacks",
        "shader" => "shaderpacks",
        "datapack" => "datapacks",
        _ => return Err("Tipo de contenido no válido".into()),
    };
    Ok(instance_root(instance_id)?.join(folder))
}

#[tauri::command]
pub fn list_instance_content(instance_id: String) -> Result<Vec<ContentEntry>, String> {
    let mut output = Vec::new();
    for (kind, folder) in [
        ("mod", "mods"),
        ("resourcepack", "resourcepacks"),
        ("shader", "shaderpacks"),
        ("datapack", "datapacks"),
    ] {
        let instance = instance_root(&instance_id)?;
        let root = instance.join(folder);
        if !root.exists() {
            continue;
        }
        let active_packs = crate::content::active_resource_packs(
            &fs::read_to_string(instance.join("options.txt")).unwrap_or_default(),
        );
        let active_shader = crate::content::active_shader(
            &fs::read_to_string(instance.join("config").join("iris.properties"))
                .unwrap_or_default(),
        );
        for entry in fs::read_dir(root)
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
        {
            if !entry.path().is_file() {
                continue;
            }
            let bytes = fs::read(entry.path()).map_err(|e| e.to_string())?;
            let raw = entry.file_name().to_string_lossy().into_owned();
            let renamed_off = raw.ends_with(".disabled") || raw.ends_with(".profile-disabled");
            let enabled = match kind {
                "resourcepack" => {
                    !renamed_off && active_packs.contains(&crate::content::pack_id(&raw))
                }
                "shader" => !renamed_off && active_shader.as_deref() == Some(raw.as_str()),
                _ => !renamed_off,
            };
            output.push(ContentEntry {
                name: raw,
                kind: kind.into(),
                enabled,
                size: bytes.len() as u64,
                sha256: format!("{:x}", Sha256::digest(&bytes)),
            });
        }
    }
    output.sort_by(|a, b| a.kind.cmp(&b.kind).then(a.name.cmp(&b.name)));
    Ok(output)
}

#[tauri::command]
pub fn verify_instance_integrity(instance_id: String) -> Result<IntegrityReport, String> {
    if crate::network::is_server_instance(&instance_id) {
        return verify_server_instance(&instance_id);
    }
    let mods = instance_root(&instance_id)?.join("mods");
    let manifest_path = mods.join(".valiand-mods.json");
    if !manifest_path.exists() {
        return Ok(IntegrityReport {
            valid: true,
            verified_files: 0,
            missing_files: Vec::new(),
            modified_files: Vec::new(),
            unmanaged_files: Vec::new(),
            summary: "La instancia aún no tiene un manifiesto administrado por Valiand".into(),
        });
    }
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest_path).map_err(|e| e.to_string())?)
            .map_err(|e| format!("Manifiesto de mods inválido: {e}"))?;
    let files = manifest["files"]
        .as_array()
        .ok_or("El manifiesto no contiene archivos")?;
    let mut expected = std::collections::HashSet::new();
    let mut missing = Vec::new();
    let mut modified = Vec::new();
    let mut verified = 0;
    for item in files {
        let Some(name) = item["filename"].as_str() else {
            continue;
        };
        expected.insert(name.to_string());
        let path = mods.join(name);
        if !path.exists() {
            missing.push(name.into());
            continue;
        }
        let expected_sha1 = item["sha1"].as_str().unwrap_or("");
        let actual = format!(
            "{:x}",
            sha1::Sha1::digest(&fs::read(path).map_err(|e| e.to_string())?)
        );
        if !expected_sha1.is_empty() && actual != expected_sha1 {
            modified.push(name.into());
        } else {
            verified += 1;
        }
    }
    let mut unmanaged = Vec::new();
    if mods.exists() {
        for entry in fs::read_dir(&mods)
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
        {
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.path().extension().and_then(|value| value.to_str()) == Some("jar")
                && !expected.contains(&name)
            {
                unmanaged.push(name);
            }
        }
    }
    let valid = missing.is_empty() && modified.is_empty();
    let summary = if valid {
        format!("{verified} archivos administrados verificados")
    } else {
        format!(
            "{} ausentes y {} modificados",
            missing.len(),
            modified.len()
        )
    };
    Ok(IntegrityReport {
        valid,
        verified_files: verified,
        missing_files: missing,
        modified_files: modified,
        unmanaged_files: unmanaged,
        summary,
    })
}

/// Los servidores de la red no usan el manifiesto de Valiand: se comparan con
/// lo que instaló su última sincronización.
pub(crate) fn verify_server_instance(instance_id: &str) -> Result<IntegrityReport, String> {
    let Some(check) = crate::network::verify_server_files(&instance_root(instance_id)?)? else {
        return Ok(IntegrityReport {
            valid: true,
            verified_files: 0,
            missing_files: Vec::new(),
            modified_files: Vec::new(),
            unmanaged_files: Vec::new(),
            summary: "Este servidor todavía no se descargó; se prepara al pulsar Jugar".into(),
        });
    };
    let valid = check.missing.is_empty() && check.modified.is_empty();
    let summary = if valid {
        format!("{} archivos del servidor verificados", check.verified)
    } else {
        format!(
            "{} ausentes y {} modificados respecto a lo que publicó el servidor",
            check.missing.len(),
            check.modified.len()
        )
    };
    Ok(IntegrityReport {
        valid,
        verified_files: check.verified,
        missing_files: check.missing,
        modified_files: check.modified,
        unmanaged_files: check.unmanaged_mods,
        summary,
    })
}

pub(crate) fn rename_without_overwrite(from: &Path, to: &Path) -> Result<(), String> {
    if from == to {
        return Ok(());
    }
    if to.exists() {
        return Err(format!(
            "Ya existe {}; quítalo antes para no sobrescribirlo",
            to.file_name().unwrap_or_default().to_string_lossy()
        ));
    }
    fs::rename(from, to).map_err(|e| e.to_string())
}

pub(crate) fn strip_disabled(name: &str) -> &str {
    name.strip_suffix(".disabled")
        .or_else(|| name.strip_suffix(".profile-disabled"))
        .unwrap_or(name)
}

#[tauri::command]
pub fn toggle_instance_content(
    instance_id: String,
    kind: String,
    name: String,
    enabled: bool,
) -> Result<String, String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("Nombre de archivo no válido".into());
    }
    if kind != "resourcepack" && kind != "shader" {
        crate::network::ensure_user_managed(&instance_id)?;
    }
    let root = content_directory(&instance_id, &kind)?;
    let current = root.join(&name);
    if !current.is_file() {
        return Err("Ese archivo ya no existe; actualiza la lista".into());
    }
    let instance = instance_root(&instance_id)?;
    match kind.as_str() {
        "resourcepack" => {
            // Un pack renombrado por versiones anteriores vuelve a su nombre.
            let file_name = strip_disabled(&name).to_string();
            rename_without_overwrite(&current, &root.join(&file_name))?;
            crate::content::update_text_file(&instance.join("options.txt"), |options| {
                crate::content::set_resource_pack(options, &file_name, enabled)
            })?;
            Ok(file_name)
        }
        "shader" => {
            let file_name = strip_disabled(&name).to_string();
            rename_without_overwrite(&current, &root.join(&file_name))?;
            crate::content::update_text_file(
                &instance.join("config").join("iris.properties"),
                |properties| crate::content::set_shader(properties, &file_name, enabled),
            )?;
            Ok(file_name)
        }
        _ => {
            let target = if enabled {
                root.join(strip_disabled(&name))
            } else if name.ends_with(".disabled") || name.ends_with(".profile-disabled") {
                current.clone()
            } else {
                root.join(format!("{name}.disabled"))
            };
            rename_without_overwrite(&current, &target)?;
            Ok(target
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned())
        }
    }
}
