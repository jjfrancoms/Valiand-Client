//! Sincronización de instancias de servidores de la red.

use crate::launch::{ensure_not_cancelled, LaunchProgress, RuntimeState};
use crate::paths::{
    minecraft_directory, selected_instance_path, selected_version_path, valiand_data_directory,
};
use crate::versions::{remove_legacy_mod, run_fabric_installer};
use crate::{network, professional, servers, servers_dat, version_manager};
use crate::{MINECRAFT_VERSION, MOD_BYTES, MOD_FILE_NAME};
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkSyncResult {
    pub(crate) instance_id: String,
    pub(crate) name: String,
    pub(crate) address: String,
    pub(crate) minecraft: String,
    pub(crate) downloaded: usize,
    pub(crate) unchanged: usize,
    pub(crate) removed: usize,
    pub(crate) disabled: Vec<String>,
    pub(crate) memory_mb: u32,
    pub(crate) memory_warning: Option<String>,
}

/// Solo una sincronización a la vez: la de segundo plano y la de Jugar
/// escriben en la misma carpeta.
pub(crate) static NETWORK_SYNC_BUSY: AtomicBool = AtomicBool::new(false);

pub(crate) struct NetworkSyncGuard;

impl NetworkSyncGuard {
    fn acquire() -> Result<Self, String> {
        NETWORK_SYNC_BUSY
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| Self)
            .map_err(|_| "Ya se está actualizando un servidor; espera a que termine".to_string())
    }
}

impl Drop for NetworkSyncGuard {
    fn drop(&mut self) {
        NETWORK_SYNC_BUSY.store(false, Ordering::SeqCst);
    }
}

pub(crate) fn emit_sync(
    app: &tauri::AppHandle,
    quiet: bool,
    percent: u8,
    stage: &'static str,
    detail: impl Into<String>,
) {
    let event = if quiet {
        "network-prefetch"
    } else {
        "launch-progress"
    };
    let _ = app.emit(
        event,
        LaunchProgress {
            percent,
            stage,
            detail: detail.into(),
        },
    );
}

