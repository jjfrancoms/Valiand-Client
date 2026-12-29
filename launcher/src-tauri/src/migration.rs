//! Paso de Aureus Launcher a Valiand Client.
//!
//! Antes el launcher se llamaba Aureus y guardaba todo en «Aureus Launcher».
//! La primera vez que abre Valiand se trae todo, sin borrar nada:
//!
//! 1. La carpeta de datos. Si «Valiand Client» aún no existe, se renombra la
//!    antigua. Si ya existe (por ejemplo, la creó una versión anterior antes
//!    de hacer el traslado), se mueve solo lo que falta: lo de Valiand gana.
//! 2. Las cuentas de `accounts.json`, juntando las dos listas.
//! 3. Los archivos internos de cada instancia (`aureus-instance.json` y
//!    compañía), que ahora se llaman `valiand-…`.
//! 4. Las rutas guardadas (como la de Java) que apuntaban a la carpeta antigua.
//! 5. Las sesiones guardadas en el llavero del sistema, que tenían el nombre
//!    antiguo, para no tener que iniciar sesión otra vez.
//!
//! Se hace una sola vez por ejecución y nunca impide abrir el launcher.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::Once,
};

pub const DATA_DIR: &str = "Valiand Client";
const LEGACY_DIR: &str = "Aureus Launcher";
/// Se deja en la carpeta antigua cuando ya se trajo lo que faltaba.
const MARKER: &str = "TRASLADADO-A-VALIAND.txt";
/// Hasta qué profundidad se mezclan carpetas que existen en las dos: datos ›
/// instances-data › una instancia. Más adentro se respeta la de Valiand.
const MERGE_DEPTH: usize = 2;

const INSTANCE_FILES: [(&str, &str); 3] = [
    ("aureus-instance.json", "valiand-instance.json"),
    ("aureus-servers.json", "valiand-servers.json"),
    ("aureus-network-state.json", "valiand-network-state.json"),
];
const PATH_FILES: [&str; 2] = ["managed-instances.json", "instances.json"];
const KEYRING_PAIRS: [(&str, &str); 3] = [
    ("Aureus Launcher Account", "Valiand Client Account"),
    ("Aureus Launcher Refresh", "Valiand Client Refresh"),
    ("Aureus Launcher Owner", "Valiand Client Owner"),
];

static ONCE: Once = Once::new();

/// Carpeta de datos de Valiand, con el traslado ya hecho.
pub fn data_dir() -> Result<PathBuf, String> {
    let base = dirs::config_dir().ok_or("No se pudo localizar la carpeta de configuración")?;
    ONCE.call_once(|| {
        let accounts = migrate_folder(&base);
        migrate_keyring(&accounts);
    });
    let path = base.join(DATA_DIR);
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    Ok(path)
}

/// Pasos 1 a 4. Devuelve los UUID de las cuentas, para el llavero.
pub fn migrate_folder(base: &Path) -> Vec<String> {
    let path = base.join(DATA_DIR);
    let legacy = base.join(LEGACY_DIR);
    if legacy.is_dir() && !legacy.join(MARKER).exists() {
        if !path.exists() {
            let _ = fs::rename(&legacy, &path);
        } else {
            merge_accounts(&legacy.join("accounts.json"), &path.join("accounts.json"));
            merge_dir(&legacy, &path, 0);
            let _ = fs::write(
                legacy.join(MARKER),
                "Lo que había aquí se trasladó a la carpeta «Valiand Client».\n\
                 Lo que sigue en esta carpeta ya existía allí y no se tocó.\n",
            );
        }
    }
    // Estos dos pasos no dependen de lo anterior y se repiten cada vez: son
    // baratos y así también corrigen datos que se trasladaron antes.
    for folder in ["instances-data", "backups"] {
        rename_instance_files(&path.join(folder));
    }
    fix_paths(&path, &legacy);
    account_uuids(&path.join("accounts.json"))
}

fn merge_dir(from: &Path, to: &Path, depth: usize) {
    let Ok(entries) = fs::read_dir(from) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        if name == MARKER {
            continue;
        }
        let source = entry.path();
        let target = to.join(&name);
        if !target.exists() {
            let _ = fs::rename(&source, &target);
        } else if depth < MERGE_DEPTH && source.is_dir() && target.is_dir() {
            merge_dir(&source, &target, depth + 1);
        }
    }
}

/// Une las dos listas de cuentas por UUID; la cuenta activa sigue siendo la
/// de Valiand.
fn merge_accounts(legacy: &Path, current: &Path) {
    let read = |path: &Path| -> Vec<serde_json::Value> {
        fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    };
    let mut merged = read(current);
    let old = read(legacy);
    if old.is_empty() {
        return;
    }
    for mut account in old {
        let uuid = account.get("uuid").cloned();
        if uuid.is_none() || merged.iter().any(|known| known.get("uuid") == uuid.as_ref()) {
            continue;
        }
        if !merged.is_empty() {
            account["active"] = serde_json::Value::Bool(false);
        }
        merged.push(account);
    }
    if let Ok(bytes) = serde_json::to_vec_pretty(&merged) {
        let _ = fs::write(current, bytes);
    }
}

fn account_uuids(path: &Path) -> Vec<String> {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Vec<serde_json::Value>>(&bytes).ok())
        .unwrap_or_default()
        .iter()
        .filter_map(|account| account.get("uuid")?.as_str().map(str::to_string))
        .collect()
}

