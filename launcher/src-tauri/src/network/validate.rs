//! Comprobaciones del índice y del manifiesto: firma, rutas, hashes y límites.

#[allow(unused_imports)]
use super::*;
use crate::servers::ServerAddress;
use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{Signature, VerifyingKey};
use sha2::{Digest, Sha512};
use std::collections::HashSet;
use std::path::{Component, PathBuf};

/// Solo páginas http(s) con host, sin usuario ni contraseña en la dirección.
pub fn valid_map_url(value: &str) -> Option<tauri::Url> {
    let value = value.trim();
    if value.is_empty() || value.len() > 300 {
        return None;
    }
    let url = tauri::Url::parse(value).ok()?;
    let web = matches!(url.scheme(), "http" | "https");
    (web && url.host_str().is_some() && url.username().is_empty() && url.password().is_none())
        .then_some(url)
}

pub(crate) fn valid_server_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 40
        && !id.starts_with('-')
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

pub(crate) fn valid_version_text(value: &str, extra: &[char]) -> bool {
    !value.is_empty()
        && value.len() <= 40
        && !value.starts_with('.')
        && value.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') || extra.contains(&c)
        })
}

pub(crate) fn valid_sha512(value: &str) -> bool {
    value.len() == 128 && value.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f'))
}

pub fn valid_accent(value: &str) -> bool {
    value.len() == 7 && value.starts_with('#') && value[1..].chars().all(|c| c.is_ascii_hexdigit())
}

pub(crate) fn check_ref(
    config: &NetworkConfig,
    file: &FileRef,
    limit: u64,
    label: &str,
) -> Result<(), String> {
    if !config.url_allowed(&file.url) {
        return Err(format!("{label}: el origen no está permitido"));
    }
    if !valid_sha512(&file.sha512) {
        return Err(format!("{label}: falta un SHA-512 válido"));
    }
    if file.size == 0 || file.size > limit {
        return Err(format!("{label}: tamaño fuera de rango"));
    }
    Ok(())
}

pub(crate) fn check_branding(
    config: &NetworkConfig,
    branding: &Branding,
    label: &str,
) -> Result<(), String> {
    if let Some(accent) = &branding.accent {
        if !valid_accent(accent) {
            return Err(format!("{label}: color no válido"));
        }
    }
    if let Some(logo) = &branding.logo {
        check_ref(config, logo, MAX_IMAGE_BYTES, label)?;
    }
    if let Some(background) = &branding.background {
        check_ref(config, background, MAX_BACKGROUND_BYTES, label)?;
    }
    Ok(())
}

pub(crate) fn check_news(news: &[NewsItem], label: &str) -> Result<(), String> {
    if news.len() > MAX_NEWS
        || news.iter().any(|item| {
            item.title.trim().is_empty()
                || item.title.chars().count() > 120
                || item.body.chars().count() > 2000
                || item.date.chars().count() > 32
        })
    {
        return Err(format!("{label}: noticias no válidas"));
    }
    Ok(())
}

/// Ruta relativa segura dentro de una de las carpetas gestionadas.
pub fn managed_path(path: &str) -> Result<PathBuf, String> {
    let invalid = || format!("Ruta no permitida en el manifiesto: {path}");
    if path.is_empty() || path.len() > 200 || path.contains('\\') || path.contains(':') {
        return Err(invalid());
    }
    let parts: Vec<&str> = path.split('/').collect();
    if parts.len() < 2
        || parts.len() > 8
        || !MANAGED_ROOTS.contains(&parts[0])
        || parts
            .iter()
            .any(|part| part.is_empty() || part.starts_with('.') || part.ends_with(".download"))
    {
        return Err(invalid());
    }
    let relative: PathBuf = parts.iter().collect();
    if relative
        .components()
        .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err(invalid());
    }
    Ok(relative)
}

