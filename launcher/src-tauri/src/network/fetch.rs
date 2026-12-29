//! Descarga del índice, los manifiestos y las imágenes, con límites de tamaño.

#[allow(unused_imports)]
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha512};
use std::fs;
use std::path::PathBuf;

pub fn http_client(config: &NetworkConfig) -> Result<reqwest::Client, String> {
    let redirect_config = config.clone();
    reqwest::Client::builder()
        .user_agent(concat!("Valiand-Client/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .redirect(reqwest::redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() >= 8 {
                attempt.error("demasiadas redirecciones")
            } else if redirect_config.parsed_url_allowed(attempt.url()) {
                attempt.follow()
            } else {
                attempt.error("redirección a un origen no permitido")
            }
        }))
        .build()
        .map_err(|error| error.to_string())
}

pub(crate) async fn fetch_limited(
    client: &reqwest::Client,
    url: &str,
    limit: u64,
) -> Result<Vec<u8>, String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| format!("No se pudo conectar con la red: {error}"))?
        .error_for_status()
        .map_err(|error| format!("La red respondió con error: {error}"))?;
    if response
        .content_length()
        .is_some_and(|length| length > limit)
    {
        return Err("La respuesta de la red es demasiado grande".into());
    }
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| error.to_string())?;
        if bytes.len() as u64 + chunk.len() as u64 > limit {
            return Err("La respuesta de la red es demasiado grande".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub(crate) fn network_dir() -> Result<PathBuf, String> {
    let path = crate::professional::data_root()?.join("network");
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    Ok(path)
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NetworkSeen {
    pub(crate) last_sequence: Option<u64>,
}

pub struct LoadedIndex {
    pub index: NetworkIndex,
    pub from_cache: bool,
}

/// Descarga y verifica la lista firmada. Sin conexión usa la última lista
/// verificada para que el jugador vea sus servidores igualmente.
pub async fn load_index(
    config: &NetworkConfig,
    client: &reqwest::Client,
) -> Result<LoadedIndex, String> {
    let key = config.verifying_key()?.ok_or(NOT_CONFIGURED)?;
    if !config.url_allowed(&config.index_url) {
        return Err("La dirección de la red no está permitida".into());
    }
    let directory = network_dir()?;
    let seen_path = directory.join("seen.json");
    let seen: NetworkSeen = fs::read(&seen_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let signature_url = format!("{}.sig", config.index_url);
    let fetched = async {
        let bytes = fetch_limited(client, &config.index_url, MAX_INDEX_BYTES).await?;
        let signature = fetch_limited(client, &signature_url, MAX_SIGNATURE_BYTES).await?;
        Ok::<_, String>((bytes, String::from_utf8_lossy(&signature).into_owned()))
    }
    .await;
    let (bytes, signature, from_cache) = match fetched {
        Ok((bytes, signature)) => (bytes, signature, false),
        Err(error) => {
            let bytes = fs::read(directory.join("network.json")).map_err(|_| error.clone())?;
            let signature =
                fs::read_to_string(directory.join("network.json.sig")).map_err(|_| error)?;
            (bytes, signature, true)
        }
    };
    let index = verify_index(config, &key, &bytes, &signature)?;
    accept_sequence(seen.last_sequence, index.sequence)?;
    if !from_cache {
        fs::write(directory.join("network.json"), &bytes).map_err(|error| error.to_string())?;
        fs::write(directory.join("network.json.sig"), &signature)
            .map_err(|error| error.to_string())?;
        let seen = NetworkSeen {
            last_sequence: Some(index.sequence.max(seen.last_sequence.unwrap_or(0))),
        };
        fs::write(
            &seen_path,
            serde_json::to_vec(&seen).map_err(|error| error.to_string())?,
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(LoadedIndex { index, from_cache })
}

pub async fn load_manifest(
    config: &NetworkConfig,
    client: &reqwest::Client,
    entry: &ServerEntry,
) -> Result<ServerManifest, String> {
    let bytes = fetch_limited(client, &entry.manifest.url, entry.manifest.size).await?;
    parse_manifest(config, entry, &bytes)
}

/// Tipo real del archivo según sus primeros bytes, no su extensión.
pub(crate) fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() > 12 && &bytes[4..8] == b"ftyp" {
        Some("video/mp4")
    } else if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        Some("video/webm")
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum BrandingKind {
    /// Imagen fija: PNG, JPG o WebP.
    Logo,
    /// También GIF, WebP animado y video MP4/WebM.
    Background,
}

pub(crate) fn allowed_mime(kind: BrandingKind, mime: &str) -> bool {
    match kind {
        BrandingKind::Logo => matches!(mime, "image/png" | "image/jpeg" | "image/webp"),
        BrandingKind::Background => true,
    }
}

/// Imagen o video de marca verificado por hash, como data URL para la interfaz.
pub(crate) async fn branding_image(
    client: &reqwest::Client,
    image: &Option<FileRef>,
    kind: BrandingKind,
) -> Option<String> {
    let image = image.as_ref()?;
    let cache = network_dir().ok()?.join("images").join(&image.sha512);
    let bytes = match fs::read(&cache) {
        Ok(bytes) if format!("{:x}", Sha512::digest(&bytes)) == image.sha512 => bytes,
        _ => {
            let bytes = fetch_limited(client, &image.url, image.size).await.ok()?;
            if format!("{:x}", Sha512::digest(&bytes)) != image.sha512 {
                return None;
            }
            if let Some(parent) = cache.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::write(&cache, &bytes);
            bytes
        }
    };
    let mime = image_mime(&bytes).filter(|mime| allowed_mime(kind, mime))?;
    Some(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}