fn rename_instance_files(instances: &Path) {
    let Ok(entries) = fs::read_dir(instances) else { return };
    for entry in entries.flatten() {
        let dir = entry.path();
        for (old, new) in INSTANCE_FILES {
            let (old, new) = (dir.join(old), dir.join(new));
            if old.is_file() && !new.exists() {
                let _ = fs::rename(old, new);
            }
        }
    }
}

/// Cambia las rutas que apuntaban a la carpeta antigua, tal como quedan
/// escritas en JSON (en Windows, con las barras invertidas escapadas): en las
/// listas de instancias y en el `valiand-*.json` de cada instancia y copia.
fn fix_paths(path: &Path, legacy: &Path) {
    let old = legacy.to_string_lossy().to_string();
    let new = path.to_string_lossy().to_string();
    let mut files: Vec<PathBuf> = PATH_FILES.iter().map(|name| path.join(name)).collect();
    for folder in ["instances-data", "backups"] {
        let Ok(entries) = fs::read_dir(path.join(folder)) else { continue };
        for entry in entries.flatten() {
            files.extend(INSTANCE_FILES.iter().map(|(_, name)| entry.path().join(name)));
        }
    }
    for file in files {
        let Ok(text) = fs::read_to_string(&file) else { continue };
        let fixed = text
            .replace(&old.replace('\\', "\\\\"), &new.replace('\\', "\\\\"))
            .replace(&old, &new);
        if fixed != text {
            let _ = fs::write(&file, fixed);
        }
    }
}

/// Paso 5. Copia cada secreto del nombre antiguo al nuevo si el nuevo no
/// existe todavía. El antiguo no se borra.
fn migrate_keyring(accounts: &[String]) {
    let copy = |old_service: &str, new_service: &str, user: &str| {
        let (Ok(old), Ok(new)) = (
            keyring::Entry::new(old_service, user),
            keyring::Entry::new(new_service, user),
        ) else {
            return;
        };
        if new.get_password().is_ok() {
            return;
        }
        if let Ok(secret) = old.get_password() {
            let _ = new.set_password(&secret);
        }
    };
    copy("Aureus Launcher", "Valiand Client", "minecraft-session");
    copy(KEYRING_PAIRS[2].0, KEYRING_PAIRS[2].1, "github-token");
    for uuid in accounts {
        for (old, new) in &KEYRING_PAIRS[..2] {
            copy(old, new, uuid);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("valiand-migration-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn renames_the_whole_folder_when_valiand_is_new() {
        let base = temp("rename");
        let legacy = base.join(LEGACY_DIR);
        fs::create_dir_all(legacy.join("instances-data/survival")).unwrap();
        fs::write(
            legacy.join("instances-data/survival/aureus-instance.json"),
            format!("{{\"gameDirectory\":\"{}/instances-data/survival\"}}", legacy.display()),
        )
        .unwrap();
        fs::write(
            legacy.join("managed-instances.json"),
            format!("{{\"javaPath\":\"{}/runtimes/java\"}}", legacy.display()),
        )
        .unwrap();
        migrate_folder(&base);
        let path = base.join(DATA_DIR);
        assert!(!legacy.exists());
        let instance = fs::read_to_string(path.join("instances-data/survival/valiand-instance.json")).unwrap();
        assert!(instance.contains("Valiand Client/instances-data/survival"));
        let managed = fs::read_to_string(path.join("managed-instances.json")).unwrap();
        assert!(managed.contains("Valiand Client/runtimes/java"));
        assert!(!managed.contains(LEGACY_DIR));
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn merges_into_an_existing_valiand_folder_without_overwriting() {
        let base = temp("merge");
        let legacy = base.join(LEGACY_DIR);
        let path = base.join(DATA_DIR);
        fs::create_dir_all(legacy.join("instances-data/old-world/saves")).unwrap();
        fs::create_dir_all(legacy.join("instances-data/shared/config")).unwrap();
        fs::create_dir_all(path.join("instances-data/shared")).unwrap();
        fs::write(legacy.join("backups.txt"), "old").unwrap();
        fs::write(legacy.join("instances-data/shared/servers.dat"), "old").unwrap();
        fs::write(path.join("instances-data/shared/servers.dat"), "new").unwrap();
        fs::write(
            legacy.join("accounts.json"),
            r#"[{"username":"A","uuid":"a","active":true},{"username":"B","uuid":"b","active":false}]"#,
        )
        .unwrap();
        fs::write(path.join("accounts.json"), r#"[{"username":"B","uuid":"b","active":true}]"#).unwrap();

        let uuids = migrate_folder(&base);

        assert!(path.join("backups.txt").is_file());
        assert!(path.join("instances-data/old-world/saves").is_dir());
        assert!(path.join("instances-data/shared/config").is_dir());
        assert_eq!(fs::read_to_string(path.join("instances-data/shared/servers.dat")).unwrap(), "new");
        let accounts: Vec<serde_json::Value> =
            serde_json::from_slice(&fs::read(path.join("accounts.json")).unwrap()).unwrap();
        assert_eq!(accounts.len(), 2);
        assert_eq!(accounts.iter().filter(|a| a["active"] == true).count(), 1);
        assert_eq!(accounts[0]["uuid"], "b");
        assert_eq!(uuids, vec!["b".to_string(), "a".to_string()]);
        assert!(legacy.join(MARKER).is_file());

        // Una segunda vez no vuelve a tocar nada.
        fs::write(legacy.join("late.txt"), "x").unwrap();
        migrate_folder(&base);
        assert!(!path.join("late.txt").exists());
        let _ = fs::remove_dir_all(base);
    }
}