pub fn validate_index(config: &NetworkConfig, index: &NetworkIndex) -> Result<(), String> {
    if index.schema != SCHEMA {
        return Err(
            "Esta versión de Valiand no entiende el formato de la red; actualiza el launcher"
                .into(),
        );
    }
    if index.name.trim().is_empty() || index.name.chars().count() > 48 {
        return Err("La red no tiene un nombre válido".into());
    }
    if index.servers.is_empty() || index.servers.len() > MAX_SERVERS {
        return Err("La red no tiene servidores válidos".into());
    }
    check_branding(config, &index.branding, "Marca de la red")?;
    check_news(&index.news, "Red")?;
    let mut ids = HashSet::new();
    for server in &index.servers {
        if !valid_server_id(&server.id) || !ids.insert(server.id.as_str()) {
            return Err(format!(
                "Identificador de servidor no válido: {}",
                server.id
            ));
        }
        if server.name.trim().is_empty() || server.name.chars().count() > 48 {
            return Err(format!("{}: nombre no válido", server.id));
        }
        if server.description.chars().count() > 240 {
            return Err(format!("{}: descripción demasiado larga", server.id));
        }
        ServerAddress::parse(&server.address)?;
        if !valid_version_text(&server.minecraft, &[]) {
            return Err(format!("{}: versión de Minecraft no válida", server.id));
        }
        check_ref(config, &server.manifest, MAX_MANIFEST_BYTES, &server.id)?;
        check_branding(config, &server.branding, &server.id)?;
        if let Some(image) = server.title.as_ref().and_then(|title| title.image.as_ref()) {
            check_ref(config, image, MAX_IMAGE_BYTES, &server.id)?;
        }
        check_news(&server.news, &server.id)?;
        if let Some(map) = &server.map_url {
            if valid_map_url(map).is_none() {
                return Err(format!("{}: la dirección del mapa no es válida", server.id));
            }
        }
    }
    Ok(())
}

pub fn validate_manifest(
    config: &NetworkConfig,
    entry: &ServerEntry,
    manifest: &ServerManifest,
) -> Result<(), String> {
    if manifest.schema != SCHEMA {
        return Err(
            "Esta versión de Valiand no entiende el manifiesto; actualiza el launcher".into(),
        );
    }
    if manifest.id != entry.id || manifest.minecraft != entry.minecraft {
        return Err(format!("El manifiesto no corresponde a {}", entry.name));
    }
    if manifest.loader.kind != "fabric" || !valid_version_text(&manifest.loader.version, &['+']) {
        return Err(format!("{}: loader no admitido", entry.name));
    }
    if let Some(memory) = &manifest.memory {
        let valid = |value: u32| (1024..=32768).contains(&value);
        if !valid(memory.recommended_mb)
            || !valid(memory.minimum_mb)
            || memory.minimum_mb > memory.recommended_mb
        {
            return Err(format!("{}: memoria recomendada no válida", entry.name));
        }
    }
    if manifest.files.len() > MAX_FILES {
        return Err(format!("{}: demasiados archivos", entry.name));
    }
    let mut paths = HashSet::new();
    for file in &manifest.files {
        managed_path(&file.path)?;
        if !paths.insert(file.path.to_ascii_lowercase()) {
            return Err(format!("Archivo repetido en el manifiesto: {}", file.path));
        }
        check_ref(
            config,
            &FileRef {
                url: file.url.clone(),
                size: file.size,
                sha512: file.sha512.clone(),
            },
            MAX_FILE_BYTES,
            &file.path,
        )?;
    }
    Ok(())
}

pub fn verify_index(
    config: &NetworkConfig,
    key: &VerifyingKey,
    index_bytes: &[u8],
    signature_text: &str,
) -> Result<NetworkIndex, String> {
    let signature = STANDARD
        .decode(signature_text.trim())
        .map_err(|_| "La firma de la red no es válida".to_string())?;
    let signature = Signature::from_slice(&signature)
        .map_err(|_| "La firma de la red no es válida".to_string())?;
    key.verify_strict(index_bytes, &signature).map_err(|_| {
        "La lista de servidores no está firmada por el owner; Valiand no la usará".to_string()
    })?;
    let index: NetworkIndex = serde_json::from_slice(index_bytes)
        .map_err(|error| format!("La lista de servidores no es válida: {error}"))?;
    validate_index(config, &index)?;
    Ok(index)
}

pub fn parse_manifest(
    config: &NetworkConfig,
    entry: &ServerEntry,
    bytes: &[u8],
) -> Result<ServerManifest, String> {
    if bytes.len() as u64 != entry.manifest.size
        || format!("{:x}", Sha512::digest(bytes)) != entry.manifest.sha512
    {
        return Err(format!(
            "El manifiesto de {} no coincide con la lista firmada",
            entry.name
        ));
    }
    let manifest: ServerManifest = serde_json::from_slice(bytes)
        .map_err(|error| format!("El manifiesto de {} no es válido: {error}", entry.name))?;
    validate_manifest(config, entry, &manifest)?;
    Ok(manifest)
}

/// Rechaza un índice más antiguo que el último aceptado: impide que alguien
/// sirva una lista vieja (firmada) para volver a instalar un mod retirado.
pub fn accept_sequence(last_seen: Option<u64>, sequence: u64) -> Result<(), String> {
    match last_seen {
        Some(last) if sequence < last => Err(
            "La lista de servidores es más antigua que la que ya tenías; Valiand no la usará"
                .into(),
        ),
        _ => Ok(()),
    }
}
