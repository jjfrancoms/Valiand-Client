//! Rutas de datos del launcher y de Minecraft.

use crate::migration;
use crate::MINECRAFT_VERSION;
use std::fs;
use std::path::{Path, PathBuf};

pub(crate) fn valiand_data_directory() -> Result<PathBuf, String> {
    // Incluye el traslado desde Aureus Launcher (ver migration.rs).
    migration::data_dir()
}

pub(crate) fn instances_path() -> Result<PathBuf, String> {
    Ok(valiand_data_directory()?.join("instances.json"))
}

pub(crate) fn selected_version_path() -> Result<PathBuf, String> {
    Ok(valiand_data_directory()?.join("selected-version.txt"))
}

pub(crate) fn selected_instance_path() -> Result<PathBuf, String> {
    Ok(valiand_data_directory()?.join("selected-instance.txt"))
}

pub(crate) fn valid_local_identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && !value.starts_with('.')
        && value.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_')
        })
}

pub(crate) fn read_selected_version() -> String {
    selected_version_path()
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())
        .map(|value| value.trim().to_string())
        .filter(|value| valid_local_identifier(value))
        .unwrap_or_else(|| MINECRAFT_VERSION.into())
}

pub(crate) fn read_selected_instance() -> String {
    selected_instance_path()
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())
        .map(|value| value.trim().to_string())
        .filter(|value| valid_local_identifier(value))
        .unwrap_or_else(read_selected_version)
}

pub(crate) fn replace_file(source: &Path, destination: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    if destination.exists() {
        fs::remove_file(destination).map_err(|error| error.to_string())?;
    }
    fs::rename(source, destination).map_err(|error| error.to_string())
}

pub(crate) fn minecraft_directory() -> Option<PathBuf> {
    let home = dirs::home_dir()?;
    #[cfg(target_os = "macos")]
    return Some(home.join("Library/Application Support/minecraft"));
    #[cfg(target_os = "windows")]
    return Some(
        std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("AppData/Roaming"))
            .join(".minecraft"),
    );
    #[cfg(target_os = "linux")]
    return Some(home.join(".minecraft"));
}
