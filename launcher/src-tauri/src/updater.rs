//! Comprobación de actualizaciones del launcher.

use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub(crate) current_version: String,
    pub(crate) latest_version: String,
    pub(crate) available: bool,
    pub(crate) release_url: String,
    pub(crate) signed_install_required: bool,
}

#[tauri::command]
pub async fn check_launcher_update() -> Result<UpdateStatus, String> {
    let response: serde_json::Value = reqwest::Client::builder()
        .user_agent(concat!("Valiand-Client/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?
        .get("https://api.github.com/repos/jjfrancoms/Valiand-Client/releases/latest")
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let latest = response
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("0.3.0")
        .trim_start_matches('v')
        .to_string();
    let current = env!("CARGO_PKG_VERSION").to_string();
    Ok(UpdateStatus {
        available: latest != current,
        current_version: current,
        latest_version: latest,
        release_url: response
            .get("html_url")
            .and_then(|v| v.as_str())
            .unwrap_or("https://github.com/jjfrancoms/Valiand-Client/releases")
            .into(),
        signed_install_required: true,
    })
}
