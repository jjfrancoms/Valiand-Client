//! Lanzamiento, cancelación y control del proceso de Minecraft.

use crate::auth::{AuthState, MinecraftSession};
use crate::paths::{
    minecraft_directory, read_selected_instance, read_selected_version, valiand_data_directory,
};
use crate::versions::InstanceDescriptor;
use crate::CLIENT_ID;
use crate::{discord, logs, modes, professional, servers, version_manager};
use serde::Serialize;
use std::fs;
use std::fs::File;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager, State};

#[derive(Default)]
pub struct RuntimeState {
    pub(crate) cancel_requested: AtomicBool,
    pub(crate) game_pid: Mutex<Option<u32>>,
    pub(crate) started_at: Mutex<Option<u64>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    pub(crate) running: bool,
    pub(crate) pid: Option<u32>,
    pub(crate) started_at: Option<u64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LaunchProgress {
    pub(crate) percent: u8,
    pub(crate) stage: &'static str,
    pub(crate) detail: String,
}

pub(crate) fn emit_launch(
    app: &tauri::AppHandle,
    percent: u8,
    stage: &'static str,
    detail: impl Into<String>,
) {
    let _ = app.emit(
        "launch-progress",
        LaunchProgress {
            percent,
            stage,
            detail: detail.into(),
        },
    );
}

pub(crate) fn ensure_not_cancelled(runtime: &RuntimeState) -> Result<(), String> {
    if runtime.cancel_requested.load(Ordering::SeqCst) {
        Err("Inicio cancelado por el usuario".into())
    } else {
        Ok(())
    }
}

pub(crate) fn library_path_from_name(root: &std::path::Path, name: &str) -> Option<PathBuf> {
    let parts: Vec<_> = name.split(':').collect();
    if parts.len() < 3 {
        return None;
    }
    let group = parts[0].replace('.', "/");
    let artifact = parts[1];
    let version = parts[2];
    let classifier = parts
        .get(3)
        .map(|value| format!("-{value}"))
        .unwrap_or_default();
    Some(
        root.join(group)
            .join(artifact)
            .join(version)
            .join(format!("{artifact}-{version}{classifier}.jar")),
    )
}

pub(crate) fn replace_launch_tokens(
    value: &str,
    descriptor: &InstanceDescriptor,
    minecraft: &std::path::Path,
    session: &MinecraftSession,
) -> String {
    let replacements = vec![
        ("${auth_player_name}", session.username.clone()),
        ("${version_name}", descriptor.version.clone()),
        (
            "${game_directory}",
            descriptor.game_directory.to_string_lossy().into_owned(),
        ),
        (
            "${assets_root}",
            minecraft.join("assets").to_string_lossy().into_owned(),
        ),
        ("${assets_index_name}", descriptor.asset_index.clone()),
        ("${auth_uuid}", session.uuid.clone()),
        ("${auth_access_token}", session._access_token.clone()),
        (
            "${user_type}",
            if session.offline { "legacy" } else { "msa" }.into(),
        ),
        ("${version_type}", "release".into()),
        ("${user_properties}", "{}".into()),
        (
            "${auth_session}",
            format!("token:{}:{}", session._access_token, session.uuid),
        ),
        (
            "${game_assets}",
            minecraft
                .join("assets/virtual")
                .join(&descriptor.asset_index)
                .to_string_lossy()
                .into_owned(),
        ),
        ("${clientid}", CLIENT_ID.into()),
        ("${auth_xuid}", String::new()),
        ("${launcher_name}", "Valiand".into()),
        ("${launcher_version}", env!("CARGO_PKG_VERSION").into()),
        (
            "${library_directory}",
            minecraft.join("libraries").to_string_lossy().into_owned(),
        ),
        (
            "${classpath_separator}",
            if cfg!(target_os = "windows") {
                ";".into()
            } else {
                ":".into()
            },
        ),
    ];
    replacements
        .into_iter()
        .fold(value.to_string(), |text, (from, to)| {
            text.replace(from, &to)
        })
}

/// Argumentos para entrar directo a un servidor. Desde 1.20 Minecraft usa
/// `--quickPlayMultiplayer`; las versiones anteriores aceptan `--server`.
pub(crate) fn server_join_arguments(
    version_json_text: &str,
    server: &servers::ServerAddress,
) -> Vec<String> {
    if version_json_text.contains("quickPlayMultiplayer") {
        vec!["--quickPlayMultiplayer".into(), server.display()]
    } else {
        vec![
            "--server".into(),
            server.host.clone(),
            "--port".into(),
            server.port.to_string(),
        ]
    }
}

// Asíncrono para no bloquear la ventana: así la «X» de cancelar responde
// mientras se extraen las nativas y se arma el proceso.
#[tauri::command]
pub async fn launch_selected_minecraft(
    app: tauri::AppHandle,
    auth: State<'_, AuthState>,
    runtime: State<'_, RuntimeState>,
    server: Option<String>,
    keep_open: Option<bool>,
) -> Result<String, String> {
    // Un «Cancelar» de un intento anterior no debe frenar este inicio.
    runtime.cancel_requested.store(false, Ordering::SeqCst);
    let hide_launcher = keep_open == Some(false);
    let server = server
        .filter(|value| !value.trim().is_empty())
        .map(|value| servers::ServerAddress::parse(&value))
        .transpose()?;
    let version = read_selected_version();
    let instance_id = read_selected_instance();
    if runtime
        .game_pid
        .lock()
        .map_err(|_| "Estado del proceso bloqueado")?
        .is_some()
    {
        return Err("Minecraft ya está ejecutándose".into());
    }
    let session = auth
        .minecraft_session
        .lock()
        .map_err(|_| "Estado de autenticación bloqueado")?
        .clone()
        .ok_or("Inicia sesión con Microsoft desde Cuenta antes de jugar")?;
    let instance_dir = valiand_data_directory()?
        .join("instances-data")
        .join(&instance_id);
    let descriptor: InstanceDescriptor = serde_json::from_slice(
        &fs::read(instance_dir.join("valiand-instance.json"))
            .map_err(|_| "Prepara esta versión antes de jugar")?,
    )
    .map_err(|error| error.to_string())?;
    let minecraft = minecraft_directory().ok_or("No se pudo localizar Minecraft")?;
    emit_launch(
        &app,
        18,
        "Instancia",
        format!("Cargando {} ({})", version, descriptor.state),
    );
    let base_meta = version_manager::read_launch_metadata(&descriptor.version_json)?;
    let natives = instance_dir.join("natives");
    version_manager::extract_natives(&descriptor.version_json, &minecraft, &natives)?;
    ensure_not_cancelled(&runtime)?;
    let mut classpath =
        version_manager::classpath(&descriptor.version_json, &minecraft, &descriptor.client_jar)?;
    let mut main_class = base_meta.main_class;
    if descriptor.state == "fabric-ready" {
        if let Some(loader) = &descriptor.loader_version {
            let profile = format!("fabric-loader-{loader}-{version}");
            let profile_json = minecraft
                .join("versions")
                .join(&profile)
                .join(format!("{profile}.json"));
            let value: serde_json::Value = serde_json::from_slice(
                &fs::read(&profile_json).map_err(|_| "El perfil de Fabric está incompleto")?,
            )
            .map_err(|error| error.to_string())?;
            main_class = value
                .get("mainClass")
                .and_then(|item| item.as_str())
                .unwrap_or("net.fabricmc.loader.impl.launch.knot.KnotClient")
                .into();
            for library in value
                .get("libraries")
                .and_then(|item| item.as_array())
                .into_iter()
                .flatten()
            {
                if let Some(name) = library.get("name").and_then(|item| item.as_str()) {
                    if let Some(path) = library_path_from_name(&minecraft.join("libraries"), name) {
                        if path.exists() {
                            classpath.push(path);
                        }
                    }
                }
            }
            let profile_jar = minecraft
                .join("versions")
                .join(&profile)
                .join(format!("{profile}.jar"));
            if profile_jar.exists() {
                classpath.pop();
                classpath.push(profile_jar);
            }
        }
    }
    let java = descriptor
        .java_path
        .clone()
        .ok_or("La instancia no tiene un runtime Java preparado")?;
    let separator = if cfg!(target_os = "windows") {
        ";"
    } else {
        ":"
    };
    let cp = classpath
        .iter()
        .map(|path| path.to_string_lossy())
        .collect::<Vec<_>>()
        .join(separator);
    fs::create_dir_all(&descriptor.game_directory).map_err(|error| error.to_string())?;
    let log_dir = valiand_data_directory()?.join("logs");
    fs::create_dir_all(&log_dir).map_err(|error| error.to_string())?;
    let stdout = File::create(log_dir.join(logs::launcher_log_name(&instance_id)))
        .map_err(|error| error.to_string())?;
    let stderr = stdout.try_clone().map_err(|error| error.to_string())?;
    emit_launch(
        &app,
        70,
        "Java",
        format!("Java {} · preparando proceso", base_meta.java_major),
    );
    let mut command = std::process::Command::new(java);
    #[cfg(target_os = "windows")]
    command.creation_flags(0x08000000);
    let has_version_jvm_args = !base_meta.jvm_args.is_empty();
    let (memory_mb, width, height, custom_jvm) =
        professional::launch_preferences(&instance_id).unwrap_or((5120, 1280, 720, Vec::new()));
    command
        .current_dir(&descriptor.game_directory)
        .arg("-Xms512M")
        .arg(format!("-Xmx{memory_mb}M"));
    for argument in custom_jvm {
        command.arg(argument);
    }
    if cfg!(target_os = "macos") && !has_version_jvm_args {
        command.arg("-XstartOnFirstThread");
    }
    for argument in base_meta.jvm_args {
        if argument == "-cp"
            || argument.contains("${classpath}")
            || argument.contains("${natives_directory}")
            || argument.starts_with("-Djava.library.path")
        {
            continue;
        }
        command.arg(replace_launch_tokens(
            &argument,
            &descriptor,
            &minecraft,
            &session,
        ));
    }
    let supports_resolution =
        main_class.contains("KnotClient") || main_class.contains("client.main.Main");
    command
        .arg(format!("-Djava.library.path={}", natives.display()))
        .arg("-cp")
        .arg(cp)
        .arg(main_class);
    for argument in base_meta.game_args {
        command.arg(replace_launch_tokens(
            &argument,
            &descriptor,
            &minecraft,
            &session,
        ));
    }
    if supports_resolution {
        command.args([
            "--width",
            &width.to_string(),
            "--height",
            &height.to_string(),
        ]);
    }
    if let Some(server) = &server {
        let version_text = fs::read_to_string(&descriptor.version_json).unwrap_or_default();
        command.args(server_join_arguments(&version_text, server));
        emit_launch(
            &app,
            80,
            "Servidor",
            format!("Entrando a {}", server.display()),
        );
    }
    // Último punto para cancelar: después, Minecraft ya está abierto y se
    // cierra con «Cerrar Minecraft».
    ensure_not_cancelled(&runtime)?;
    let mut child = command
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(stderr))
        .spawn()
        .map_err(|error| format!("No se pudo iniciar Minecraft {version}: {error}"))?;
    let pid = child.id();
    *runtime
        .game_pid
        .lock()
        .map_err(|_| "Estado del proceso bloqueado")? = Some(pid);
    *runtime
        .started_at
        .lock()
        .map_err(|_| "Estado del proceso bloqueado")? = Some(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|error| error.to_string())?
            .as_secs(),
    );
    emit_launch(
        &app,
        100,
        "Jugando",
        format!("Minecraft {version} iniciado"),
    );
    let presence_info = discord::PresenceInfo {
        in_game: true,
        version: version.clone(),
        mode: modes::active_mode_label(&instance_id),
        server: server.as_ref().map(|value| value.display()),
        started_at: discord::now(),
    };
    // «Mantener Valiand abierto» apagado: la ventana se oculta mientras se
    // juega y vuelve a aparecer cuando Minecraft se cierra.
    let main_window = app.get_webview_window("main");
    if hide_launcher {
        if let Some(window) = &main_window {
            let _ = window.hide();
        }
    }
    let monitor = app.clone();
    let monitored_version = version.clone();
    std::thread::spawn(move || {
        discord::show(presence_info);
        let message = child
            .wait()
            .map(|status| {
                if status.success() {
                    format!("Minecraft {monitored_version} se cerró correctamente")
                } else {
                    format!("Minecraft {monitored_version} se cerró con error")
                }
            })
            .unwrap_or_else(|error| error.to_string());
        discord::show_launcher(&monitor.package_info().version.to_string());
        if let Ok(mut value) = monitor.state::<RuntimeState>().game_pid.lock() {
            *value = None;
        }
        if let Ok(mut value) = monitor.state::<RuntimeState>().started_at.lock() {
            *value = None;
        }
        if hide_launcher {
            if let Some(window) = &main_window {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }
        let _ = monitor.emit("game-state", message);
    });
    Ok(format!("Minecraft {version} está abierto"))
}

