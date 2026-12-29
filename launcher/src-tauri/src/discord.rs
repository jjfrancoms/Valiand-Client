//! Discord Rich Presence por IPC local, sin dependencias externas.
//!
//! Discord expone un socket local (`discord-ipc-N`): una tubería con nombre en
//! Windows y un socket Unix en macOS/Linux. Cada mensaje es
//! `[opcode u32 LE][longitud u32 LE][JSON]`. La actividad dura mientras la
//! conexión siga abierta, así que se mantiene en un hilo propio.
//!
//! Es como cualquier juego: siempre activo, sin opción en el launcher. Desde
//! que se abre Valiand sale «En el launcher» y, al jugar, la versión, la
//! modalidad y el servidor. Quien no quiera mostrarlo lo oculta en Discord
//! (Ajustes › Privacidad de la actividad), como con cualquier otro juego.
//!
//! Requiere el ID de una aplicación de Discord, definido al compilar con
//! `AUREUS_DISCORD_CLIENT_ID`; sin él no se hace nada.

use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    io::{Read, Write},
    path::PathBuf,
    sync::{mpsc, Mutex},
    time::Duration,
};

const CLIENT_ID: Option<&str> = option_env!("AUREUS_DISCORD_CLIENT_ID");
const MAX_FRAME: u32 = 64 * 1024;

/// Qué mostrar. `in_game` falso = el launcher abierto sin jugar; entonces
/// `version` es la versión de Valiand.
#[derive(Clone)]
pub struct PresenceInfo {
    pub in_game: bool,
    pub version: String,
    pub mode: Option<String>,
    pub server: Option<String>,
    pub started_at: u64,
}

fn valid_client_id(value: &str) -> bool {
    (17..=20).contains(&value.len()) && value.chars().all(|c| c.is_ascii_digit())
}

fn client_id() -> Option<&'static str> {
    CLIENT_ID.filter(|value| valid_client_id(value))
}

/// Botón de la actividad («Unirse al Discord», «Tienda»…). Discord admite
/// hasta dos y solo los ven los demás, no quien juega.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PresenceButton {
    pub label: String,
    pub url: String,
}

pub const MAX_BUTTONS: usize = 2;

/// Límites de Discord: texto de 1 a 32 caracteres y enlace https de hasta 512.
pub fn valid_button(button: &PresenceButton) -> bool {
    let label = button.label.trim();
    let url = button.url.trim();
    !label.is_empty()
        && label.chars().count() <= 32
        && url.len() <= 512
        && reqwest::Url::parse(url)
            .map(|parsed| parsed.scheme() == "https" && parsed.host_str().is_some())
            .unwrap_or(false)
}

fn clean_buttons(buttons: Vec<PresenceButton>) -> Vec<PresenceButton> {
    buttons
        .into_iter()
        .filter(valid_button)
        .map(|button| PresenceButton { label: button.label.trim().into(), url: button.url.trim().into() })
        .take(MAX_BUTTONS)
        .collect()
}

pub fn frame(opcode: u32, payload: &serde_json::Value) -> Vec<u8> {
    let body = payload.to_string().into_bytes();
    let mut output = Vec::with_capacity(body.len() + 8);
    output.extend_from_slice(&opcode.to_le_bytes());
    output.extend_from_slice(&(body.len() as u32).to_le_bytes());
    output.extend(body);
    output
}

fn read_frame<R: Read + ?Sized>(reader: &mut R) -> Result<(u32, serde_json::Value), String> {
    let mut header = [0u8; 8];
    reader.read_exact(&mut header).map_err(|e| e.to_string())?;
    let opcode = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
    let length = u32::from_le_bytes([header[4], header[5], header[6], header[7]]);
    if length > MAX_FRAME {
        return Err("Respuesta de Discord demasiado grande".into());
    }
    let mut body = vec![0u8; length as usize];
    reader.read_exact(&mut body).map_err(|e| e.to_string())?;
    Ok((opcode, serde_json::from_slice(&body).unwrap_or_default()))
}

pub fn activity_payload(info: &PresenceInfo, pid: u32, buttons: &[PresenceButton]) -> serde_json::Value {
    let (details, state) = if info.in_game {
        let details = match &info.mode {
            Some(mode) => format!("Minecraft {} · {mode}", info.version),
            None => format!("Minecraft {}", info.version),
        };
        let state = match &info.server {
            Some(server) => format!("En {server}"),
            None => "Un jugador".to_string(),
        };
        (details, state)
    } else {
        ("En el launcher".to_string(), format!("Valiand Client {}", info.version))
    };
    let mut activity = json!({
        "details": details,
        "state": state,
        "timestamps": { "start": info.started_at },
        // «logo» es el nombre de la imagen subida en Rich Presence ›
        // Art Assets de la aplicación de Discord. Si no existe, Discord
        // muestra la actividad sin imagen.
        "assets": { "large_image": "logo", "large_text": "Valiand Client" },
        "instance": false
    });
    if !buttons.is_empty() {
        activity["buttons"] = json!(buttons);
    }
    json!({
        "cmd": "SET_ACTIVITY",
        "args": { "pid": pid, "activity": activity },
        "nonce": format!("valiand-{}-{}", pid, info.started_at)
    })
}

