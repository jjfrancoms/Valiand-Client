//! Perfiles de rendimiento, limpieza, impacto de mods y benchmark.

use super::backups::{create_instance_backup, tree_size};
use super::{data_root, instance_root};
use serde::Serialize;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkReport {
    pub available: bool,
    pub average_fps: u64,
    pub one_percent_low: u64,
    pub memory_used_mb: u64,
    pub samples: u64,
    pub recommendation: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModImpactReport {
    pub mod_count: usize,
    pub total_size_mb: f64,
    pub likely_visual_cost: Vec<String>,
    pub large_files: Vec<String>,
    pub recommendation: String,
}

pub(crate) fn remove_temporary_files(root: &Path) -> Result<u64, String> {
    if !root.exists() {
        return Ok(0);
    }
    let mut removed = 0;
    for entry in fs::read_dir(root)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
    {
        let path = entry.path();
        if path.is_dir() {
            if entry.file_name() == ".valiand-stage" {
                removed += tree_size(&path);
                fs::remove_dir_all(path).map_err(|e| e.to_string())?;
            } else {
                removed += remove_temporary_files(&path)?;
            }
        } else if path.extension().and_then(|value| value.to_str()) == Some("download") {
            removed += path.metadata().map(|value| value.len()).unwrap_or(0);
            fs::remove_file(path).map_err(|e| e.to_string())?;
        }
    }
    Ok(removed)
}

#[tauri::command]
pub fn clean_safe_caches(instance_id: String) -> Result<String, String> {
    let mut bytes = remove_temporary_files(&instance_root(&instance_id)?)?;
    let cache = data_root()?.join("cache");
    if cache.exists() {
        bytes += tree_size(&cache);
        fs::remove_dir_all(cache).map_err(|e| e.to_string())?;
    }
    Ok(format!(
        "Caché temporal limpiada: {:.1} MB",
        bytes as f64 / 1_048_576.0
    ))
}

#[tauri::command]
pub fn apply_profile_content_policy(
    instance_id: String,
    profile: String,
) -> Result<String, String> {
    crate::network::ensure_user_managed(&instance_id)?;
    let root = instance_root(&instance_id)?;
    let mods = root.join("mods");
    let shaders = root.join("shaderpacks");
    let lightweight = matches!(
        profile.to_ascii_uppercase().as_str(),
        "COMPETITIVE"
            | "COMPETITIVO"
            | "MAX"
            | "MAX_FPS"
            | "MEMORY_SAVER"
            | "RAM_MINIMA"
            | "BATTERY"
            | "BATERIA"
    );
    let expensive = [
        "xaero",
        "minimap",
        "lambdynamiclights",
        "dynamiclights",
        "capes",
        "iris",
        "continuity",
    ];
    let mut changes: Vec<(PathBuf, PathBuf)> = Vec::new();
    for directory in [&mods, &shaders] {
        if !directory.exists() {
            continue;
        }
        for entry in fs::read_dir(directory)
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
        {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if lightweight {
                let costly =
                    directory == &shaders || expensive.iter().any(|needle| name.contains(needle));
                if costly && !name.ends_with(".profile-disabled") {
                    changes.push((
                        path.clone(),
                        PathBuf::from(format!("{}.profile-disabled", path.display())),
                    ));
                }
            } else if name.ends_with(".profile-disabled") {
                let restored =
                    PathBuf::from(path.to_string_lossy().trim_end_matches(".profile-disabled"));
                changes.push((path, restored));
            }
        }
    }
    if changes.is_empty() {
        return Ok("El contenido ya coincide con el perfil".into());
    }
    create_instance_backup(instance_id)?;
    for (source, destination) in &changes {
        fs::rename(source, destination).map_err(|e| e.to_string())?;
    }
    Ok(format!(
        "Perfil aplicado: {} elementos visuales ajustados",
        changes.len()
    ))
}

#[tauri::command]
pub fn analyze_mod_impact(instance_id: String) -> Result<ModImpactReport, String> {
    let mods = instance_root(&instance_id)?.join("mods");
    if !mods.exists() {
        return Ok(ModImpactReport {
            mod_count: 0,
            total_size_mb: 0.0,
            likely_visual_cost: Vec::new(),
            large_files: Vec::new(),
            recommendation: "No hay mods instalados".into(),
        });
    }
    let visual_markers = [
        "shader",
        "iris",
        "minimap",
        "dynamiclight",
        "continuity",
        "capes",
        "replay",
    ];
    let mut count = 0;
    let mut total = 0;
    let mut visual = Vec::new();
    let mut large = Vec::new();
    for entry in fs::read_dir(mods)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
    {
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("jar") {
            continue;
        }
        count += 1;
        let size = path.metadata().map(|value| value.len()).unwrap_or(0);
        total += size;
        let name = entry.file_name().to_string_lossy().into_owned();
        let lower = name.to_ascii_lowercase();
        if visual_markers.iter().any(|marker| lower.contains(marker)) {
            visual.push(name.clone());
        }
        if size > 12 * 1_048_576 {
            large.push(name);
        }
    }
    let recommendation = if visual.len() > 3 {
        "El perfil competitivo puede desactivar temporalmente varios mods visuales"
    } else if count > 45 {
        "La instancia contiene muchos mods; compara el benchmark con modo seguro"
    } else if !large.is_empty() {
        "Hay archivos grandes; no implican un problema, pero pueden aumentar el tiempo de inicio"
    } else {
        "No se detectó una carga evidente; confirma con el benchmark A/B"
    };
    Ok(ModImpactReport {
        mod_count: count,
        total_size_mb: total as f64 / 1_048_576.0,
        likely_visual_cost: visual,
        large_files: large,
        recommendation: recommendation.into(),
    })
}

/// Valores de cada perfil de rendimiento. Deben coincidir con
/// `OptimizationProfile` del mod, que aplica los mismos al recorrerlos en el juego.
pub(crate) fn profile_settings(
    profile: &str,
) -> Option<serde_json::Map<String, serde_json::Value>> {
    // (nombre en el mod, distancia, simulación, FPS, partículas, entidades %, mezcla de biomas, mipmaps, sombras, balanceo)
    let (name, render, simulation, fps, particles, entities, blend, mipmaps, shadows, bobbing) =
        match profile.to_ascii_lowercase().as_str() {
            "custom" => ("CUSTOM", 12, 8, 144, 25, 50, 0, 0, false, false),
            "competitive" => ("COMPETITIVE", 8, 6, 240, 25, 50, 0, 0, false, false),
            "memory_saver" => ("MEMORY_SAVER", 6, 5, 90, 25, 50, 0, 0, false, false),
            "battery" => ("BATTERY", 6, 5, 60, 25, 50, 0, 0, false, false),
            "max" | "max_fps" => ("MAX_FPS", 6, 5, 240, 60, 50, 0, 0, false, false),
            "balanced" => ("BALANCED", 10, 8, 144, 220, 75, 2, 2, false, true),
            "quality" => ("QUALITY", 16, 10, 120, 650, 100, 5, 4, true, true),
            _ => return None,
        };
    let value = serde_json::json!({
        "profile": name,
        "renderDistance": render,
        "simulationDistance": simulation,
        "targetFps": fps,
        "limitParticles": true,
        "adaptiveParticles": name != "QUALITY",
        "maxParticlesPerTick": particles,
        "entityDistancePercent": entities,
        "biomeBlendRadius": blend,
        "mipmapLevels": mipmaps,
        "entityShadows": shadows,
        "viewBobbing": bobbing,
    });
    value.as_object().cloned()
}

/// Mezcla el perfil en la configuración que ya tenga el mod. Solo cambian
/// los valores de rendimiento: el HUD, sus estilos y los perfiles por
/// servidor que el jugador ajustó dentro del juego se conservan.
pub(crate) fn merge_profile(
    existing: Option<&[u8]>,
    settings: serde_json::Map<String, serde_json::Value>,
) -> serde_json::Value {
    let mut config = existing
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(bytes).ok())
        .filter(serde_json::Value::is_object)
        // Un archivo nuevo lleva la versión actual para que el mod no le
        // aplique migraciones de configuraciones antiguas.
        .unwrap_or_else(|| serde_json::json!({ "configVersion": 6 }));
    let object = config.as_object_mut().expect("es un objeto");
    for (key, value) in settings {
        object.insert(key, value);
    }
    config
}

