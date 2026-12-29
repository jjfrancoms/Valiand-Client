//! Instancias administradas por el launcher. Cada área tiene su submódulo:
//! contenido (`library`), copias (`backups`), hardware y Java (`hardware`),
//! rendimiento (`performance`), cierres (`crash`) y Modrinth (`modrinth`).

use self::hardware::detect_memory_mb;
use serde::{Deserialize, Serialize};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub mod backups;
pub mod crash;
pub mod hardware;
pub mod library;
pub mod modrinth;
pub mod performance;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedInstance {
    pub id: String,
    pub name: String,
    pub minecraft_version: String,
    pub memory_mb: u32,
    pub resolution_width: u32,
    pub resolution_height: u32,
    pub java_path: Option<String>,
    pub jvm_args: Vec<String>,
    pub profile: String,
    pub created_at: u64,
}

pub(crate) fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub(crate) fn data_root() -> Result<PathBuf, String> {
    // Misma carpeta que el resto del launcher, con el traslado desde Aureus.
    crate::migration::data_dir()
}

pub(crate) fn instances_file() -> Result<PathBuf, String> {
    Ok(data_root()?.join("managed-instances.json"))
}

pub(crate) fn instance_root(id: &str) -> Result<PathBuf, String> {
    validate_id(id)?;
    Ok(data_root()?.join("instances-data").join(id))
}

/// El prefijo `server-` queda reservado para las instancias de la red.
pub(crate) fn reserved_for_network(id: &str) -> Result<(), String> {
    if crate::network::is_server_instance(id) {
        Err("Los nombres que empiezan con \"server-\" están reservados para los servidores de la red".into())
    } else {
        Ok(())
    }
}

pub(crate) fn validate_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 64
        || id.starts_with('.')
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
    {
        Err("Identificador de instancia no válido".into())
    } else {
        Ok(())
    }
}

