//! Instancias de juego básicas (instances.json).

use crate::paths::{instances_path, minecraft_directory, replace_file};
use crate::MINECRAFT_VERSION;
use serde::Deserialize;
use serde::Serialize;
use std::fs;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameInstance {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) minecraft_version: String,
    pub(crate) loader_version: String,
    pub(crate) memory_mb: u32,
    pub(crate) jvm_args: Vec<String>,
    pub(crate) game_directory: String,
    pub(crate) performance_profile: String,
}

pub(crate) fn default_instance() -> Result<GameInstance, String> {
    let game_directory = minecraft_directory().ok_or("No se pudo localizar Minecraft")?;
    Ok(GameInstance {
        id: "valiand-1-21-11".into(),
        name: "Valiand 1.21.11".into(),
        minecraft_version: MINECRAFT_VERSION.into(),
        loader_version: "0.19.3".into(),
        memory_mb: 5120,
        jvm_args: vec!["-XX:+UseG1GC".into(), "-XX:+ParallelRefProcEnabled".into()],
        game_directory: game_directory.display().to_string(),
        performance_profile: "CUSTOM".into(),
    })
}

pub(crate) fn read_instances() -> Result<Vec<GameInstance>, String> {
    let path = instances_path()?;
    if !path.exists() {
        let instances = vec![default_instance()?];
        write_instances(&instances)?;
        return Ok(instances);
    }
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    let instances: Vec<GameInstance> =
        serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
    if instances.is_empty() {
        Ok(vec![default_instance()?])
    } else {
        Ok(instances)
    }
}

pub(crate) fn write_instances(instances: &[GameInstance]) -> Result<(), String> {
    let path = instances_path()?;
    let temporary = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(instances).map_err(|error| error.to_string())?;
    fs::write(&temporary, bytes).map_err(|error| error.to_string())?;
    replace_file(&temporary, &path)
}

#[tauri::command]
pub fn list_instances() -> Result<Vec<GameInstance>, String> {
    read_instances()
}

#[tauri::command]
pub fn save_instance(instance: GameInstance) -> Result<GameInstance, String> {
    if instance.name.trim().is_empty() {
        return Err("La instancia necesita un nombre".into());
    }
    if !(2048..=16384).contains(&instance.memory_mb) {
        return Err("La memoria debe estar entre 2 y 16 GB".into());
    }
    if instance.minecraft_version != MINECRAFT_VERSION {
        return Err("Esta versión de Valiand solo admite Minecraft 1.21.11".into());
    }
    let mut instances = read_instances()?;
    if let Some(existing) = instances.iter_mut().find(|item| item.id == instance.id) {
        *existing = instance.clone();
    } else {
        instances.push(instance.clone());
    }
    write_instances(&instances)?;
    Ok(instance)
}
