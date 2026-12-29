//! Copias de seguridad, exportación e importación de instancias y perfiles.

use super::{
    copy_tree, data_root, instance_root, now, read_instances, replace_file, reserved_for_network,
    upsert_managed_instance, validate_id, write_instances, ManagedInstance,
};
use serde::{Deserialize, Serialize};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub path: String,
    pub created_at: u64,
    pub size: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PortableProfile {
    pub(crate) schema_version: u32,
    pub(crate) name: String,
    pub(crate) profile: String,
    pub(crate) memory_mb: u32,
    pub(crate) resolution_width: u32,
    pub(crate) resolution_height: u32,
    pub(crate) jvm_args: Vec<String>,
    pub(crate) client_config: serde_json::Value,
}

#[tauri::command]
pub fn create_instance_backup(instance_id: String) -> Result<String, String> {
    let source = instance_root(&instance_id)?;
    if !source.exists() {
        return Err("La instancia no está preparada".into());
    }
    let backup = data_root()?
        .join("backups")
        .join(format!("{}-{}", instance_id, now()));
    copy_tree(&source, &backup)?;
    Ok(backup.display().to_string())
}

pub(crate) fn tree_size(path: &Path) -> u64 {
    if path.is_file() {
        return path.metadata().map(|metadata| metadata.len()).unwrap_or(0);
    }
    fs::read_dir(path)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| tree_size(&entry.path()))
        .sum()
}

#[tauri::command]
pub fn list_instance_backups(instance_id: String) -> Result<Vec<BackupEntry>, String> {
    validate_id(&instance_id)?;
    let root = data_root()?.join("backups");
    if !root.exists() {
        return Ok(Vec::new());
    }
    let prefix = format!("{instance_id}-");
    let mut backups = fs::read_dir(root)
        .map_err(|error| error.to_string())?
        .filter_map(Result::ok)
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let created_at = name.strip_prefix(&prefix)?.parse::<u64>().ok()?;
            Some(BackupEntry {
                path: entry.path().display().to_string(),
                created_at,
                size: tree_size(&entry.path()),
            })
        })
        .collect::<Vec<_>>();
    backups.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    Ok(backups)
}

