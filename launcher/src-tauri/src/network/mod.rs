//! Red de servidores del owner.
//!
//! El owner publica un índice firmado (`network.json` + `network.json.sig`) con
//! sus servidores. Cada servidor apunta a un manifiesto por URL, tamaño y
//! SHA-512, y el manifiesto lista cada archivo (mods, config, packs, shaders)
//! con su URL, tamaño y SHA-512. La firma Ed25519 se comprueba con la clave
//! pública integrada en el launcher, así que solo la clave privada del owner
//! puede cambiar lo que instalan los jugadores: ni un mirror, ni un enlace
//! cambiado, ni alguien con acceso a otra cuenta.
//!
//! Partes: `index` (formato), `validate` (firma y límites), `fetch` (descargas),
//! `sync` (archivos de cada servidor) y `overview` (lo que ve el launcher).

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ed25519_dalek::VerifyingKey;
use serde::Deserialize;

mod fetch;
mod index;
mod overview;
mod sync;
#[cfg(test)]
mod tests;
mod title_maker;
mod validate;

pub use fetch::*;
pub use index::*;
pub use overview::*;
pub use sync::*;
pub use title_maker::*;
pub use validate::*;

pub const SCHEMA: u32 = 1;

pub const SERVER_INSTANCE_PREFIX: &str = "server-";

pub const MANAGED_ROOTS: [&str; 4] = ["mods", "config", "resourcepacks", "shaderpacks"];

pub const DISABLED_MODS_DIR: &str = "mods-desactivados";

pub const NOT_CONFIGURED: &str =
    "La red de servidores todavía no está configurada en este launcher";

pub(crate) const CONFIG_JSON: &str = include_str!("../../network.config.json");

pub(crate) const STATE_FILE: &str = "valiand-network-state.json";

pub(crate) const MAX_INDEX_BYTES: u64 = 1024 * 1024;

pub(crate) const MAX_SIGNATURE_BYTES: u64 = 512;

pub(crate) const MAX_MANIFEST_BYTES: u64 = 4 * 1024 * 1024;

pub(crate) const MAX_IMAGE_BYTES: u64 = 2 * 1024 * 1024;

/// El fondo de Inicio puede ser un video corto en bucle.
pub(crate) const MAX_BACKGROUND_BYTES: u64 = 10 * 1024 * 1024;

pub(crate) const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;

pub(crate) const MAX_FILES: usize = 2000;

pub(crate) const MAX_SERVERS: usize = 50;

pub(crate) const MAX_NEWS: usize = 20;

pub(crate) const PARALLEL_DOWNLOADS: usize = 6;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkConfig {
    pub index_url: String,
    pub public_key: String,
    pub allowed_hosts: Vec<String>,
    /// Repositorio de GitHub (dueño/nombre) donde vive la carpeta network/.
    /// Solo lo usa el panel de owner.
    #[serde(default)]
    pub repository: Option<String>,
}

impl NetworkConfig {
    pub fn embedded() -> Result<Self, String> {
        serde_json::from_str(CONFIG_JSON)
            .map_err(|error| format!("network.config.json no es válido: {error}"))
    }

    pub fn verifying_key(&self) -> Result<Option<VerifyingKey>, String> {
        let text = self.public_key.trim();
        if text.is_empty() {
            return Ok(None);
        }
        let bytes = URL_SAFE_NO_PAD
            .decode(text)
            .map_err(|_| "La clave pública de la red no es válida".to_string())?;
        let bytes: [u8; 32] = bytes
            .try_into()
            .map_err(|_| "La clave pública de la red debe tener 32 bytes".to_string())?;
        VerifyingKey::from_bytes(&bytes)
            .map(Some)
            .map_err(|_| "La clave pública de la red no es válida".to_string())
    }

    pub fn url_allowed(&self, value: &str) -> bool {
        url::Url::parse(value).is_ok_and(|url| self.parsed_url_allowed(&url))
    }

    fn parsed_url_allowed(&self, url: &url::Url) -> bool {
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.port().is_none()
            && url
                .host_str()
                .is_some_and(|host| self.allowed_hosts.iter().any(|allowed| allowed == host))
    }
}

pub fn server_instance_id(server_id: &str) -> String {
    format!("{SERVER_INSTANCE_PREFIX}{server_id}")
}

pub fn is_server_instance(instance_id: &str) -> bool {
    instance_id.starts_with(SERVER_INSTANCE_PREFIX)
}

/// Bloquea los cambios manuales de mods en instancias que administra el owner.
pub fn ensure_user_managed(instance_id: &str) -> Result<(), String> {
    if is_server_instance(instance_id) {
        Err(
            "Esta instancia la administra el servidor: sus mods se actualizan solos al jugar"
                .into(),
        )
    } else {
        Ok(())
    }
}