/// Prepara (si hace falta) Minecraft, Java y Fabric para un servidor de la red
/// y deja la carpeta de mods exactamente como la publicó el owner.
#[tauri::command]
pub async fn sync_network_server(
    app: tauri::AppHandle,
    runtime: State<'_, RuntimeState>,
    id: String,
    quiet: Option<bool>,
) -> Result<NetworkSyncResult, String> {
    // quiet: preparación en segundo plano al abrir el launcher. No muestra
    // el progreso de inicio ni cambia la instancia seleccionada.
    let quiet = quiet.unwrap_or(false);
    let _guard = NetworkSyncGuard::acquire()?;
    runtime.cancel_requested.store(false, Ordering::SeqCst);
    if !quiet {
        version_manager::reset_download_metrics();
    }
    let config = network::NetworkConfig::embedded()?;
    let client = network::http_client(&config)?;
    emit_sync(
        &app,
        quiet,
        4,
        "Red",
        "Comprobando la lista firmada de servidores",
    );
    let loaded = network::load_index(&config, &client).await?;
    let entry = loaded
        .index
        .servers
        .iter()
        .find(|server| server.id == id)
        .cloned()
        .ok_or("Ese servidor ya no está en la red")?;
    let address = servers::ServerAddress::parse(&entry.address)?;
    let manifest = network::load_manifest(&config, &client, &entry).await?;
    let instance_id = network::server_instance_id(&entry.id);
    let instance_dir = professional::instance_root(&instance_id)?;
    fs::create_dir_all(instance_dir.join("mods")).map_err(|error| error.to_string())?;
    remove_legacy_mod(&instance_dir.join("mods"));
    let version = manifest.minecraft.clone();
    let loader = manifest.loader.version.clone();
    let descriptor_path = instance_dir.join("valiand-instance.json");
    let current: Option<serde_json::Value> = fs::read(&descriptor_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok());
    let base_ready = current.as_ref().is_some_and(|value| {
        value["version"] == version.as_str()
            && value["loaderVersion"] == loader.as_str()
            && value["state"] == "fabric-ready"
            && ["versionJson", "clientJar", "javaPath"].iter().all(|key| {
                value[*key]
                    .as_str()
                    .is_some_and(|path| Path::new(path).exists())
            })
    });
    let mut descriptor = if base_ready {
        current.unwrap_or_default()
    } else {
        if loaded.from_cache {
            return Err("Sin conexión: no se puede preparar este servidor por primera vez".into());
        }
        let minecraft = minecraft_directory()
            .ok_or("No se pudo localizar la carpeta compartida de Minecraft")?;
        let official = reqwest::Client::builder()
            .user_agent(concat!("Valiand-Client/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|error| error.to_string())?;
        emit_sync(
            &app,
            quiet,
            10,
            "Minecraft",
            format!("Preparando Minecraft {version}"),
        );
        let installed =
            version_manager::install_official_version(&version, &minecraft, &official).await?;
        ensure_not_cancelled(&runtime)?;
        let launch_meta = version_manager::read_launch_metadata(&installed.version_json)?;
        emit_sync(
            &app,
            quiet,
            22,
            "Java",
            format!("Preparando Java {}", launch_meta.java_major),
        );
        let java_path = version_manager::ensure_java_runtime(
            launch_meta.java_major,
            &valiand_data_directory()?.join("runtimes"),
            &official,
        )
        .await?;
        ensure_not_cancelled(&runtime)?;
        emit_sync(
            &app,
            quiet,
            28,
            "Fabric",
            format!("Instalando Fabric Loader {loader}"),
        );
        let output = run_fabric_installer(&java_path, &minecraft, &version, &loader)?;
        if !output.status.success() {
            return Err(format!(
                "Fabric Loader {loader} no se pudo instalar para Minecraft {version}"
            ));
        }
        serde_json::json!({
            "version": version, "versionJson": installed.version_json, "clientJar": installed.client_jar,
            "assetIndex": installed.asset_index_id, "gameDirectory": instance_dir,
            "state": "fabric-ready", "loaderVersion": loader, "javaPath": java_path
        })
    };
    ensure_not_cancelled(&runtime)?;
    let include_valiand = manifest.include_aureus_mod && version == MINECRAFT_VERSION;
    let valiand_path = instance_dir.join("mods").join(MOD_FILE_NAME);
    if include_valiand {
        fs::write(&valiand_path, MOD_BYTES).map_err(|error| error.to_string())?;
    } else if valiand_path.exists() {
        fs::remove_file(&valiand_path).map_err(|error| error.to_string())?;
    }
    let extra: Vec<&str> = if include_valiand {
        vec![MOD_FILE_NAME]
    } else {
        Vec::new()
    };
    let previous = network::read_state(&instance_dir);
    let plan = network::plan_sync(&instance_dir, &manifest, &previous, &extra)?;
    let progress_app = app.clone();
    let server_name = entry.name.clone();
    let progress = move |done: usize, total: usize, path: &str| {
        let percent = if total == 0 {
            90
        } else {
            35 + (done * 55 / total) as u8
        };
        let detail = if total == 0 {
            format!("{server_name}: archivos verificados")
        } else if path.is_empty() {
            format!("{server_name}: descargando {total} archivos")
        } else {
            format!("{server_name}: {done} de {total} · {path}")
        };
        emit_sync(&progress_app, quiet, percent, "Mods", detail);
    };
    let outcome = network::apply_plan(
        &client,
        &instance_dir,
        &manifest,
        &entry.manifest.sha512,
        plan,
        &runtime.cancel_requested,
        &progress,
    )
    .await?;
    // Los servidores oficiales de la misma versión aparecen en «Multijugador».
    // Si el owner publica su propio servers.dat, se respeta el suyo.
    if !manifest.files.iter().any(|file| file.path == "servers.dat") {
        let mut official = vec![&entry];
        official.extend(
            loaded
                .index
                .servers
                .iter()
                .filter(|server| server.id != entry.id && server.minecraft == version),
        );
        let official: Vec<servers_dat::OfficialServer> = official
            .into_iter()
            .map(|server| servers_dat::OfficialServer {
                name: server.name.clone(),
                address: server.address.clone(),
            })
            .collect();
        if let Err(error) = servers_dat::sync(&instance_dir, &official) {
            eprintln!("No se actualizó la lista de Multijugador: {error}");
        }
    }
    descriptor["modCount"] = serde_json::json!(
        manifest
            .files
            .iter()
            .filter(|file| file.path.starts_with("mods/"))
            .count()
            + usize::from(include_valiand)
    );
    descriptor["networkServer"] = serde_json::json!(entry.id);
    fs::write(
        &descriptor_path,
        serde_json::to_vec_pretty(&descriptor).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    let java_path = descriptor["javaPath"].as_str().map(str::to_string);
    let (memory_mb, memory_warning) = professional::register_named_instance(
        &instance_id,
        &entry.name,
        &version,
        java_path,
        manifest.memory.as_ref(),
    )?;
    if !quiet {
        fs::write(selected_instance_path()?, &instance_id).map_err(|error| error.to_string())?;
        fs::write(selected_version_path()?, &version).map_err(|error| error.to_string())?;
    }
    emit_sync(
        &app,
        quiet,
        95,
        "Listo",
        format!("{} está al día", entry.name),
    );
    Ok(NetworkSyncResult {
        instance_id,
        name: entry.name,
        address: address.display(),
        minecraft: version,
        downloaded: outcome.downloaded,
        unchanged: outcome.unchanged,
        removed: outcome.removed,
        disabled: outcome.disabled,
        memory_mb,
        memory_warning,
    })
}
