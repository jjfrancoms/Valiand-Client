//! Estado del launcher, diagnóstico y lectura de registros.

use crate::auth::AuthState;
use crate::paths::{
    minecraft_directory, read_selected_instance, read_selected_version, valiand_data_directory,
};
use crate::{logs, version_manager};
use crate::{CLIENT_ID, FABRIC_API_FILE_NAME, FABRIC_PROFILE, MOD_FILE_NAME};
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use tauri::State;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherStatus {
    pub(crate) client_id: &'static str,
    pub(crate) minecraft_version: String,
    pub(crate) minecraft_directory: Option<String>,
    pub(crate) mod_installed: bool,
    pub(crate) java_available: bool,
    pub(crate) fabric_installed: bool,
    pub(crate) fabric_api_installed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsReport {
    pub(crate) operating_system: String,
    pub(crate) architecture: String,
    pub(crate) java_version: String,
    pub(crate) minecraft_directory: String,
    pub(crate) fabric_installed: bool,
    pub(crate) fabric_api_installed: bool,
    pub(crate) valiand_installed: bool,
    pub(crate) latest_log_tail: String,
}

/// Guarda un texto exportado (por ejemplo el diagnóstico) en la ruta que el
/// usuario eligió en el selector del sistema. Solo escribe archivos .txt.
#[tauri::command]
pub fn write_text_export(path: String, contents: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    let is_txt = path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("txt"));
    if !is_txt {
        return Err("Solo se pueden guardar archivos .txt".into());
    }
    fs::write(&path, contents).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn collect_diagnostics() -> Result<DiagnosticsReport, String> {
    let minecraft = minecraft_directory().ok_or("No se pudo localizar Minecraft")?;
    let managed_java = version_manager::find_java(&valiand_data_directory()?.join("runtimes"));
    let java_program = managed_java.unwrap_or_else(|| PathBuf::from("java"));
    let java_version = std::process::Command::new(java_program)
        .arg("-version")
        .output()
        .map(|output| {
            String::from_utf8_lossy(&output.stderr)
                .lines()
                .next()
                .unwrap_or("Java detectado")
                .to_string()
        })
        .unwrap_or_else(|_| "Java no detectado".into());
    let managed_log = valiand_data_directory()?
        .join("logs")
        .join(logs::launcher_log_name(&read_selected_instance()));
    let latest_log = if managed_log.exists() {
        managed_log
    } else {
        minecraft.join("logs").join("latest.log")
    };
    let latest_log_tail = fs::read_to_string(latest_log)
        .ok()
        .map(|text| {
            let lines: Vec<_> = text.lines().rev().take(120).collect();
            lines.into_iter().rev().collect::<Vec<_>>().join("\n")
        })
        .unwrap_or_else(|| "No existe un registro reciente".into());
    Ok(DiagnosticsReport {
        operating_system: std::env::consts::OS.into(),
        architecture: std::env::consts::ARCH.into(),
        java_version,
        minecraft_directory: minecraft.display().to_string(),
        fabric_installed: minecraft
            .join("versions")
            .join(FABRIC_PROFILE)
            .join(format!("{FABRIC_PROFILE}.json"))
            .exists(),
        fabric_api_installed: minecraft.join("mods").join(FABRIC_API_FILE_NAME).exists(),
        valiand_installed: minecraft.join("mods").join(MOD_FILE_NAME).exists(),
        latest_log_tail,
    })
}

#[tauri::command]
pub fn launcher_status() -> LauncherStatus {
    let minecraft = minecraft_directory();
    let version = read_selected_version();
    let instance_root = valiand_data_directory()
        .unwrap_or_else(|_| PathBuf::new())
        .join("instances-data")
        .join(read_selected_instance());
    let descriptor = fs::read(instance_root.join("valiand-instance.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    let fabric_installed = descriptor
        .as_ref()
        .and_then(|value| value["state"].as_str())
        == Some("fabric-ready");
    let mod_installed = fabric_installed
        && fs::read_dir(instance_root.join("mods"))
            .ok()
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .any(|entry| entry.path().extension().and_then(|value| value.to_str()) == Some("jar"));
    let java_available = version_manager::find_java(
        &valiand_data_directory()
            .unwrap_or_else(|_| PathBuf::new())
            .join("runtimes"),
    )
    .is_some()
        || std::process::Command::new("java")
            .arg("-version")
            .output()
            .is_ok();
    let fabric_api_installed = fs::read_dir(instance_root.join("mods"))
        .ok()
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .any(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("fabric-api-")
        });

    LauncherStatus {
        client_id: CLIENT_ID,
        minecraft_version: version,
        minecraft_directory: descriptor
            .as_ref()
            .and_then(|value| value["gameDirectory"].as_str())
            .map(str::to_owned)
            .or_else(|| minecraft.map(|path| path.display().to_string())),
        mod_installed,
        java_available,
        fabric_installed,
        fabric_api_installed,
    }
}

#[tauri::command]
pub fn read_game_log(
    instance_id: String,
    log_id: String,
    auth: State<'_, AuthState>,
) -> Result<logs::LogContent, String> {
    let secrets: Vec<String> = auth
        .minecraft_session
        .lock()
        .map_err(|_| "Estado de autenticación bloqueado")?
        .iter()
        .map(|session| session._access_token.clone())
        .collect();
    logs::read_game_log(&instance_id, &log_id, &secrets)
}