#[tauri::command]
pub fn sync_client_config(instance_id: String, profile: String) -> Result<String, String> {
    let settings =
        profile_settings(&profile).ok_or_else(|| format!("Perfil desconocido: {profile}"))?;
    let path = instance_root(&instance_id)?
        .join("config")
        .join("valiand-client.json");
    let parent = path.parent().ok_or("Ruta de configuración no válida")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let existing = fs::read(&path).ok();
    let config = merge_profile(existing.as_deref(), settings);
    // Se escribe aparte y se reemplaza de una vez, para no dejar el archivo a
    // medias si algo falla.
    let temporary = path.with_extension("json.tmp");
    fs::write(
        &temporary,
        serde_json::to_vec_pretty(&config).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    fs::rename(&temporary, &path).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

#[tauri::command]
pub fn read_benchmark(instance_id: String) -> Result<BenchmarkReport, String> {
    let path = instance_root(&instance_id)?.join("valiand-benchmark.json");
    if !path.exists() {
        return Ok(BenchmarkReport {
            available: false,
            average_fps: 0,
            one_percent_low: 0,
            memory_used_mb: 0,
            samples: 0,
            recommendation: "Juega al menos 20 segundos para generar mediciones reales".into(),
        });
    }
    let value: serde_json::Value =
        serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    let average = value["averageFps"].as_u64().unwrap_or(0);
    let low = value["onePercentLow"].as_u64().unwrap_or(0);
    let memory = value["memoryUsedMb"].as_u64().unwrap_or(0);
    let recommendation = if average < 45 {
        "Usa RAM mínima, 6 chunks y desactiva shaders"
    } else if low * 2 < average {
        "Hay tirones: reduce simulación y revisa mods"
    } else if memory > 4500 {
        "El uso de RAM es alto: activa el perfil equilibrado"
    } else {
        "El rendimiento es estable para este perfil"
    };
    Ok(BenchmarkReport {
        available: true,
        average_fps: average,
        one_percent_low: low,
        memory_used_mb: memory,
        samples: value["samples"].as_u64().unwrap_or(0),
        recommendation: recommendation.into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_merge_keeps_hud_and_server_profiles() {
        let existing = br#"{"hudX":120,"hudOpacity":40,"serverProfiles":{"mc.ejemplo.net":"QUALITY"},"profile":"CUSTOM","renderDistance":12,"configVersion":6}"#;
        let merged = merge_profile(Some(existing), profile_settings("quality").unwrap());
        assert_eq!(merged["hudX"], 120);
        assert_eq!(merged["hudOpacity"], 40);
        assert_eq!(merged["serverProfiles"]["mc.ejemplo.net"], "QUALITY");
        assert_eq!(merged["profile"], "QUALITY");
        assert_eq!(merged["renderDistance"], 16);
        assert_eq!(merged["entityShadows"], true);
    }

    #[test]
    fn profile_names_match_the_mod() {
        for (launcher, mod_name) in [
            ("custom", "CUSTOM"),
            ("competitive", "COMPETITIVE"),
            ("memory_saver", "MEMORY_SAVER"),
            ("battery", "BATTERY"),
            ("max", "MAX_FPS"),
            ("balanced", "BALANCED"),
            ("quality", "QUALITY"),
        ] {
            assert_eq!(profile_settings(launcher).unwrap()["profile"], mod_name);
        }
        assert!(profile_settings("inventado").is_none());
        let fresh = merge_profile(None, profile_settings("max").unwrap());
        assert_eq!(fresh["configVersion"], 6);
    }
}
