fn main() {
    // La ventana de Blockbench llama a un solo comando, con su propio permiso
    // (capabilities/title-maker.json).
    tauri_build::try_build(tauri_build::Attributes::new().plugin(
        "title-maker",
        tauri_build::InlinedPlugin::new().commands(&["title_ready"]),
    ))
    .expect("no se pudo preparar la app");
}
