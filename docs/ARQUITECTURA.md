# Arquitectura del launcher

Cada área vive en su propio archivo. Si algo nuevo no encaja en uno existente,
va en un archivo nuevo, no al final del más grande.

## Núcleo en Rust (`launcher/src-tauri/src`)

| Módulo | Qué hace |
| --- | --- |
| `lib.rs` | Constantes compartidas y registro de comandos. Nada más. |
| `auth.rs` | Inicio de sesión con Microsoft y sesión de Minecraft. |
| `accounts.rs` | Cuentas guardadas, llavero del sistema y modo sin conexión. |
| `skins.rs` | Subir y descargar skins. |
| `versions.rs` | Catálogo de versiones, selección e instalación de Fabric. |
| `instances.rs` | Instancias básicas (`instances.json`). |
| `professional/` | Instancias administradas: `library` (contenido e integridad), `backups`, `hardware` (Java y equipo), `performance`, `crash`, `modrinth`. |
| `launch.rs` | Arranque, cancelación y control del proceso del juego. |
| `network/`, `network_sync.rs` | Red de servidores: `index` (formato firmado), `validate`, `fetch`, `sync` (archivos) y `overview`; y la sincronización de cada servidor. |
| `servers.rs`, `servers_dat.rs` | Estado de un servidor (ping, SRV) y la lista de servidores de Minecraft (`servers.dat`). |
| `owner.rs` | Panel del propietario de la red (GitHub). La interfaz está en `launcher/src/owner/`. |
| `diagnostics.rs`, `logs.rs` | Estado, diagnóstico y registros. |
| `discord.rs` | Rich Presence (siempre activo) y sus botones. |
| `updater.rs`, `migration.rs`, `paths.rs` | Actualizaciones, traslado desde Aureus y rutas. |

Un comando nuevo se escribe en su módulo y se registra en `lib.rs`.

## Interfaz (`launcher/src`)

- `main.ts` solo conecta las secciones: llama a la función `setupX()` de cada una.
- `state.ts` guarda el estado compartido. Ningún módulo deja variables sueltas para otros.
- `types.ts` tiene los tipos que devuelven los comandos de Rust.
- Hay un archivo por sección: `accounts`, `instances`, `library-tools`, `launch`,
  `network-ui` (servidor principal y vista de Noticias), `performance`, `settings`, `updater`, `home-media`,
  `skin-ui`, `notice`, `views` y `owner`.

### Acciones y vistas

- Cada botón hace una sola cosa. El resultado o el error aparece en su propia
  tarjeta (`toolAction` + `.tile-status`).
- Si la acción muestra algo que hay que leer (verificar, copias, último cierre,
  diagnóstico, registros, contenido), abre **su propia vista** con `openSubview()`.
  Esa vista tiene «← Sección» y también se cierra con Esc. Nada se despliega
  debajo de otra pantalla.
- Para agregar una vista: crea la `<section class="view subview">` en
  `index.html`, añade su nombre a `SubviewName` (`types.ts`) y su sección en
  `subviewParent` (`views.ts`).

## Estilos (`launcher/src/styles`)

`styles.css` importa las capas en orden. El orden importa: cada archivo puede
ajustar al anterior. Lo nuevo de una sección va en su archivo, o en uno nuevo
al final de la lista (como `subviews.css`).
