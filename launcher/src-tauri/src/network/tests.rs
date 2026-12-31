//! Pruebas de la red de servidores.

use super::*;
use base64::engine::general_purpose::STANDARD;
use sha2::{Digest, Sha512};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

#[test]
fn discord_invites_only_accept_discord_links() {
    assert!(valid_discord_invite("https://discord.gg/uvfgdDteEP"));
    assert!(valid_discord_invite(
        "https://discord.com/invite/uvfgdDteEP/"
    ));
    assert!(!valid_discord_invite("http://discord.gg/abc"));
    assert!(!valid_discord_invite("https://discord.gg.evil.example/abc"));
    assert!(!valid_discord_invite("https://discord.com/channels/1"));
    assert!(!valid_discord_invite("https://discord.gg/"));
}

#[test]
fn map_urls_must_be_plain_web_pages() {
    assert!(valid_map_url("http://Vanilland2.aternos.me:8080").is_some());
    assert!(valid_map_url("https://mapa.miservidor.net/").is_some());
    for bad in [
        "",
        "javascript:alert(1)",
        "file:///C:/x",
        "ftp://a.b",
        "http://user:pass@a.b",
        "https://",
    ] {
        assert!(valid_map_url(bad).is_none(), "{bad} debía rechazarse");
    }
}

#[test]
fn branding_media_is_detected_by_its_bytes() {
    assert_eq!(image_mime(b"GIF89a....."), Some("image/gif"));
    assert_eq!(
        image_mime(b"\x00\x00\x00\x18ftypisom...."),
        Some("video/mp4")
    );
    assert_eq!(
        image_mime(&[0x1A, 0x45, 0xDF, 0xA3, 0x01]),
        Some("video/webm")
    );
    assert_eq!(image_mime(b"<svg>"), None);
    assert!(allowed_mime(BrandingKind::Background, "video/mp4"));
    assert!(allowed_mime(BrandingKind::Background, "image/gif"));
    assert!(!allowed_mime(BrandingKind::Logo, "image/gif"));
    assert!(!allowed_mime(BrandingKind::Logo, "video/webm"));
    assert!(allowed_mime(BrandingKind::Logo, "image/webp"));
}

// Muestra generada por scripts/network.test.mjs con su clave de PRUEBA.
const TEST_PUBLIC_KEY: &str = "bhz--evVlmDIqGtjCrJJgOTFtLwr98yacejT_ulidok";
const FIXTURE_INDEX: &[u8] = include_bytes!("../../tests-data/network/network.json");
const FIXTURE_SIGNATURE: &str = include_str!("../../tests-data/network/network.json.sig");
const FIXTURE_MANIFEST: &[u8] =
    include_bytes!("../../tests-data/network/assets/server-lobby-ca15ddb0cb56.json");

fn test_config() -> NetworkConfig {
    NetworkConfig {
        index_url:
            "https://github.com/jjfrancoms/aureus-client/releases/download/network/network.json"
                .into(),
        public_key: TEST_PUBLIC_KEY.into(),
        allowed_hosts: vec!["github.com".into(), "cdn.modrinth.com".into()],
        repository: None,
    }
}

