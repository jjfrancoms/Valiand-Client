//! Catálogo de versiones, selección e instalación de Fabric.

use crate::launch::{emit_launch, ensure_not_cancelled, RuntimeState};
use crate::paths::{
    minecraft_directory, read_selected_instance, read_selected_version, selected_instance_path,
    selected_version_path, valiand_data_directory, valid_local_identifier,
};
use crate::{professional, version_manager};
use crate::{FABRIC_INSTALLER_BYTES, MINECRAFT_VERSION, MOD_BYTES, MOD_FILE_NAME};
use serde::Deserialize;
use serde::Serialize;
use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Duration;
use tauri::State;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MinecraftVersionEntry {
    pub(crate) id: String,
    pub(crate) version_type: String,
    pub(crate) release_time: String,
    pub(crate) installed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectedVersionStatus {
    pub(crate) version: String,
    pub(crate) prepared: bool,
    pub(crate) mode: String,
    pub(crate) mod_count: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InstanceDescriptor {
    pub(crate) version: String,
    pub(crate) version_json: PathBuf,
    pub(crate) client_jar: PathBuf,
    pub(crate) asset_index: String,
    pub(crate) game_directory: PathBuf,
    pub(crate) state: String,
    pub(crate) loader_version: Option<String>,
    pub(crate) java_path: Option<PathBuf>,
}

#[derive(Deserialize)]
pub(crate) struct MojangManifest {
    pub(crate) versions: Vec<MojangVersion>,
}

#[derive(Deserialize)]
pub(crate) struct MojangVersion {
    pub(crate) id: String,
    #[serde(rename = "type")]
    pub(crate) version_type: String,
    #[serde(rename = "releaseTime")]
    pub(crate) release_time: String,
}

/// Las instancias que vienen de Aureus traen su mod con el nombre antiguo. Con
/// el de Valiand al lado se cargarían los dos, así que el antiguo se quita.
pub(crate) fn remove_legacy_mod(mods: &Path) {
    let Ok(entries) = fs::read_dir(mods) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with("aureus-client-minecraft-") && name.ends_with(".jar") {
            let _ = fs::remove_file(entry.path());
        }
    }
}

#[tauri::command]
pub async fn version_catalog() -> Result<Vec<MinecraftVersionEntry>, String> {
    let manifest: MojangManifest = reqwest::Client::builder()
        .user_agent(concat!("Valiand-Client/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|error| error.to_string())?
        .get("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json")
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| error.to_string())?
        .json()
        .await
        .map_err(|error| error.to_string())?;
    let minecraft = minecraft_directory();
    Ok(manifest
        .versions
        .into_iter()
        .map(|version| {
            let installed = minecraft
                .as_ref()
                .map(|root| {
                    root.join("versions")
                        .join(&version.id)
                        .join(format!("{}.json", version.id))
                        .exists()
                })
                .unwrap_or(false);
            MinecraftVersionEntry {
                id: version.id,
                version_type: version.version_type,
                release_time: version.release_time,
                installed,
            }
        })
        .collect())
}

#[tauri::command]
pub fn selected_version() -> String {
    read_selected_version()
}

#[tauri::command]
pub fn selected_version_status() -> Result<SelectedVersionStatus, String> {
    let version = read_selected_version();
    let path = valiand_data_directory()?
        .join("instances-data")
        .join(read_selected_instance())
        .join("valiand-instance.json");
    if !path.exists() {
        return Ok(SelectedVersionStatus {
            version,
            prepared: false,
            mode: "pending".into(),
            mod_count: 0,
        });
    }
    let value: serde_json::Value =
        serde_json::from_slice(&fs::read(path).map_err(|error| error.to_string())?)
            .map_err(|error| error.to_string())?;
    Ok(SelectedVersionStatus {
        version,
        prepared: true,
        mode: if value["state"] == "fabric-ready" {
            "fabric"
        } else {
            "vanilla"
        }
        .into(),
        mod_count: value["modCount"].as_u64().unwrap_or(0) as usize,
    })
}

#[tauri::command]
pub fn select_version(version: String) -> Result<String, String> {
    if !valid_local_identifier(&version) {
        return Err("Versión de Minecraft no válida".into());
    }
    fs::write(selected_version_path()?, &version).map_err(|error| error.to_string())?;
    fs::write(selected_instance_path()?, &version).map_err(|error| error.to_string())?;
    Ok(version)
}

#[tauri::command]
pub fn select_managed_instance(id: String) -> Result<String, String> {
    let instance = professional::managed_instances()?
        .into_iter()
        .find(|item| item.id == id)
        .ok_or("No existe esa instancia")?;
    fs::write(selected_instance_path()?, &instance.id).map_err(|error| error.to_string())?;
    fs::write(selected_version_path()?, &instance.minecraft_version)
        .map_err(|error| error.to_string())?;
    Ok(instance.minecraft_version)
}

#[tauri::command]
pub async fn install_selected_version(
    app: tauri::AppHandle,
    runtime: State<'_, RuntimeState>,
) -> Result<String, String> {
    version_manager::reset_download_metrics();
    runtime.cancel_requested.store(false, Ordering::SeqCst);
    let version = read_selected_version();
    emit_launch(
        &app,
        4,
        "Catálogo",
        format!("Verificando Minecraft {version}"),
    );
    let minecraft =
        minecraft_directory().ok_or("No se pudo localizar la carpeta compartida de Minecraft")?;
    let client = reqwest::Client::builder()
        .user_agent(concat!("Valiand-Client/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|error| error.to_string())?;
    emit_launch(
        &app,
        12,
        "Minecraft",
        "Descargando cliente, librerías y recursos oficiales",
    );
    let installed =
        version_manager::install_official_version(&version, &minecraft, &client).await?;
    ensure_not_cancelled(&runtime)?;
    let instance_dir = valiand_data_directory()?
        .join("instances-data")
        .join(&version);
    if instance_dir.join("valiand-instance.json").exists() {
        emit_launch(
            &app,
            58,
            "Respaldo",
            "Guardando la instalación actual antes de reparar",
        );
        professional::backups::create_instance_backup(version.clone())?;
    }
    fs::write(selected_instance_path()?, &version).map_err(|error| error.to_string())?;
    fs::create_dir_all(instance_dir.join("mods")).map_err(|error| error.to_string())?;
    remove_legacy_mod(&instance_dir.join("mods"));
    fs::create_dir_all(instance_dir.join("resourcepacks")).map_err(|error| error.to_string())?;
    emit_launch(
        &app,
        55,
        "Minecraft",
        format!(
            "{} archivos descargados y verificados",
            installed.downloaded_files
        ),
    );
    emit_launch(
        &app,
        62,
        "Instancia",
        "Minecraft Vanilla está listo; comprobando compatibilidad con Fabric",
    );
    let loader = version_manager::compatible_fabric_loader(&version, &client).await?;
    let launch_meta = version_manager::read_launch_metadata(&installed.version_json)?;
    emit_launch(
        &app,
        66,
        "Java",
        format!("Preparando Java {}", launch_meta.java_major),
    );
    let java_path = version_manager::ensure_java_runtime(
        launch_meta.java_major,
        &valiand_data_directory()?.join("runtimes"),
        &client,
    )
    .await?;
    ensure_not_cancelled(&runtime)?;
    let mut state = "vanilla-ready";
    let mut mod_count = 0;
    let mut unavailable: Vec<String> = Vec::new();
    if let Some(loader_version) = &loader {
        emit_launch(
            &app,
            70,
            "Fabric",
            format!("Instalando Fabric Loader {loader_version}"),
        );
        let output = run_fabric_installer(&java_path, &minecraft, &version, loader_version)?;
        if output.status.success() {
            ensure_not_cancelled(&runtime)?;
            emit_launch(
                &app,
                78,
                "Mods",
                "Buscando versiones compatibles y dependencias",
            );
            let resolved = version_manager::resolve_modrinth_mods(
                &version,
                &instance_dir.join("mods"),
                &client,
            )
            .await?;
            mod_count = resolved.0;
            unavailable = resolved.1;
            state = "fabric-ready";
            if version == MINECRAFT_VERSION {
                fs::write(instance_dir.join("mods").join(MOD_FILE_NAME), MOD_BYTES)
                    .map_err(|error| error.to_string())?;
                mod_count += 1;
            }
        }
    }
    let descriptor = serde_json::json!({
        "version": version, "versionJson": installed.version_json, "clientJar": installed.client_jar,
        "assetIndex": installed.asset_index_id, "gameDirectory": instance_dir,
        "state": state, "loaderVersion": loader, "javaPath": java_path, "modCount": mod_count, "unavailableMods": unavailable
    });
    fs::write(
        instance_dir.join("valiand-instance.json"),
        serde_json::to_vec_pretty(&descriptor).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    professional::register_prepared_instance(
        &version,
        &version,
        Some(java_path.display().to_string()),
    )?;
    emit_launch(
        &app,
        100,
        "Lista",
        if state == "fabric-ready" {
            format!("Minecraft {version} · Fabric · {mod_count} mods")
        } else {
            format!("Minecraft {version} · Vanilla")
        },
    );
    Ok(if state == "fabric-ready" {
        format!("Minecraft {version} preparado con Fabric y {mod_count} mods compatibles")
    } else {
        format!("Minecraft {version} preparado en modo Vanilla; Fabric no está disponible")
    })
}

pub(crate) fn run_fabric_installer(
    java_path: &Path,
    minecraft: &Path,
    version: &str,
    loader_version: &str,
) -> Result<std::process::Output, String> {
    let installer = std::env::temp_dir().join(format!(
        "valiand-fabric-installer-{}.jar",
        std::process::id()
    ));
    fs::write(&installer, FABRIC_INSTALLER_BYTES).map_err(|error| error.to_string())?;
    let mut command = std::process::Command::new(java_path);
    #[cfg(target_os = "windows")]
    command.creation_flags(0x08000000);
    let output = command
        .arg("-jar")
        .arg(&installer)
        .arg("client")
        .arg("-dir")
        .arg(minecraft)
        .arg("-mcversion")
        .arg(version)
        .arg("-loader")
        .arg(loader_version)
        .output()
        .map_err(|error| format!("No se pudo ejecutar Fabric Installer: {error}"));
    let _ = fs::remove_file(installer);
    output
}