#[tauri::command]
pub fn cancel_launch(
    app: tauri::AppHandle,
    runtime: State<'_, RuntimeState>,
) -> Result<String, String> {
    runtime.cancel_requested.store(true, Ordering::SeqCst);
    emit_launch(&app, 0, "Cancelado", "El inicio fue cancelado");
    Ok("Inicio cancelado".into())
}

#[tauri::command]
pub fn kill_minecraft(runtime: State<'_, RuntimeState>) -> Result<String, String> {
    let pid = runtime
        .game_pid
        .lock()
        .map_err(|_| "Estado del proceso bloqueado")?
        .ok_or("No hay una instancia de Minecraft ejecutándose")?;
    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("taskkill")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .status();
    #[cfg(not(target_os = "windows"))]
    let status = std::process::Command::new("kill")
        .args(["-TERM", &pid.to_string()])
        .status();
    match status {
        Ok(value) if value.success() => Ok(format!("Se solicitó cerrar Minecraft (PID {pid})")),
        Ok(value) => Err(format!("El sistema no pudo cerrar Minecraft: {value}")),
        Err(error) => Err(format!("No se pudo cerrar Minecraft: {error}")),
    }
}

#[tauri::command]
pub fn runtime_status(runtime: State<'_, RuntimeState>) -> Result<RuntimeStatus, String> {
    let stored_pid = runtime
        .game_pid
        .lock()
        .map_err(|_| "Estado del proceso bloqueado")?;
    let pid = *stored_pid;
    let started_at = *runtime
        .started_at
        .lock()
        .map_err(|_| "Estado del proceso bloqueado")?;
    Ok(RuntimeStatus {
        running: pid.is_some(),
        pid,
        started_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::servers;

    #[test]
    fn server_join_uses_quick_play_when_the_version_supports_it() {
        let server = servers::ServerAddress::parse("play.example.org:25570").unwrap();
        assert_eq!(
            server_join_arguments(
                r#"{"arguments":{"game":["--quickPlayMultiplayer"]}}"#,
                &server
            ),
            vec!["--quickPlayMultiplayer", "play.example.org:25570"]
        );
        assert_eq!(
            server_join_arguments(r#"{"minecraftArguments":"--username x"}"#, &server),
            vec!["--server", "play.example.org", "--port", "25570"]
        );
    }
}