fn temp_root(name: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!(
        "valiand-network-test-{name}-{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join("mods")).unwrap();
    root
}

#[test]
fn embedded_config_is_valid_and_points_to_https() {
    let config = NetworkConfig::embedded().unwrap();
    assert!(config.url_allowed(&config.index_url));
    config.verifying_key().unwrap();
}

#[test]
fn accepts_the_index_signed_by_the_node_generator() {
    let config = test_config();
    let key = config.verifying_key().unwrap().unwrap();
    let index = verify_index(&config, &key, FIXTURE_INDEX, FIXTURE_SIGNATURE).unwrap();
    assert_eq!(index.name, "Red de prueba");
    assert_eq!(index.servers[0].address, "lobby.example.net:25570");
    let manifest = parse_manifest(&config, &index.servers[0], FIXTURE_MANIFEST).unwrap();
    assert_eq!(manifest.files.len(), 4);
    assert_eq!(
        manifest.memory,
        Some(MemoryHint {
            recommended_mb: 6144,
            minimum_mb: 4096
        })
    );
    assert!(manifest
        .files
        .iter()
        .any(|file| file.path == "config/opciones.properties" && file.mode == FileMode::Once));
}

#[test]
fn rejects_changed_index_wrong_key_and_tampered_manifest() {
    let config = test_config();
    let key = config.verifying_key().unwrap().unwrap();
    let tampered = String::from_utf8_lossy(FIXTURE_INDEX).replace("25570", "25571");
    assert!(verify_index(&config, &key, tampered.as_bytes(), FIXTURE_SIGNATURE).is_err());
    let other = VerifyingKey::from_bytes(&[
        0xd7, 0x5a, 0x98, 0x01, 0x82, 0xb1, 0x0a, 0xb7, 0xd5, 0x4b, 0xfe, 0xd3, 0xc9, 0x64, 0x07,
        0x3a, 0x0e, 0xe1, 0x72, 0xf3, 0xda, 0xa6, 0x23, 0x25, 0xaf, 0x02, 0x1a, 0x68, 0xf7, 0x07,
        0x51, 0x1a,
    ])
    .unwrap();
    assert!(verify_index(&config, &other, FIXTURE_INDEX, FIXTURE_SIGNATURE).is_err());
    let index = verify_index(&config, &key, FIXTURE_INDEX, FIXTURE_SIGNATURE).unwrap();
    let changed = String::from_utf8_lossy(FIXTURE_MANIFEST).replace("propio.jar", "otros.jar");
    assert!(parse_manifest(&config, &index.servers[0], changed.as_bytes()).is_err());
}

#[test]
fn rejects_origins_outside_the_allow_list() {
    let config = test_config();
    assert!(config.url_allowed("https://cdn.modrinth.com/data/x.jar"));
    for url in [
        "http://cdn.modrinth.com/data/x.jar",
        "https://evil.example/x.jar",
        "https://cdn.modrinth.com.evil.example/x.jar",
        "https://user@cdn.modrinth.com/x.jar",
        "https://cdn.modrinth.com:8443/x.jar",
    ] {
        assert!(!config.url_allowed(url), "{url}");
    }
}

#[test]
fn memory_follows_the_owner_without_taking_more_than_half_the_ram() {
    let hint = MemoryHint {
        recommended_mb: 6144,
        minimum_mb: 4096,
    };
    assert_eq!(choose_memory(None, &hint, 32768), (6144, None));
    assert_eq!(choose_memory(None, &hint, 8192).0, 4096);
    assert_eq!(choose_memory(Some(3072), &hint, 32768).0, 4096);
    assert_eq!(choose_memory(Some(8192), &hint, 32768).0, 8192);
    let (memory, warning) = choose_memory(None, &hint, 4096);
    assert_eq!(memory, 2048);
    assert!(warning.is_some());
}

#[test]
fn older_index_is_refused() {
    assert!(accept_sequence(None, 5).is_ok());
    assert!(accept_sequence(Some(5), 5).is_ok());
    assert!(accept_sequence(Some(5), 6).is_ok());
    assert!(accept_sequence(Some(6), 5).is_err());
}

#[test]
fn manifest_paths_stay_inside_managed_folders() {
    for bad in [
        "../mods/a.jar",
        "mods/../../a.jar",
        "saves/mundo/level.dat",
        "options.txt",
        "mods",
        "mods/.oculto.jar",
        "mods\\a.jar",
        "/mods/a.jar",
        "C:/mods/a.jar",
        "mods/a.jar.download",
    ] {
        assert!(managed_path(bad).is_err(), "{bad}");
    }
    assert!(managed_path("config/sodium/opciones.json").is_ok());
}

fn manifest_with(files: Vec<ManifestFile>) -> ServerManifest {
    ServerManifest {
        schema: 1,
        id: "lobby".into(),
        minecraft: "1.21.11".into(),
        loader: Loader {
            kind: "fabric".into(),
            version: "0.19.3".into(),
        },
        include_aureus_mod: true,
        exclusive_mods: true,
        memory: None,
        files,
    }
}

fn file(path: &str, bytes: &[u8], mode: FileMode) -> ManifestFile {
    ManifestFile {
        path: path.into(),
        url: format!("https://cdn.modrinth.com/{path}"),
        size: bytes.len() as u64,
        sha512: format!("{:x}", Sha512::digest(bytes)),
        mode,
        source: String::new(),
    }
}

#[test]
fn plan_downloads_changes_retires_removed_and_sets_aside_foreign_mods() {
    let root = temp_root("plan");
    fs::write(root.join("mods/igual.jar"), b"igual").unwrap();
    fs::write(root.join("mods/viejo.jar"), b"viejo").unwrap();
    fs::write(root.join("mods/retirado.jar"), b"retirado").unwrap();
    fs::write(root.join("mods/del-jugador.jar"), b"jugador").unwrap();
    fs::write(
        root.join("mods/valiand-client-minecraft-1.21.11.jar"),
        b"valiand",
    )
    .unwrap();
    fs::write(root.join("mods/apagado.jar.disabled"), b"x").unwrap();
    fs::create_dir_all(root.join("config")).unwrap();
    fs::write(root.join("config/teclas.txt"), b"mis teclas").unwrap();
    let mut previous = ManagedState::default();
    for (path, bytes) in [
        ("mods/retirado.jar", b"retirado".as_slice()),
        ("mods/viejo.jar", b"viejo"),
    ] {
        previous.files.insert(
            path.into(),
            ManagedFile {
                sha512: format!("{:x}", Sha512::digest(bytes)),
                mode: FileMode::Always,
                size: 0,
                modified: 0,
            },
        );
    }
    let manifest = manifest_with(vec![
        file("mods/igual.jar", b"igual", FileMode::Always),
        file("mods/viejo.jar", b"nuevo", FileMode::Always),
        file("mods/nuevo.jar", b"nuevo", FileMode::Always),
        file("config/teclas.txt", b"teclas del owner", FileMode::Once),
        file("config/server.toml", b"x", FileMode::Always),
    ]);
    let plan = plan_sync(
        &root,
        &manifest,
        &previous,
        &["valiand-client-minecraft-1.21.11.jar"],
    )
    .unwrap();
    let downloads: Vec<_> = plan
        .download
        .iter()
        .map(|item| item.path.as_str())
        .collect();
    assert_eq!(
        downloads,
        ["mods/viejo.jar", "mods/nuevo.jar", "config/server.toml"]
    );
    assert_eq!(plan.unchanged, ["mods/igual.jar", "config/teclas.txt"]);
    assert_eq!(plan.retire, ["mods/retirado.jar"]);
    assert_eq!(plan.disable, ["del-jugador.jar"]);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn non_exclusive_servers_leave_player_mods_alone() {
    let root = temp_root("shared");
    fs::write(root.join("mods/del-jugador.jar"), b"jugador").unwrap();
    let mut manifest = manifest_with(Vec::new());
    manifest.exclusive_mods = false;
    let plan = plan_sync(&root, &manifest, &ManagedState::default(), &[]).unwrap();
    assert!(plan.disable.is_empty());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn applying_a_plan_without_downloads_retires_and_moves_aside() {
    let root = temp_root("apply");
    fs::write(root.join("mods/retirado.jar"), b"retirado").unwrap();
    fs::write(root.join("mods/editado.jar"), b"cambiado por el jugador").unwrap();
    fs::write(root.join("mods/del-jugador.jar"), b"jugador").unwrap();
    let mut previous = ManagedState::default();
    for (path, bytes) in [
        ("mods/retirado.jar", b"retirado".as_slice()),
        ("mods/editado.jar", b"original"),
    ] {
        previous.files.insert(
            path.into(),
            ManagedFile {
                sha512: format!("{:x}", Sha512::digest(bytes)),
                mode: FileMode::Always,
                size: 0,
                modified: 0,
            },
        );
    }
    write_state(&root, &previous).unwrap();
    let manifest = manifest_with(Vec::new());
    let plan = plan_sync(&root, &manifest, &previous, &[]).unwrap();
    let client = reqwest::Client::new();
    let cancel = AtomicBool::new(false);
    let outcome = tauri::async_runtime::block_on(apply_plan(
        &client,
        &root,
        &manifest,
        "x",
        plan,
        &cancel,
        &|_, _, _| {},
    ))
    .unwrap();
    assert_eq!(outcome.removed, 2);
    assert_eq!(outcome.disabled, ["del-jugador.jar"]);
    assert!(!root.join("mods/retirado.jar").exists());
    assert!(root.join("valiand-retirados/editado.jar").exists());
    assert!(root
        .join(DISABLED_MODS_DIR)
        .join("del-jugador.jar")
        .exists());
    assert!(read_state(&root).files.is_empty());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn verifies_server_files_against_the_last_sync() {
    let root = temp_root("verify");
    assert_eq!(verify_server_files(&root).unwrap(), None);
    fs::create_dir_all(root.join("config")).unwrap();
    fs::write(root.join("mods/bien.jar"), b"bien").unwrap();
    fs::write(root.join("mods/cambiado.jar"), b"otro contenido").unwrap();
    fs::write(root.join("config/inicial.txt"), b"editado por el jugador").unwrap();
    fs::write(root.join("mods/del-jugador.jar"), b"propio").unwrap();
    let mut state = ManagedState {
        server_id: "lobby".into(),
        ..ManagedState::default()
    };
    for (path, bytes, mode) in [
        ("mods/bien.jar", b"bien".as_slice(), FileMode::Always),
        ("mods/cambiado.jar", b"original", FileMode::Always),
        ("mods/falta.jar", b"falta", FileMode::Always),
        ("config/inicial.txt", b"valor inicial", FileMode::Once),
    ] {
        state.files.insert(
            path.into(),
            ManagedFile {
                sha512: format!("{:x}", Sha512::digest(bytes)),
                mode,
                size: 0,
                modified: 0,
            },
        );
    }
    write_state(&root, &state).unwrap();
    let check = verify_server_files(&root).unwrap().unwrap();
    assert_eq!(check.verified, 2);
    assert_eq!(check.missing, ["mods/falta.jar"]);
    assert_eq!(check.modified, ["mods/cambiado.jar"]);
    assert_eq!(check.unmanaged_mods, ["del-jugador.jar"]);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn title_style_is_optional_and_tolerates_unknown_values() {
    let style: TitleStyle =
        serde_json::from_str(r##"{"texture":"futura","top":"#ffffff","otro":1}"##).unwrap();
    assert!(style.enabled);
    assert_eq!(style.texture, "futura");
    assert!(style.outline.is_none());
}

#[test]
fn title_maker_only_accepts_png_images() {
    let encode = |bytes: &[u8]| STANDARD.encode(bytes);
    assert!(check_title_image(&encode(b"\x89PNG\r\n\x1a\nresto")).is_ok());
    assert!(check_title_image(&encode(b"<svg onload=alert(1)>")).is_err());
    assert!(check_title_image("no es base64").is_err());
    let mut big = b"\x89PNG\r\n\x1a\n".to_vec();
    big.resize(MAX_IMAGE_BYTES as usize + 16, 0);
    assert!(check_title_image(&encode(&big)).is_err());
}
