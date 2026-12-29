//! Subida y descarga de skins de la cuenta.

use crate::accounts::{fresh_account_session, read_account_summaries};
use crate::auth::AuthState;
use base64::Engine;
use rand::{distr::Alphanumeric, Rng};
use std::time::Duration;
use tauri::State;

/// Lee ancho y alto de la cabecera IHDR de un PNG.
pub(crate) fn png_dimensions(png: &[u8]) -> Option<(u32, u32)> {
    if png.len() < 24 || !png.starts_with(b"\x89PNG\r\n\x1a\n") || &png[12..16] != b"IHDR" {
        return None;
    }
    let width = u32::from_be_bytes(png[16..20].try_into().ok()?);
    let height = u32::from_be_bytes(png[20..24].try_into().ok()?);
    Some((width, height))
}

/// Sube la skin a la cuenta activa de Minecraft Java. El cuerpo multipart se
/// arma a mano para no añadir dependencias.
#[tauri::command]
pub async fn upload_minecraft_skin(
    auth: State<'_, AuthState>,
    png: Vec<u8>,
    slim: bool,
) -> Result<String, String> {
    if png.len() > 1_048_576 {
        return Err("La skin no puede superar 1 MB".into());
    }
    match png_dimensions(&png) {
        Some((64, 64)) | Some((64, 32)) => {}
        Some((width, height)) => {
            return Err(format!(
                "La skin mide {width}×{height}; Minecraft solo acepta 64×64 o 64×32"
            ))
        }
        None => return Err("El archivo no es un PNG válido".into()),
    }
    let active_uuid = read_account_summaries()?
        .into_iter()
        .find(|account| account.active)
        .map(|account| account.uuid);
    let session = if let Some(uuid) = active_uuid {
        Some(fresh_account_session(&uuid).await?)
    } else {
        let stored = auth
            .minecraft_session
            .lock()
            .map_err(|_| "Estado de autenticación bloqueado")?
            .clone();
        stored
    }
    .ok_or("Inicia sesión con Microsoft para subir tu skin")?;
    let boundary: String = rand::rng()
        .sample_iter(&Alphanumeric)
        .take(24)
        .map(char::from)
        .collect();
    let mut body = Vec::with_capacity(png.len() + 512);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"variant\"\r\n\r\n{}\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"skin.png\"\r\nContent-Type: image/png\r\n\r\n",
            if slim { "slim" } else { "classic" }
        )
        .as_bytes(),
    );
    body.extend_from_slice(&png);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let response = reqwest::Client::builder()
        .user_agent(concat!("Valiand-Client/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|error| error.to_string())?
        .post("https://api.minecraftservices.com/minecraft/profile/skins")
        .bearer_auth(&session._access_token)
        .header(
            reqwest::header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(|error| format!("No se pudo conectar con Minecraft: {error}"))?;
    match response.status().as_u16() {
        200..=299 => Ok(format!("Skin aplicada a {}", session.username)),
        400 => Err("Minecraft rechazó la imagen; revisa que sea una skin válida".into()),
        401 | 403 => Err("Tu sesión de Minecraft caducó; vuelve a iniciar sesión".into()),
        429 => Err(
            "Minecraft limita los cambios de skin; espera un minuto y vuelve a intentarlo".into(),
        ),
        status => Err(format!("Minecraft respondió con el error {status}")),
    }
}

/// Descarga la skin que la cuenta tiene puesta en Minecraft (la del perfil
/// de Mojang), para dibujar su cabeza en el avatar. No necesita sesión: el
/// servidor de sesiones de Mojang publica la textura de cualquier perfil.
#[tauri::command]
pub async fn minecraft_skin_texture(uuid: String) -> Result<Vec<u8>, String> {
    let id: String = uuid.chars().filter(|c| *c != '-').collect();
    if id.len() != 32 || !id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("UUID de cuenta no válido".into());
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!("Valiand-Client/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|error| error.to_string())?;
    let profile: serde_json::Value = client
        .get(format!(
            "https://sessionserver.mojang.com/session/minecraft/profile/{id}"
        ))
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| error.to_string())?
        .json()
        .await
        .map_err(|error| error.to_string())?;
    let encoded = profile["properties"]
        .as_array()
        .and_then(|properties| {
            properties
                .iter()
                .find(|property| property["name"] == "textures")
        })
        .and_then(|property| property["value"].as_str())
        .ok_or("El perfil no trae texturas")?;
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|error| error.to_string())?;
    let textures: serde_json::Value =
        serde_json::from_slice(&decoded).map_err(|error| error.to_string())?;
    let url = textures["textures"]["SKIN"]["url"]
        .as_str()
        .ok_or("La cuenta usa la skin por defecto")?;
    // Solo se acepta el servidor oficial de texturas de Minecraft.
    let path = url
        .strip_prefix("http://textures.minecraft.net/texture/")
        .or_else(|| url.strip_prefix("https://textures.minecraft.net/texture/"))
        .filter(|hash| !hash.is_empty() && hash.chars().all(|c| c.is_ascii_alphanumeric()))
        .ok_or("La skin viene de un servidor no oficial")?;
    let png = client
        .get(format!("https://textures.minecraft.net/texture/{path}"))
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| error.to_string())?
        .bytes()
        .await
        .map_err(|error| error.to_string())?;
    if png.len() > 1_048_576 {
        return Err("La skin descargada es demasiado grande".into());
    }
    match png_dimensions(&png) {
        Some((64, 64)) | Some((64, 32)) => Ok(png.to_vec()),
        _ => Err("La skin descargada no es un PNG válido de 64×64 o 64×32".into()),
    }
}
