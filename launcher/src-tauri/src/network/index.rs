//! Formato del índice firmado y del manifiesto de cada servidor.

#[allow(unused_imports)]
use super::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileRef {
    pub url: String,
    pub size: u64,
    pub sha512: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Branding {
    #[serde(default)]
    pub accent: Option<String>,
    #[serde(default)]
    pub logo: Option<FileRef>,
    #[serde(default)]
    pub background: Option<FileRef>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsItem {
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub date: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerEntry {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub address: String,
    pub minecraft: String,
    pub manifest: FileRef,
    #[serde(default)]
    pub branding: Branding,
    #[serde(default)]
    pub news: Vec<NewsItem>,
    #[serde(default)]
    pub file_count: usize,
    /// Página del mapa en vivo (squaremap, BlueMap, Dynmap…), si el owner la puso.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map_url: Option<String>,
    /// Aspecto del título 3D de Inicio; sin él se usa el normal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<TitleStyle>,
}

/// Opciones del título 3D. El launcher las dibuja (src/title3d.ts) y usa el
/// valor normal en las que no reconozca, así una red nueva no rompe un
/// launcher viejo.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TitleStyle {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub letters: String,
    #[serde(default)]
    pub texture: String,
    #[serde(default)]
    pub depth: String,
    #[serde(default)]
    pub top: String,
    #[serde(default)]
    pub bottom: String,
    #[serde(default)]
    pub border: String,
    #[serde(default)]
    pub outline: Option<String>,
    /// Título ya hecho (por ejemplo en Blockbench); si está, se ve este.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<FileRef>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkIndex {
    pub schema: u32,
    pub sequence: u64,
    #[serde(default)]
    pub generated_at: String,
    pub name: String,
    #[serde(default)]
    pub branding: Branding,
    #[serde(default)]
    pub news: Vec<NewsItem>,
    pub servers: Vec<ServerEntry>,
    /// Invitación y botones de Discord que el owner edita en «Tu red».
    #[serde(default, skip_serializing_if = "DiscordLinks::is_empty")]
    pub discord: DiscordLinks,
    /// Servidor al que entra PLAY; sin él, el primero de la lista.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub primary_server: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordLinks {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub invite: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub buttons: Vec<crate::discord::PresenceButton>,
}

impl DiscordLinks {
    fn is_empty(&self) -> bool {
        self.invite.is_none() && self.buttons.is_empty()
    }
}

/// Solo invitaciones de Discord (discord.gg/… o discord.com/invite/…).
pub fn valid_discord_invite(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url.trim()) else {
        return false;
    };
    let code = match parsed.host_str() {
        Some("discord.gg") => parsed.path().trim_matches('/'),
        Some("discord.com") => parsed
            .path()
            .strip_prefix("/invite/")
            .unwrap_or("")
            .trim_matches('/'),
        _ => return false,
    };
    parsed.scheme() == "https"
        && !code.is_empty()
        && code.len() <= 32
        && code.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Loader {
    #[serde(rename = "type")]
    pub kind: String,
    pub version: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FileMode {
    /// Siempre igual al del owner: se reemplaza si cambia.
    Always,
    /// Valor inicial: se copia solo si el jugador no tiene ese archivo.
    Once,
}

pub(crate) fn default_mode() -> FileMode {
    FileMode::Always
}

pub(crate) fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestFile {
    pub path: String,
    pub url: String,
    pub size: u64,
    pub sha512: String,
    #[serde(default = "default_mode")]
    pub mode: FileMode,
    #[serde(default)]
    pub source: String,
}

/// Memoria que el owner recomienda para su modpack.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryHint {
    pub recommended_mb: u32,
    pub minimum_mb: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerManifest {
    pub schema: u32,
    pub id: String,
    pub minecraft: String,
    pub loader: Loader,
    #[serde(default = "default_true")]
    pub include_aureus_mod: bool,
    #[serde(default = "default_true")]
    pub exclusive_mods: bool,
    #[serde(default)]
    pub memory: Option<MemoryHint>,
    pub files: Vec<ManifestFile>,
}
