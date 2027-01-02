#![recursion_limit = "256"]
//! Núcleo del launcher. Cada área vive en su propio módulo:
//!
//! - `auth`, `accounts`, `skins`: Microsoft, cuentas guardadas, sin conexión y skins.
//! - `versions`, `instances`, `professional`, `content`: versiones, instancias,
//!   copias, contenido y perfiles.
//! - `launch`: arranque y control del proceso de Minecraft.
//! - `network`, `network_sync`, `servers`, `servers_dat`: red de servidores.
//! - `owner`: panel del propietario de la red.
//! - `diagnostics`, `logs`: estado, diagnóstico y registros.
//! - `discord`, `updater`, `migration`, `paths`: servicios del launcher.
//!
//! Aquí solo quedan las constantes compartidas y el registro de comandos.

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::time::{SystemTime, UNIX_EPOCH};

pub mod accounts;
pub mod auth;
pub mod content;
pub mod diagnostics;
pub mod discord;
pub mod instances;
pub mod java_settings;
pub mod launch;
pub mod logs;
pub mod migration;
pub mod modes;
pub mod network;
pub mod network_sync;
pub mod owner;
pub mod paths;
pub mod professional;
pub mod servers;
pub mod servers_dat;
pub mod skins;
pub mod updater;
pub mod version_manager;
pub mod versions;

pub(crate) const CLIENT_ID: &str = "c7d2ee0d-7dda-4de0-8e45-198e287ddc8b";
pub(crate) const MINECRAFT_VERSION: &str = "1.21.11";
pub(crate) const MOD_FILE_NAME: &str = "valiand-client-minecraft-1.21.11.jar";
pub(crate) const MOD_BYTES: &[u8] =
    include_bytes!("../../../outputs/valiand-client-minecraft-1.21.11.jar");
pub(crate) const FABRIC_API_FILE_NAME: &str = "fabric-api-0.141.6+1.21.11.jar";
pub(crate) const FABRIC_INSTALLER_BYTES: &[u8] =
    include_bytes!("../../../outputs/fabric-installer-1.1.2.jar");
pub(crate) const FABRIC_PROFILE: &str = "fabric-loader-0.19.3-1.21.11";

#[cfg(target_os = "windows")]
pub(crate) fn hidden_windows_command(program: &str) -> std::process::Command {
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let mut command = std::process::Command::new(program);
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

pub(crate) fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(network::freeze_prototype())
        .plugin(network::title_maker())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(auth::AuthState::default())
        .manage(launch::RuntimeState::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            discord::show_launcher(&app.package_info().version.to_string());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            diagnostics::launcher_status,
            versions::version_catalog,
            versions::selected_version,
            versions::selected_version_status,
            versions::select_version,
            versions::install_selected_version,
            instances::list_instances,
            instances::save_instance,
            diagnostics::collect_diagnostics,
            diagnostics::write_text_export,
            launch::launch_selected_minecraft,
            launch::cancel_launch,
            launch::kill_minecraft,
            launch::runtime_status,
            auth::begin_microsoft_login,
            auth::complete_microsoft_login,
            auth::connect_minecraft,
            accounts::current_minecraft_session,
            accounts::offline_availability,
            accounts::start_offline_session,
            logs::list_game_logs,
            diagnostics::read_game_log,
            servers::ping_server,
            modes::list_game_modes,
            modes::save_game_mode,
            modes::apply_game_mode,
            professional::managed_instances,
            professional::upsert_managed_instance,
            professional::duplicate_managed_instance,
            professional::delete_managed_instance,
            professional::library::list_instance_content,
            professional::library::verify_instance_integrity,
            professional::library::toggle_instance_content,
            professional::backups::create_instance_backup,
            professional::backups::list_instance_backups,
            professional::backups::restore_instance_backup,
            professional::backups::export_instance,
            professional::backups::import_instance,
            professional::backups::export_profile,
            professional::backups::import_profile,
            professional::hardware::recommend_hardware_profile,
            professional::hardware::java_presets,
            professional::hardware::apply_java_preset,
            professional::hardware::save_java_settings,
            professional::hardware::system_telemetry,
            professional::performance::clean_safe_caches,
            professional::performance::apply_profile_content_policy,
            professional::performance::analyze_mod_impact,
            professional::performance::sync_client_config,
            professional::crash::analyze_latest_crash,
            professional::modrinth::search_modrinth,
            professional::modrinth::install_modrinth,
            professional::crash::enable_safe_mode,
            professional::performance::read_benchmark,
            version_manager::download_metrics,
            accounts::list_minecraft_accounts,
            accounts::switch_minecraft_account,
            accounts::ensure_active_session,
            accounts::remove_minecraft_account,
            accounts::logout_minecraft_account,
            skins::upload_minecraft_skin,
            skins::minecraft_skin_texture,
            updater::check_launcher_update,
            versions::select_managed_instance,
            network::network_overview,
            owner::owner_status,
            owner::owner_connect,
            owner::owner_disconnect,
            owner::owner_load,
            owner::owner_publish,
            owner::owner_publish_status,
            owner::owner_mod_versions,
            network::open_server_map,
            network::close_title_maker,
            network::open_title_maker,
            owner::owner_loader_versions,
            owner::owner_mod_projects,
            network_sync::sync_network_server
        ])
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar Valiand Client");
}
