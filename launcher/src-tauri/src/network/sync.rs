//! Sincronización de los archivos de un servidor con su manifiesto.

#[allow(unused_imports)]
use super::*;
use crate::version_manager::{self, ExpectedHash};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha512};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::UNIX_EPOCH;

/// Lo que Valiand instaló la última vez en una instancia de servidor. Solo
/// estos archivos se pueden borrar cuando el owner los retira.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedState {
    #[serde(default)]
    pub server_id: String,
    #[serde(default)]
    pub manifest_sha512: String,
    #[serde(default)]
    pub files: BTreeMap<String, ManagedFile>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ManagedFile {
    pub sha512: String,
    pub mode: FileMode,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub modified: u64,
}

#[derive(Debug, Default)]
pub struct SyncPlan {
    pub download: Vec<ManifestFile>,
    pub unchanged: Vec<String>,
    pub retire: Vec<String>,
    pub disable: Vec<String>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncOutcome {
    pub downloaded: usize,
    pub unchanged: usize,
    pub removed: usize,
    pub disabled: Vec<String>,
}

pub(crate) fn sha512_file(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut hasher = Sha512::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

pub(crate) fn file_stamp(path: &Path) -> Option<(u64, u64)> {
    let metadata = fs::metadata(path).ok()?;
    let modified = metadata
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_secs();
    Some((metadata.len(), modified))
}

pub(crate) fn matches_expected(
    path: &Path,
    expected: &str,
    previous: Option<&ManagedFile>,
) -> bool {
    let Some((size, modified)) = file_stamp(path) else {
        return false;
    };
    // Si el archivo no cambió desde la última sincronización, no hace falta
    // volver a calcular su hash en cada inicio.
    if let Some(previous) = previous {
        if previous.sha512 == expected && previous.size == size && previous.modified == modified {
            return true;
        }
    }
    sha512_file(path).is_ok_and(|actual| actual == expected)
}

/// Elige la RAM de la instancia: la recomendada por el owner para una
/// instancia nueva, o sube al mínimo si el jugador tenía menos. Nunca pasa de
/// la mitad de la memoria del equipo, igual que los presets de Java.
pub fn choose_memory(
    current: Option<u32>,
    hint: &MemoryHint,
    system_mb: u64,
) -> (u32, Option<String>) {
    let cap = ((system_mb / 2).min(u64::from(u32::MAX)) as u32).max(2048);
    let target = match current {
        None => hint.recommended_mb.min(cap),
        Some(value) if value < hint.minimum_mb => hint.minimum_mb.min(cap),
        Some(value) => value,
    };
    let warning = (cap < hint.minimum_mb).then(|| {
        format!(
            "Este servidor pide al menos {:.1} GB de RAM para Minecraft y tu equipo solo permite {:.1} GB; puede cerrarse o ir lento",
            f64::from(hint.minimum_mb) / 1024.0,
            f64::from(cap) / 1024.0
        )
    });
    (target, warning)
}

pub fn plan_sync(
    root: &Path,
    manifest: &ServerManifest,
    previous: &ManagedState,
    extra_mods: &[&str],
) -> Result<SyncPlan, String> {
    let mut plan = SyncPlan::default();
    let mut wanted = HashSet::new();
    for file in &manifest.files {
        let relative = managed_path(&file.path)?;
        wanted.insert(file.path.clone());
        let destination = root.join(&relative);
        let keep = match file.mode {
            FileMode::Once => destination.exists(),
            FileMode::Always => {
                matches_expected(&destination, &file.sha512, previous.files.get(&file.path))
            }
        };
        if keep {
            plan.unchanged.push(file.path.clone());
        } else {
            plan.download.push(file.clone());
        }
    }
    for (path, record) in &previous.files {
        if wanted.contains(path) || record.mode == FileMode::Once {
            continue;
        }
        if managed_path(path).is_ok_and(|relative| root.join(relative).is_file()) {
            plan.retire.push(path.clone());
        }
    }
    if manifest.exclusive_mods {
        let mods = root.join("mods");
        if let Ok(entries) = fs::read_dir(&mods) {
            for entry in entries.filter_map(Result::ok) {
                let name = entry.file_name().to_string_lossy().into_owned();
                let path = format!("mods/{name}");
                let is_jar = name.to_ascii_lowercase().ends_with(".jar");
                if entry.path().is_file()
                    && is_jar
                    && !wanted.contains(&path)
                    && !previous.files.contains_key(&path)
                    && !extra_mods.contains(&name.as_str())
                {
                    plan.disable.push(name);
                }
            }
        }
        plan.disable.sort();
    }
    Ok(plan)
}

pub(crate) fn move_aside(from: &Path, directory: &Path) -> Result<(), String> {
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    let name = from
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let mut target = directory.join(&name);
    let mut counter = 1;
    while target.exists() {
        target = directory.join(format!("{counter}-{name}"));
        counter += 1;
    }
    fs::rename(from, target).map_err(|error| error.to_string())
}

pub fn read_state(root: &Path) -> ManagedState {
    fs::read(root.join(STATE_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// Resultado de comparar una instancia de servidor con lo que Valiand instaló
/// en su última sincronización.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct ServerFilesCheck {
    pub verified: usize,
    pub missing: Vec<String>,
    pub modified: Vec<String>,
    pub unmanaged_mods: Vec<String>,
}

/// Revisa los archivos de una instancia de servidor contra su estado
/// registrado. Devuelve None si nunca se sincronizó. Los archivos "Siempre
/// igual" deben existir y conservar su hash; los "Solo la primera vez" solo
/// deben existir, porque el jugador puede cambiarlos.
pub fn verify_server_files(root: &Path) -> Result<Option<ServerFilesCheck>, String> {
    if !root.join(STATE_FILE).exists() {
        return Ok(None);
    }
    let state = read_state(root);
    if state.files.is_empty() && state.server_id.is_empty() {
        return Err(
            "El registro de la última sincronización está dañado; pulsa Jugar para rehacerlo"
                .into(),
        );
    }
    let mut check = ServerFilesCheck::default();
    for (path, record) in &state.files {
        let target = root.join(managed_path(path)?);
        if !target.is_file() {
            check.missing.push(path.clone());
            continue;
        }
        // Sin atajo por fecha: Verificar siempre calcula el hash real.
        if record.mode == FileMode::Always && !matches_expected(&target, &record.sha512, None) {
            check.modified.push(path.clone());
            continue;
        }
        check.verified += 1;
    }
    let mods = root.join("mods");
    if let Ok(entries) = fs::read_dir(&mods) {
        for entry in entries.filter_map(Result::ok) {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(".jar") && !state.files.contains_key(&format!("mods/{name}")) {
                check.unmanaged_mods.push(name);
            }
        }
    }
    check.unmanaged_mods.sort();
    Ok(Some(check))
}

pub(crate) fn write_state(root: &Path, state: &ManagedState) -> Result<(), String> {
    let path = root.join(STATE_FILE);
    let temporary = path.with_extension("json.tmp");
    fs::write(
        &temporary,
        serde_json::to_vec_pretty(state).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    #[cfg(target_os = "windows")]
    if path.exists() {
        fs::remove_file(&path).map_err(|error| error.to_string())?;
    }
    fs::rename(temporary, path).map_err(|error| error.to_string())
}

pub(crate) async fn download_one(
    client: &reqwest::Client,
    root: &Path,
    file: &ManifestFile,
    cancel: &AtomicBool,
    done: &AtomicUsize,
    total: usize,
    progress: &(dyn Fn(usize, usize, &str) + Send + Sync),
) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) {
        return Err("Sincronización cancelada; se reanudará en el próximo intento".into());
    }
    let destination = root.join(managed_path(&file.path)?);
    let expected = ExpectedHash::sha512(&file.sha512)?;
    // Una descarga parcial de una versión anterior falla el hash y se
    // descarta; el segundo intento empieza desde cero.
    if version_manager::verified_download(client, &file.url, &expected, &destination)
        .await
        .is_err()
    {
        version_manager::verified_download(client, &file.url, &expected, &destination).await?;
    }
    let finished = done.fetch_add(1, Ordering::SeqCst) + 1;
    progress(finished, total, &file.path);
    Ok(())
}

/// Aplica un plan ya calculado. Descarga primero (con reanudación y hash
/// obligatorio) y solo cuando todo llegó bien retira lo que el owner quitó, así
/// un corte de red nunca deja la instancia a medias sin poder volver a entrar.
pub async fn apply_plan(
    client: &reqwest::Client,
    root: &Path,
    manifest: &ServerManifest,
    manifest_sha512: &str,
    plan: SyncPlan,
    cancel: &AtomicBool,
    progress: &(dyn Fn(usize, usize, &str) + Send + Sync),
) -> Result<SyncOutcome, String> {
    let total = plan.download.len();
    progress(0, total, "");
    let done = AtomicUsize::new(0);
    // Varias descargas a la vez: la primera instalación de un modpack grande
    // tarda mucho menos que bajando los archivos de uno en uno.
    let downloads: Vec<_> = plan
        .download
        .iter()
        .map(|file| download_one(client, root, file, cancel, &done, total, progress))
        .collect();
    let results: Vec<Result<(), String>> = futures_util::stream::iter(downloads)
        .buffer_unordered(PARALLEL_DOWNLOADS)
        .collect()
        .await;
    if let Some(error) = results.into_iter().find_map(Result::err) {
        return Err(error);
    }
    let previous = read_state(root);
    let mut removed = 0;
    for path in &plan.retire {
        let target = root.join(managed_path(path)?);
        let recorded = previous
            .files
            .get(path)
            .map(|record| record.sha512.as_str());
        if recorded.is_some_and(|hash| sha512_file(&target).is_ok_and(|actual| actual == hash)) {
            fs::remove_file(&target).map_err(|error| error.to_string())?;
        } else {
            // El jugador lo cambió: se aparta en vez de borrarlo.
            move_aside(&target, &root.join("valiand-retirados"))?;
        }
        removed += 1;
    }
    for name in &plan.disable {
        move_aside(&root.join("mods").join(name), &root.join(DISABLED_MODS_DIR))?;
    }
    let mut state = ManagedState {
        server_id: manifest.id.clone(),
        manifest_sha512: manifest_sha512.into(),
        files: BTreeMap::new(),
    };
    for file in &manifest.files {
        let destination = root.join(managed_path(&file.path)?);
        let (size, modified) = file_stamp(&destination).unwrap_or((0, 0));
        // Un archivo "once" que el jugador ya tenía se registra con su hash
        // real, pero nunca se retira ni se sobrescribe.
        state.files.insert(
            file.path.clone(),
            ManagedFile {
                sha512: file.sha512.clone(),
                mode: file.mode.clone(),
                size,
                modified,
            },
        );
    }
    write_state(root, &state)?;
    Ok(SyncOutcome {
        downloaded: total,
        unchanged: plan.unchanged.len(),
        removed,
        disabled: plan.disable,
    })
}