trait IpcStream: Read + Write + Send {}
impl<T: Read + Write + Send> IpcStream for T {}

fn socket_candidates() -> Vec<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        (0..10)
            .map(|index| PathBuf::from(format!(r"\\?\pipe\discord-ipc-{index}")))
            .collect()
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut bases: Vec<PathBuf> = ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"]
            .iter()
            .filter_map(|name| std::env::var_os(name).map(PathBuf::from))
            .collect();
        bases.push(PathBuf::from("/tmp"));
        let mut output = Vec::new();
        for base in bases {
            for prefix in ["", "app/com.discordapp.Discord/", "snap.discord/"] {
                for index in 0..10 {
                    output.push(base.join(format!("{prefix}discord-ipc-{index}")));
                }
            }
        }
        output
    }
}

fn connect() -> Option<Box<dyn IpcStream>> {
    for path in socket_candidates() {
        #[cfg(target_os = "windows")]
        {
            if let Ok(pipe) = std::fs::OpenOptions::new().read(true).write(true).open(&path) {
                return Some(Box::new(pipe));
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            if let Ok(stream) = std::os::unix::net::UnixStream::connect(&path) {
                let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));
                return Some(Box::new(stream));
            }
        }
    }
    None
}

fn announce(stream: &mut dyn IpcStream, client_id: &str, activity: &serde_json::Value) -> Result<(), String> {
    stream
        .write_all(&frame(0, &json!({ "v": 1, "client_id": client_id })))
        .map_err(|e| e.to_string())?;
    let (opcode, ready) = read_frame(stream)?;
    if opcode != 1 || ready["evt"] != "READY" {
        return Err("Discord rechazó la conexión".into());
    }
    stream
        .write_all(&frame(1, activity))
        .map_err(|e| e.to_string())?;
    let _ = read_frame(stream);
    Ok(())
}

/// Presencia activa; al soltarla se cierra la conexión y Discord la borra.
pub struct Presence {
    stop: mpsc::Sender<()>,
}

impl Drop for Presence {
    fn drop(&mut self) {
        let _ = self.stop.send(());
    }
}

/// Presencia que se está mostrando ahora. Cambiarla cierra la anterior.
static CURRENT: Mutex<Option<Presence>> = Mutex::new(None);
/// Lo último que se pidió mostrar, para volver a anunciarlo si cambian los botones.
static LAST_INFO: Mutex<Option<PresenceInfo>> = Mutex::new(None);
/// Botones que publicó el owner de la red (Owner › Tu red › Discord).
static BUTTONS: Mutex<Vec<PresenceButton>> = Mutex::new(Vec::new());

/// Cambia los botones de la actividad. Si son otros, se vuelve a anunciar lo
/// mismo que se veía (con la misma hora de inicio) para que aparezcan ya.
pub fn set_buttons(buttons: Vec<PresenceButton>) {
    let buttons = clean_buttons(buttons);
    let changed = match BUTTONS.lock() {
        Ok(mut current) if *current != buttons => {
            *current = buttons;
            true
        }
        _ => false,
    };
    if !changed {
        return;
    }
    let last = LAST_INFO.lock().ok().and_then(|info| info.clone());
    if let Some(info) = last {
        show(info);
    }
}

/// Muestra esta actividad en Discord en lugar de la anterior. Si Discord no
/// está abierto, lo vuelve a intentar cada 15 s, así aparece en cuanto se
/// abre. Nunca bloquea ni falla.
pub fn show(info: PresenceInfo) {
    if let Ok(mut last) = LAST_INFO.lock() {
        *last = Some(info.clone());
    }
    let Some(client_id) = client_id() else { return };
    let buttons = BUTTONS.lock().map(|buttons| buttons.clone()).unwrap_or_default();
    let (stop, stopped) = mpsc::channel::<()>();
    std::thread::spawn(move || {
        let activity = activity_payload(&info, std::process::id(), &buttons);
        loop {
            if let Some(mut stream) = connect() {
                if announce(stream.as_mut(), client_id, &activity).is_ok() {
                    let _ = stopped.recv();
                    return;
                }
            }
            match stopped.recv_timeout(Duration::from_secs(15)) {
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                _ => return,
            }
        }
    });
    if let Ok(mut current) = CURRENT.lock() {
        *current = Some(Presence { stop });
    }
}

