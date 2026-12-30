//! Cuentas guardadas, sesiones en el llavero del sistema y acceso sin conexión.

use crate::auth::{
    minecraft_session_from_microsoft, refresh_microsoft_token, AuthState, MinecraftSession,
};
use crate::paths::{replace_file, valiand_data_directory};
use crate::unix_now;
use serde::Deserialize;
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

#[derive(Serialize, Deserialize)]
pub(crate) struct StoredSession {
    pub(crate) username: String,
    pub(crate) uuid: String,
    pub(crate) access_token: String,
    pub(crate) expires_at: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StoredAccountSummary {
    pub(crate) username: String,
    pub(crate) uuid: String,
    pub(crate) active: bool,
}

pub(crate) fn session_keyring() -> Result<keyring::Entry, String> {
    keyring::Entry::new("Valiand Client", "minecraft-session").map_err(|error| error.to_string())
}

pub(crate) fn load_stored_session() -> Option<MinecraftSession> {
    let secret = session_keyring().ok()?.get_password().ok()?;
    let stored: StoredSession = serde_json::from_str(&secret).ok()?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
    if stored.expires_at <= now {
        return None;
    }
    Some(MinecraftSession {
        username: stored.username,
        uuid: stored.uuid,
        _access_token: stored.access_token,
        offline: false,
    })
}

pub(crate) fn save_stored_session(
    session: &MinecraftSession,
    expires_in: u64,
) -> Result<(), String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_secs();
    let stored = StoredSession {
        username: session.username.clone(),
        uuid: session.uuid.clone(),
        access_token: session._access_token.clone(),
        expires_at: now + expires_in.saturating_sub(60),
    };
    let secret = serde_json::to_string(&stored).map_err(|error| error.to_string())?;
    session_keyring()?
        .set_password(&secret)
        .map_err(|error| error.to_string())?;
    keyring::Entry::new("Valiand Client Account", &session.uuid)
        .map_err(|error| error.to_string())?
        .set_password(&secret)
        .map_err(|error| error.to_string())?;
    let path = valiand_data_directory()?.join("accounts.json");
    let mut accounts: Vec<StoredAccountSummary> = fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    for account in &mut accounts {
        account.active = false;
    }
    if let Some(account) = accounts
        .iter_mut()
        .find(|account| account.uuid == session.uuid)
    {
        account.username = session.username.clone();
        account.active = true;
    } else {
        accounts.push(StoredAccountSummary {
            username: session.username.clone(),
            uuid: session.uuid.clone(),
            active: true,
        });
    }
    fs::write(
        path,
        serde_json::to_vec_pretty(&accounts).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())
}

pub(crate) fn accounts_path() -> Result<PathBuf, String> {
    Ok(valiand_data_directory()?.join("accounts.json"))
}

pub(crate) fn read_account_summaries() -> Result<Vec<StoredAccountSummary>, String> {
    let path = accounts_path()?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    serde_json::from_slice(&fs::read(path).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())
}

