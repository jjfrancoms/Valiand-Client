//! «Crear en Blockbench»: abre la página oficial de Blockbench con el plugin
//! Minecraft Title Generator y recoge el título terminado.
//!
//! El plugin, sus letras y sus texturas no se pueden redistribuir, así que se
//! cargan siempre desde Blockbench; a la red solo llega la imagen del owner.
//! Esa ventana solo tiene un permiso (capabilities/title-maker.json): entregar
//! una imagen PNG con `title_ready`.

#[allow(unused_imports)]
use super::*;
use base64::engine::general_purpose::STANDARD;
use tauri::{Emitter, Manager, Runtime};

const LABEL: &str = "title-maker";
const PAGE: &str = "https://web.blockbench.net/";
const SCRIPT: &str = include_str!("title_maker.js");
const READY_EVENT: &str = "owner-title-ready";

/// Igual que `freezePrototype` de Tauri, menos en la página de Blockbench: sus
/// librerías escriben en `constructor` y con la protección no arrancan.
pub fn freeze_prototype<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("freeze-prototype")
        .js_init_script(
            r#"if (location.origin !== "https://web.blockbench.net") Object.freeze(Object.prototype);"#
                .to_string(),
        )
        .build()
}

/// Comprueba que lo que llega es de verdad una imagen PNG de tamaño normal.
pub(crate) fn check_title_image(image: &str) -> Result<(), String> {
    if image.len() as u64 > MAX_IMAGE_BYTES / 3 * 4 {
        return Err("El título supera 2 MB. Usa uno más sencillo.".into());
    }
    let bytes = STANDARD
        .decode(image)
        .map_err(|_| "El título no llegó completo. Vuelve a intentarlo.")?;
    if image_mime(&bytes) != Some("image/png") {
        return Err("Blockbench no devolvió una imagen válida.".into());
    }
    Ok(())
}

/// Lo llama la barra de la ventana de Blockbench con el título en base64.
#[tauri::command]
async fn title_ready<R: Runtime>(app: tauri::AppHandle<R>, image: String) -> Result<(), String> {
    check_title_image(&image)?;
    app.emit_to("main", READY_EVENT, image)
        .map_err(|e| e.to_string())?;
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
    Ok(())
}

pub fn title_maker<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("title-maker")
        .invoke_handler(tauri::generate_handler![title_ready])
        .build()
}

/// Cierra Blockbench cuando el launcher ya guardó el título. Sin preguntar:
/// Blockbench avisa de «cambios sin guardar» aunque el título ya se entregó.
#[tauri::command]
pub async fn close_title_maker(app: tauri::AppHandle) -> Result<(), String> {
    match app.get_webview_window(LABEL) {
        Some(window) => window.destroy().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn open_title_maker(app: tauri::AppHandle, name: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    let name: String = name.trim().chars().take(48).collect();
    let name = serde_json::to_string(&name).map_err(|e| e.to_string())?;
    let page = PAGE.parse().map_err(|_| "Dirección no válida")?;
    tauri::WebviewWindowBuilder::new(&app, LABEL, tauri::WebviewUrl::External(page))
        .title("Título · Blockbench")
        .inner_size(1240.0, 820.0)
        .min_inner_size(900.0, 620.0)
        .initialization_script(format!("window.__VALIAND_TITLE_NAME__ = {name};\n{SCRIPT}"))
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}
