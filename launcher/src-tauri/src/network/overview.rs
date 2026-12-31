//! Lo que ve el launcher: tarjetas de servidores, marca y el mapa en vivo.

#[allow(unused_imports)]
use super::*;
use serde::Serialize;

/// Abre el mapa en vivo de un servidor en una ventana de Valiand. La página es
/// externa: esa ventana no tiene ningún permiso del launcher.
#[tauri::command]
pub async fn open_server_map(
    app: tauri::AppHandle,
    url: String,
    title: String,
) -> Result<(), String> {
    use tauri::Manager;
    let url = valid_map_url(&url).ok_or("La dirección del mapa no es válida")?;
    let title: String = format!("Mapa · {}", title.trim())
        .chars()
        .take(64)
        .collect();
    if let Some(window) = app.get_webview_window("server-map") {
        window.navigate(url).map_err(|e| e.to_string())?;
        let _ = window.set_title(&title);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, "server-map", tauri::WebviewUrl::External(url))
        .title(title)
        .inner_size(1100.0, 740.0)
        .min_inner_size(520.0, 360.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerCard {
    pub(crate) id: String,
    pub(crate) instance_id: String,
    pub(crate) name: String,
    pub(crate) description: String,
    pub(crate) address: String,
    pub(crate) minecraft: String,
    pub(crate) accent: Option<String>,
    pub(crate) logo: Option<String>,
    pub(crate) background: Option<String>,
    pub(crate) news: Vec<NewsItem>,
    pub(crate) file_count: usize,
    pub(crate) synced: bool,
    pub(crate) map_url: Option<String>,
    pub(crate) title: Option<TitleStyle>,
    pub(crate) title_image: Option<String>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NetworkOverview {
    /// Número de la publicación: sube con cada una.
    pub(crate) sequence: u64,
    pub(crate) configured: bool,
    pub(crate) from_cache: bool,
    pub(crate) error: Option<String>,
    pub(crate) name: String,
    pub(crate) accent: Option<String>,
    pub(crate) logo: Option<String>,
    pub(crate) background: Option<String>,
    pub(crate) news: Vec<NewsItem>,
    pub(crate) servers: Vec<ServerCard>,
    /// Invitación del servidor de Discord para el ícono de la barra superior.
    pub(crate) discord_invite: Option<String>,
    /// Servidor al que entra PLAY: el que el owner marcó como principal o,
    /// si no marcó ninguno, el primero de la lista.
    pub(crate) primary_server: Option<String>,
}

#[tauri::command]
pub async fn network_overview() -> Result<NetworkOverview, String> {
    let config = NetworkConfig::embedded()?;
    if config.verifying_key()?.is_none() {
        return Ok(NetworkOverview::default());
    }
    let client = http_client(&config)?;
    let loaded = match load_index(&config, &client).await {
        Ok(loaded) => loaded,
        Err(error) => {
            return Ok(NetworkOverview {
                configured: true,
                error: Some(error),
                ..NetworkOverview::default()
            })
        }
    };
    let index = loaded.index;
    crate::discord::set_buttons(index.discord.buttons.clone());
    let mut servers = Vec::new();
    for server in &index.servers {
        let instance_id = server_instance_id(&server.id);
        let synced = crate::professional::instance_root(&instance_id)
            .map(|root| read_state(&root).server_id == server.id)
            .unwrap_or(false);
        servers.push(ServerCard {
            id: server.id.clone(),
            instance_id,
            name: server.name.clone(),
            description: server.description.clone(),
            address: server.address.clone(),
            minecraft: server.minecraft.clone(),
            // Un solo color para toda la red: el de un servidor se ignora.
            accent: index.branding.accent.clone(),
            logo: branding_image(&client, &server.branding.logo, BrandingKind::Logo).await,
            background: branding_image(
                &client,
                &server.branding.background,
                BrandingKind::Background,
            )
            .await,
            news: server.news.clone(),
            file_count: server.file_count,
            synced,
            map_url: server
                .map_url
                .clone()
                .filter(|url| valid_map_url(url).is_some()),
            title: server.title.clone(),
            title_image: match &server.title {
                Some(title) if title.enabled => {
                    branding_image(&client, &title.image, BrandingKind::Logo).await
                }
                _ => None,
            },
        });
    }
    let primary_server = index
        .primary_server
        .clone()
        .filter(|id| servers.iter().any(|server| &server.id == id))
        .or_else(|| servers.first().map(|server| server.id.clone()));
    Ok(NetworkOverview {
        configured: true,
        sequence: index.sequence,
        from_cache: loaded.from_cache,
        primary_server,
        error: None,
        name: index.name.clone(),
        discord_invite: index
            .discord
            .invite
            .clone()
            .filter(|url| valid_discord_invite(url)),
        accent: index.branding.accent.clone(),
        logo: branding_image(&client, &index.branding.logo, BrandingKind::Logo).await,
        background: branding_image(
            &client,
            &index.branding.background,
            BrandingKind::Background,
        )
        .await,
        news: index.news.clone(),
        servers,
    })
}