pub(crate) fn read_instances() -> Result<Vec<ManagedInstance>, String> {
    let path = instances_file()?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

pub(crate) fn write_instances(items: &[ManagedInstance]) -> Result<(), String> {
    let path = instances_file()?;
    let temp = path.with_extension("tmp");
    fs::write(
        &temp,
        serde_json::to_vec_pretty(items).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    replace_file(&temp, &path)
}

pub(crate) fn replace_file(source: &Path, destination: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    if destination.exists() {
        fs::remove_file(destination).map_err(|e| e.to_string())?;
    }
    fs::rename(source, destination).map_err(|e| e.to_string())
}

pub(crate) fn copy_tree(source: &Path, destination: &Path) -> Result<(), String> {
    fs::create_dir_all(destination).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(source)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
    {
        let target = destination.join(entry.file_name());
        if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn managed_instances() -> Result<Vec<ManagedInstance>, String> {
    read_instances()
}

pub fn register_prepared_instance(
    id: &str,
    version: &str,
    java_path: Option<String>,
) -> Result<(), String> {
    let existing = read_instances()?.into_iter().find(|item| item.id == id);
    register_instance(
        existing,
        id,
        &format!("Minecraft {version}"),
        version,
        java_path,
    )
}

/// Registra la instancia de un servidor de la red con el nombre que eligió el
/// owner, conservando la memoria y Java que el jugador haya ajustado.
pub fn register_named_instance(
    id: &str,
    name: &str,
    version: &str,
    java_path: Option<String>,
    memory: Option<&crate::network::MemoryHint>,
) -> Result<(u32, Option<String>), String> {
    let existing = read_instances()?.into_iter().find(|item| item.id == id);
    let current_memory = existing.as_ref().map(|item| item.memory_mb);
    let (memory_mb, warning) = match memory {
        Some(hint) => crate::network::choose_memory(current_memory, hint, detect_memory_mb()),
        None => (current_memory.unwrap_or(5120), None),
    };
    let existing = existing.map(|item| ManagedInstance {
        name: name.into(),
        minecraft_version: version.into(),
        memory_mb,
        ..item
    });
    let instance = existing.unwrap_or(ManagedInstance {
        id: id.into(),
        name: name.into(),
        minecraft_version: version.into(),
        memory_mb,
        resolution_width: 1280,
        resolution_height: 720,
        java_path: None,
        jvm_args: vec!["-XX:+UseG1GC".into(), "-XX:+ParallelRefProcEnabled".into()],
        profile: "CUSTOM".into(),
        created_at: now(),
    });
    let saved = upsert_managed_instance(ManagedInstance {
        java_path,
        ..instance
    })?;
    Ok((saved.memory_mb, warning))
}

pub(crate) fn register_instance(
    existing: Option<ManagedInstance>,
    id: &str,
    name: &str,
    version: &str,
    java_path: Option<String>,
) -> Result<(), String> {
    let instance = existing.unwrap_or(ManagedInstance {
        id: id.into(),
        name: name.into(),
        minecraft_version: version.into(),
        memory_mb: 5120,
        resolution_width: 1280,
        resolution_height: 720,
        java_path: None,
        jvm_args: vec!["-XX:+UseG1GC".into(), "-XX:+ParallelRefProcEnabled".into()],
        profile: "CUSTOM".into(),
        created_at: now(),
    });
    upsert_managed_instance(ManagedInstance {
        java_path,
        ..instance
    })
    .map(|_| ())
}

pub fn launch_preferences(id: &str) -> Option<(u32, u32, u32, Vec<String>)> {
    read_instances()
        .ok()?
        .into_iter()
        .find(|item| item.id == id)
        .map(|item| {
            (
                item.memory_mb,
                item.resolution_width,
                item.resolution_height,
                crate::java_settings::sanitize_jvm_args(&item.jvm_args),
            )
        })
}

#[tauri::command]
pub fn upsert_managed_instance(mut instance: ManagedInstance) -> Result<ManagedInstance, String> {
    validate_id(&instance.id)?;
    validate_id(&instance.minecraft_version)
        .map_err(|_| "Versión de Minecraft no válida".to_string())?;
    if instance.name.trim().is_empty() {
        return Err("La instancia necesita un nombre".into());
    }
    instance.memory_mb = instance.memory_mb.clamp(1024, 32768);
    instance.jvm_args = crate::java_settings::validate_jvm_args(&instance.jvm_args)?;
    instance.resolution_width = instance.resolution_width.clamp(640, 7680);
    instance.resolution_height = instance.resolution_height.clamp(480, 4320);
    if instance.created_at == 0 {
        instance.created_at = now();
    }
    let mut items = read_instances()?;
    if let Some(existing) = items.iter_mut().find(|item| item.id == instance.id) {
        *existing = instance.clone();
    } else {
        items.push(instance.clone());
    }
    write_instances(&items)?;
    fs::create_dir_all(instance_root(&instance.id)?).map_err(|e| e.to_string())?;
    Ok(instance)
}

#[tauri::command]
pub fn duplicate_managed_instance(
    source_id: String,
    new_id: String,
    new_name: String,
) -> Result<ManagedInstance, String> {
    validate_id(&source_id)?;
    validate_id(&new_id)?;
    reserved_for_network(&new_id)?;
    let mut items = read_instances()?;
    if items.iter().any(|item| item.id == new_id) {
        return Err("Ya existe una instancia con ese identificador".into());
    }
    let mut clone = items
        .iter()
        .find(|item| item.id == source_id)
        .cloned()
        .ok_or("No existe la instancia original")?;
    clone.id = new_id.clone();
    clone.name = new_name;
    clone.created_at = now();
    let source = instance_root(&source_id)?;
    let destination = instance_root(&new_id)?;
    if source.exists() {
        copy_tree(&source, &destination)?;
    } else {
        fs::create_dir_all(&destination).map_err(|e| e.to_string())?;
    }
    let descriptor = destination.join("valiand-instance.json");
    if descriptor.exists() {
        let mut value: serde_json::Value =
            serde_json::from_slice(&fs::read(&descriptor).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
        value["gameDirectory"] = serde_json::Value::String(destination.display().to_string());
        fs::write(
            &descriptor,
            serde_json::to_vec_pretty(&value).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
    }
    items.push(clone.clone());
    write_instances(&items)?;
    Ok(clone)
}

#[tauri::command]
pub fn delete_managed_instance(id: String, delete_files: bool) -> Result<String, String> {
    validate_id(&id)?;
    let mut items = read_instances()?;
    let before = items.len();
    items.retain(|item| item.id != id);
    if items.len() == before {
        return Err("No existe esa instancia".into());
    }
    write_instances(&items)?;
    if delete_files {
        let root = instance_root(&id)?;
        if root.exists() {
            fs::remove_dir_all(root).map_err(|e| e.to_string())?;
        }
    }
    Ok("Instancia eliminada".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn instance_ids_reject_paths_and_accept_versions() {
        assert!(validate_id("1.21.11-pvp").is_ok());
        assert!(validate_id("../../minecraft").is_err());
        assert!(validate_id("folder/name").is_err());
        assert!(validate_id("").is_err());
        assert!(validate_id(".").is_err());
        assert!(validate_id("..").is_err());
        assert!(validate_id(".hidden").is_err());
    }
}
