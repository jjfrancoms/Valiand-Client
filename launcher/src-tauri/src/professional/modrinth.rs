//! Búsqueda e instalación de proyectos de Modrinth.

use super::instance_root;
use serde::{Deserialize, Serialize};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[derive(Serialize, Deserialize)]
pub struct ModrinthHit {
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub downloads: u64,
    pub icon_url: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct ModrinthSearch {
    pub(crate) hits: Vec<ModrinthHit>,
}

#[tauri::command]
pub async fn search_modrinth(query: String, version: String) -> Result<Vec<ModrinthHit>, String> {
    let facets = serde_json::to_string(&vec![
        vec!["project_type:mod"],
        vec!["categories:fabric"],
        vec![&format!("versions:{version}")],
    ])
    .map_err(|e| e.to_string())?;
    let response: ModrinthSearch = reqwest::Client::builder()
        .user_agent(concat!("Valiand-Client/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?
        .get("https://api.modrinth.com/v2/search")
        .query(&[("query", query), ("limit", "20".into()), ("facets", facets)])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    Ok(response.hits)
}

#[tauri::command]
pub async fn install_modrinth(
    instance_id: String,
    version: String,
    project_id: String,
) -> Result<String, String> {
    crate::network::ensure_user_managed(&instance_id)?;
    let client = reqwest::Client::builder()
        .user_agent(concat!("Valiand-Client/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;
    let result = crate::version_manager::install_modrinth_projects(
        &version,
        &instance_root(&instance_id)?.join("mods"),
        &[project_id],
        &client,
        false,
    )
    .await?;
    Ok(format!(
        "{} archivos instalados; {} no disponibles",
        result.0,
        result.1.len()
    ))
}