#[tauri::command]
pub fn restore_instance_backup(instance_id: String, backup_path: String) -> Result<String, String> {
    let backup = PathBuf::from(backup_path);
    let backup_root = data_root()?.join("backups");
    if !backup.starts_with(&backup_root) || !backup.is_dir() {
        return Err("Respaldo no válido".into());
    }
    let destination = instance_root(&instance_id)?;
    if destination.exists() {
        create_instance_backup(instance_id.clone())?;
        fs::remove_dir_all(&destination).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(&destination).map_err(|e| e.to_string())?;
    copy_tree(&backup, &destination)?;
    Ok("Respaldo restaurado; se guardó el estado anterior para poder deshacer".into())
}

pub(crate) fn zip_tree(
    writer: &mut zip::ZipWriter<fs::File>,
    root: &Path,
    directory: &Path,
) -> Result<(), String> {
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for entry in fs::read_dir(directory)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
    {
        let path = entry.path();
        let relative = path
            .strip_prefix(root)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/");
        if path.is_dir() {
            writer
                .add_directory(format!("{relative}/"), options)
                .map_err(|e| e.to_string())?;
            zip_tree(writer, root, &path)?;
        } else {
            writer
                .start_file(relative, options)
                .map_err(|e| e.to_string())?;
            let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
            std::io::copy(&mut file, writer).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn export_instance(instance_id: String) -> Result<String, String> {
    let source = instance_root(&instance_id)?;
    if !source.exists() {
        return Err("La instancia no está preparada".into());
    }
    let exports = data_root()?.join("exports");
    fs::create_dir_all(&exports).map_err(|e| e.to_string())?;
    let output = exports.join(format!("{instance_id}-{}.valiandpack", now()));
    let file = fs::File::create(&output).map_err(|e| e.to_string())?;
    let mut writer = zip::ZipWriter::new(file);
    zip_tree(&mut writer, &source, &source)?;
    writer.finish().map_err(|e| e.to_string())?;
    Ok(output.display().to_string())
}

#[tauri::command]
pub fn import_instance(
    archive_path: String,
    new_id: String,
    version: String,
) -> Result<ManagedInstance, String> {
    validate_id(&new_id)?;
    reserved_for_network(&new_id)?;
    validate_id(&version).map_err(|_| "Versión de Minecraft no válida".to_string())?;
    let file = fs::File::open(&archive_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    let destination = instance_root(&new_id)?;
    if destination.exists() {
        return Err("Ya existe una instancia con ese identificador".into());
    }
    fs::create_dir_all(&destination).map_err(|e| e.to_string())?;
    let extraction = (|| -> Result<(), String> {
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
            let Some(relative) = entry.enclosed_name() else {
                return Err("El paquete contiene rutas inseguras".into());
            };
            let output = destination.join(relative);
            if entry.is_dir() {
                fs::create_dir_all(output).map_err(|e| e.to_string())?;
            } else {
                if let Some(parent) = output.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut target = fs::File::create(output).map_err(|e| e.to_string())?;
                std::io::copy(&mut entry, &mut target).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    })();
    if let Err(error) = extraction {
        let _ = fs::remove_dir_all(&destination);
        return Err(error);
    }
    let imported = upsert_managed_instance(ManagedInstance {
        id: new_id.clone(),
        name: format!("Importada {new_id}"),
        minecraft_version: version,
        memory_mb: 5120,
        resolution_width: 1280,
        resolution_height: 720,
        java_path: None,
        jvm_args: Vec::new(),
        profile: "CUSTOM".into(),
        created_at: now(),
    });
    if imported.is_err() {
        let _ = fs::remove_dir_all(&destination);
    }
    imported
}

#[tauri::command]
pub fn export_profile(instance_id: String) -> Result<String, String> {
    let instance = read_instances()?
        .into_iter()
        .find(|item| item.id == instance_id)
        .ok_or("No existe la instancia seleccionada")?;
    let config_path = instance_root(&instance.id)?
        .join("config")
        .join("valiand-client.json");
    let client_config = fs::read(&config_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    let profile = PortableProfile {
        schema_version: 1,
        name: instance.name.clone(),
        profile: instance.profile.clone(),
        memory_mb: instance.memory_mb,
        resolution_width: instance.resolution_width,
        resolution_height: instance.resolution_height,
        jvm_args: instance.jvm_args.clone(),
        client_config,
    };
    let exports = data_root()?.join("exports");
    fs::create_dir_all(&exports).map_err(|e| e.to_string())?;
    let output = exports.join(format!("{}-{}.valiandprofile", instance.id, now()));
    fs::write(
        &output,
        serde_json::to_vec_pretty(&profile).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(output.display().to_string())
}

#[tauri::command]
pub fn import_profile(
    instance_id: String,
    profile_path: String,
) -> Result<ManagedInstance, String> {
    let portable: PortableProfile =
        serde_json::from_slice(&fs::read(profile_path).map_err(|e| e.to_string())?)
            .map_err(|e| format!("Perfil no válido: {e}"))?;
    if portable.schema_version != 1 {
        return Err("Versión de perfil no compatible".into());
    }
    let mut instances = read_instances()?;
    let instance = instances
        .iter_mut()
        .find(|item| item.id == instance_id)
        .ok_or("No existe la instancia")?;
    instance.profile = portable.profile;
    instance.memory_mb = portable.memory_mb.clamp(1024, 32768);
    instance.resolution_width = portable.resolution_width.clamp(640, 7680);
    instance.resolution_height = portable.resolution_height.clamp(480, 4320);
    instance.jvm_args = crate::java_settings::validate_jvm_args(&portable.jvm_args)
        .map_err(|error| format!("El perfil contiene argumentos JVM no seguros: {error}"))?;
    let updated = instance.clone();
    write_instances(&instances)?;
    let config = instance_root(&instance_id)?
        .join("config")
        .join("valiand-client.json");
    if let Some(parent) = config.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if config.exists() {
        create_instance_backup(instance_id)?;
    }
    let temp = config.with_extension("json.tmp");
    fs::write(
        &temp,
        serde_json::to_vec_pretty(&portable.client_config).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    replace_file(&temp, &config)?;
    Ok(updated)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_profiles_round_trip_without_account_data() {
        let profile = PortableProfile {
            schema_version: 1,
            name: "PvP".into(),
            profile: "COMPETITIVO".into(),
            memory_mb: 5120,
            resolution_width: 1280,
            resolution_height: 720,
            jvm_args: vec!["-XX:+UseG1GC".into()],
            client_config: serde_json::json!({"showFps": true}),
        };
        let value = serde_json::to_value(&profile).unwrap();
        assert_eq!(value["schemaVersion"], 1);
        assert!(value.get("accessToken").is_none());
        let restored: PortableProfile = serde_json::from_value(value).unwrap();
        assert_eq!(restored.memory_mb, 5120);
    }
}