/// Lo que se ve con el launcher abierto y sin jugar.
pub fn show_launcher(app_version: &str) {
    show(PresenceInfo {
        in_game: false,
        version: app_version.to_string(),
        mode: None,
        server: None,
        started_at: now(),
    });
}

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(server: Option<&str>) -> PresenceInfo {
        PresenceInfo {
            in_game: true,
            version: "1.21.11".into(),
            mode: Some("Bedwars".into()),
            server: server.map(str::to_string),
            started_at: 1_765_000_000,
        }
    }

    #[test]
    fn frames_use_little_endian_header() {
        let bytes = frame(1, &json!({"a": 1}));
        assert_eq!(&bytes[..4], &1u32.to_le_bytes());
        assert_eq!(&bytes[4..8], &7u32.to_le_bytes());
        let (opcode, body) = read_frame(&mut bytes.as_slice()).unwrap();
        assert_eq!(opcode, 1);
        assert_eq!(body["a"], 1);
    }

    #[test]
    fn game_activity_shows_version_mode_and_server() {
        let shown = activity_payload(&info(Some("play.example.org")), 7, &[]);
        assert_eq!(shown["args"]["activity"]["state"], "En play.example.org");
        assert_eq!(shown["args"]["activity"]["details"], "Minecraft 1.21.11 · Bedwars");
        assert_eq!(shown["args"]["activity"]["assets"]["large_image"], "logo");
        assert_eq!(shown["args"]["pid"], 7);
        let solo = activity_payload(&info(None), 7, &[]);
        assert_eq!(solo["args"]["activity"]["state"], "Un jugador");
    }

    #[test]
    fn launcher_activity_names_the_launcher() {
        let launcher = PresenceInfo { in_game: false, version: "1.0.3".into(), mode: None, server: None, started_at: 1 };
        let payload = activity_payload(&launcher, 7, &[]);
        assert_eq!(payload["args"]["activity"]["details"], "En el launcher");
        assert_eq!(payload["args"]["activity"]["state"], "Valiand Client 1.0.3");
        assert_eq!(payload["args"]["activity"]["assets"]["large_image"], "logo");
    }

    #[test]
    fn buttons_follow_discord_limits() {
        let button = |label: &str, url: &str| PresenceButton { label: label.into(), url: url.into() };
        assert!(valid_button(&button("Unirse al Discord", "https://discord.gg/abc")));
        assert!(!valid_button(&button("", "https://discord.gg/abc")));
        assert!(!valid_button(&button("Unirse", "http://discord.gg/abc")));
        assert!(!valid_button(&button("Unirse", "javascript:alert(1)")));
        assert!(!valid_button(&button(&"x".repeat(33), "https://discord.gg/abc")));
        let kept = clean_buttons(vec![
            button(" Unirse ", "https://discord.gg/abc"),
            button("Mal", "ftp://x"),
            button("Tienda", "https://tienda.example.org"),
            button("Sobra", "https://example.org"),
        ]);
        assert_eq!(kept, vec![button("Unirse", "https://discord.gg/abc"), button("Tienda", "https://tienda.example.org")]);
        let payload = activity_payload(&info(None), 7, &kept);
        assert_eq!(payload["args"]["activity"]["buttons"][0]["label"], "Unirse");
        assert!(activity_payload(&info(None), 7, &[])["args"]["activity"].get("buttons").is_none());
    }

    #[test]
    fn client_ids_must_be_discord_snowflakes() {
        assert!(valid_client_id("123456789012345678"));
        assert!(!valid_client_id(""));
        assert!(!valid_client_id("abc"));
        assert!(!valid_client_id("1234567890123456789012"));
    }

    #[cfg(unix)]
    #[test]
    fn announce_speaks_the_ipc_protocol() {
        use std::os::unix::net::{UnixListener, UnixStream};
        let path = std::env::temp_dir().join(format!("valiand-discord-{}", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let listener = UnixListener::bind(&path).unwrap();
        let fake = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let (opcode, hello) = read_frame(&mut stream).unwrap();
            assert_eq!(opcode, 0);
            assert_eq!(hello["client_id"], "123456789012345678");
            stream.write_all(&frame(1, &json!({"cmd": "DISPATCH", "evt": "READY"}))).unwrap();
            let (opcode, activity) = read_frame(&mut stream).unwrap();
            stream.write_all(&frame(1, &json!({"cmd": "SET_ACTIVITY"}))).unwrap();
            (opcode, activity)
        });
        let mut client = UnixStream::connect(&path).unwrap();
        let payload = activity_payload(&info(None), 1, &[]);
        announce(&mut client, "123456789012345678", &payload).unwrap();
        let (opcode, activity) = fake.join().unwrap();
        assert_eq!(opcode, 1);
        assert_eq!(activity["cmd"], "SET_ACTIVITY");
        std::fs::remove_file(path).unwrap();
    }
}