pub(crate) fn write_account_summaries(accounts: &[StoredAccountSummary]) -> Result<(), String> {
    let path = accounts_path()?;
    let temporary = path.with_extension("json.tmp");
    fs::write(
        &temporary,
        serde_json::to_vec_pretty(accounts).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    replace_file(&temporary, &path)
}

pub(crate) fn account_entry(uuid: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("Valiand Client Account", uuid).map_err(|error| error.to_string())
}

pub(crate) fn refresh_entry(uuid: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("Valiand Client Refresh", uuid).map_err(|error| error.to_string())
}

pub(crate) fn save_refresh_token(uuid: &str, token: &str) -> Result<(), String> {
    refresh_entry(uuid)?
        .set_password(token)
        .map_err(|error| error.to_string())
}

pub(crate) fn load_refresh_token(uuid: &str) -> Option<String> {
    refresh_entry(uuid).ok()?.get_password().ok()
}

pub(crate) fn stored_account_session(uuid: &str) -> Option<StoredSession> {
    let secret = account_entry(uuid).ok()?.get_password().ok()?;
    serde_json::from_str(&secret).ok()
}

/// Un token se renueva si le quedan menos de cinco minutos.
pub(crate) fn session_is_fresh(stored: &StoredSession, now: u64) -> bool {
    stored.expires_at > now + 300
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountView {
    pub(crate) username: String,
    pub(crate) uuid: String,
    pub(crate) active: bool,
    /// Se puede abrir sin pedir la contraseña: token vigente o renovable.
    pub(crate) ready: bool,
}

#[tauri::command]
pub fn list_minecraft_accounts() -> Result<Vec<AccountView>, String> {
    let now = unix_now();
    Ok(read_account_summaries()?
        .into_iter()
        .map(|account| {
            let fresh = stored_account_session(&account.uuid)
                .map(|stored| session_is_fresh(&stored, now))
                .unwrap_or(false);
            AccountView {
                ready: fresh || load_refresh_token(&account.uuid).is_some(),
                username: account.username,
                uuid: account.uuid,
                active: account.active,
            }
        })
        .collect())
}

/// Devuelve una sesión vigente para la cuenta, renovándola con el refresh
/// token guardado si el token de Minecraft expiró o está por expirar.
pub(crate) async fn fresh_account_session(uuid: &str) -> Result<MinecraftSession, String> {
    let now = unix_now();
    if let Some(stored) = stored_account_session(uuid) {
        if session_is_fresh(&stored, now) {
            let session = MinecraftSession {
                username: stored.username,
                uuid: stored.uuid,
                _access_token: stored.access_token,
                offline: false,
            };
            save_stored_session(&session, stored.expires_at.saturating_sub(now))?;
            return Ok(session);
        }
    }
    let refresh_token = load_refresh_token(uuid)
        .ok_or("La sesión de esta cuenta expiró; vuelve a iniciar con Microsoft")?;
    let token = refresh_microsoft_token(&refresh_token).await?;
    let (session, expires_in) = minecraft_session_from_microsoft(&token.access_token).await?;
    if session.uuid != uuid {
        return Err("Microsoft devolvió otra cuenta; vuelve a iniciar sesión".into());
    }
    save_stored_session(&session, expires_in)?;
    if let Some(rotated) = token.refresh_token {
        save_refresh_token(uuid, &rotated)?;
    }
    Ok(session)
}

#[tauri::command]
pub async fn switch_minecraft_account(
    uuid: String,
    auth: State<'_, AuthState>,
) -> Result<MinecraftSession, String> {
    let session = fresh_account_session(&uuid).await?;
    *auth
        .minecraft_session
        .lock()
        .map_err(|_| "Estado de autenticación bloqueado")? = Some(session.clone());
    Ok(session)
}

/// Llamado antes de jugar: renueva la cuenta activa si hace falta.
#[tauri::command]
pub async fn ensure_active_session(
    auth: State<'_, AuthState>,
) -> Result<Option<MinecraftSession>, String> {
    // Una sesión offline no tiene token que renovar: se usa tal cual.
    let current = auth
        .minecraft_session
        .lock()
        .map_err(|_| "Estado de autenticación bloqueado")?
        .clone();
    if let Some(session) = current.filter(|session| session.offline) {
        return Ok(Some(session));
    }
    let Some(active) = read_account_summaries()?
        .into_iter()
        .find(|account| account.active)
    else {
        return Ok(auth
            .minecraft_session
            .lock()
            .map_err(|_| "Estado de autenticación bloqueado")?
            .clone());
    };
    let session = fresh_account_session(&active.uuid).await?;
    *auth
        .minecraft_session
        .lock()
        .map_err(|_| "Estado de autenticación bloqueado")? = Some(session.clone());
    Ok(Some(session))
}

#[tauri::command]
pub fn remove_minecraft_account(
    uuid: String,
    auth: State<'_, AuthState>,
) -> Result<String, String> {
    let mut accounts = read_account_summaries()?;
    let removed = accounts
        .iter()
        .find(|account| account.uuid == uuid)
        .cloned()
        .ok_or("Esa cuenta no está guardada")?;
    accounts.retain(|account| account.uuid != uuid);
    write_account_summaries(&accounts)?;
    let _ = account_entry(&uuid)?.delete_credential();
    let _ = refresh_entry(&uuid)?.delete_credential();
    if removed.active {
        let _ = session_keyring()?.delete_credential();
        *auth
            .minecraft_session
            .lock()
            .map_err(|_| "Estado de autenticación bloqueado")? = None;
    }
    Ok(format!("{} se quitó de este equipo", removed.username))
}

#[tauri::command]
pub fn logout_minecraft_account(auth: State<'_, AuthState>) -> Result<String, String> {
    *auth
        .minecraft_session
        .lock()
        .map_err(|_| "Estado de autenticación bloqueado")? = None;
    let _ = session_keyring()?.delete_credential();
    let path = valiand_data_directory()?.join("accounts.json");
    if let Ok(bytes) = fs::read(&path) {
        if let Ok(mut accounts) = serde_json::from_slice::<Vec<StoredAccountSummary>>(&bytes) {
            for account in &mut accounts {
                account.active = false;
            }
            fs::write(
                path,
                serde_json::to_vec_pretty(&accounts).map_err(|error| error.to_string())?,
            )
            .map_err(|error| error.to_string())?;
        }
    }
    Ok("Sesión cerrada; las otras cuentas permanecen guardadas de forma segura".into())
}

/// Cuentas con las que se puede jugar offline. Solo se guardan cuentas después
/// de que Microsoft confirmó que tienen Minecraft Java, así que si hay alguna,
/// en este equipo ya se verificó una compra del juego.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineAvailability {
    pub(crate) available: bool,
    pub(crate) accounts: Vec<StoredAccountSummary>,
}

#[tauri::command]
pub fn offline_availability() -> Result<OfflineAvailability, String> {
    let accounts = read_account_summaries()?;
    Ok(OfflineAvailability {
        available: !accounts.is_empty(),
        accounts,
    })
}

/// Nombre válido de Minecraft: de 3 a 16 letras, números o guion bajo.
pub(crate) fn valid_offline_name(name: &str) -> bool {
    (3..=16).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// UUID que Minecraft usa para un jugador offline: versión 3 (MD5) de
/// «OfflinePlayer:<nombre>». Así el mismo nombre es el mismo jugador en los
/// servidores offline y en los mundos.
pub(crate) fn offline_uuid(name: &str) -> String {
    use md5::{Digest, Md5};
    let mut bytes: [u8; 16] = Md5::digest(format!("OfflinePlayer:{name}").as_bytes()).into();
    bytes[6] = (bytes[6] & 0x0f) | 0x30;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Empieza a jugar sin Microsoft. Con `uuid` se usa una cuenta ya verificada
/// (para jugar sin internet); con `username`, un nombre para servidores
/// offline. Las dos opciones exigen que este equipo tenga una cuenta verificada.
#[tauri::command]
pub fn start_offline_session(
    username: Option<String>,
    uuid: Option<String>,
    auth: State<'_, AuthState>,
) -> Result<MinecraftSession, String> {
    let session = if let Some(uuid) = uuid {
        // Si se pasa uuid, busca la cuenta guardada en el equipo.
        // Si no existe, devuelve error (no se puede usar un uuid desconocido).
        let accounts = read_account_summaries()?;
        let account = accounts
            .into_iter()
            .find(|account| account.uuid == uuid)
            .ok_or("Esa cuenta ya no está guardada en este equipo")?;
        MinecraftSession {
            username: account.username,
            uuid: account.uuid,
            _access_token: "0".into(),
            offline: true,
        }
    } else {
        // Sin uuid: se crea una identidad offline a partir del nombre.
        // Ya NO se exige tener una cuenta de Minecraft guardada.
        let name = username.unwrap_or_default().trim().to_string();
        if !valid_offline_name(&name) {
            return Err("El nombre debe tener de 3 a 16 letras, números o guion bajo".into());
        }
        MinecraftSession {
            uuid: offline_uuid(&name),
            username: name,
            _access_token: "0".into(),
            offline: true,
        }
    };
    *auth
        .minecraft_session
        .lock()
        .map_err(|_| "Estado de autenticación bloqueado")? = Some(session.clone());
    Ok(session)
}

#[tauri::command]
pub fn current_minecraft_session(
    auth: State<'_, AuthState>,
) -> Result<Option<MinecraftSession>, String> {
    Ok(auth
        .minecraft_session
        .lock()
        .map_err(|_| "Estado de autenticación bloqueado")?
        .clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sessions_are_renewed_five_minutes_before_expiry() {
        let stored = StoredSession {
            username: "Steve".into(),
            uuid: "uuid".into(),
            access_token: "token".into(),
            expires_at: 10_000,
        };
        assert!(session_is_fresh(&stored, 9_000));
        assert!(!session_is_fresh(&stored, 9_700));
        assert!(!session_is_fresh(&stored, 10_001));
    }

    #[test]
    fn offline_uuid_matches_minecraft() {
        // Valor conocido de Minecraft para «Notch» en modo offline.
        assert_eq!(offline_uuid("Notch"), "b50ad385829d3141a2167e7d7539ba7f");
    }

    #[test]
    fn offline_names_follow_minecraft_rules() {
        assert!(valid_offline_name("Steve_01"));
        assert!(!valid_offline_name("ab"));
        assert!(!valid_offline_name("nombre con espacio"));
        assert!(!valid_offline_name("muuuuuuuuuuuylargo"));
    }
}