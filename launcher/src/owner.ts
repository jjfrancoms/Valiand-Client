// Panel de owner: edita la carpeta network/ del repositorio y la publica con
// un solo commit. La Action "Publish server network" firma y publica; aquí
// nunca se maneja la clave privada.
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createElement, Lock, Puzzle, type IconNode } from "lucide";
import { confirmAction } from "./dialogs";

type OwnerStatus = { connected: boolean; login: string | null; repository: string | null; error: string | null };
type OwnerFile = { path: string; size: number };
type OwnerRun = { status: string; conclusion: string | null; createdAt: string | null; url: string | null; headSha: string | null };
type OwnerServerData = { id: string; config: ServerConfig; files: OwnerFile[] };
type OwnerNetwork = { branch: string; baseSha: string; network: NetworkConfig; servers: OwnerServerData[]; brandingFiles: OwnerFile[]; lastRun: OwnerRun | null };
type News = { title: string; body: string; date: string };
type Branding = { accent?: string | null; logo?: string | null; background?: string | null };
type ModEntry = { project: string; version: string };
type PresenceButton = { label: string; url: string };
type DiscordConfig = { invite?: string; buttons?: PresenceButton[] };
type NetworkConfig = { name: string; branding?: Branding; news?: News[]; discord?: DiscordConfig; [key: string]: unknown };
type ServerConfig = {
  name: string; description?: string; address: string; minecraft: string;
  loader: { type: string; version: string };
  memory?: { recommendedMb: number; minimumMb: number };
  includeAureusMod?: boolean; exclusiveMods?: boolean;
  modrinth?: ModEntry[]; branding?: Branding; news?: News[]; mapUrl?: string;
  [key: string]: unknown;
};
type ModVersion = { id: string; versionNumber: string; versionType: string; datePublished: string };
type ModrinthHit = { project_id: string; slug: string; title: string; description: string; downloads: number; icon_url?: string | null };
type LoaderVersion = { version: string; stable: boolean };
type ModProject = { slug: string; title: string; iconUrl: string | null };
type GameVersion = { id: string; versionType: string };
type Upload = { path: string; contentBase64: string; size: number };
type PingStatus = { online: boolean; latencyMs: number | null; version: string; playersOnline: number; playersMax: number; error: string | null };
type Hooks = {
  notice: (message: string, tone?: "neutral" | "success" | "error") => void;
  toast: (message: string, tone?: "success" | "error") => void;
  openView: (view: "owner" | "settings") => void;
  // Logo y fondo que ya ven los jugadores (data: URL), para la vista previa.
  publishedBranding: () => { logo: string | null; background: string | null };
  publishedServer: (id: string) => { logo: string | null; background: string | null };
  // Muestra el Inicio con la apariencia del borrador hasta que se sale.
  previewHome: (branding: HomeBranding, focus: "logo" | "background") => void;
};
export type HomeBranding = { name: string; accent: string | null; logo: string | null; background: string | null };

const el = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const GITHUB_TOKEN_PAGE = "https://github.com/settings/personal-access-tokens/new";
const SERVER_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
// Clave temporal de un servidor nuevo sin guardar: no es un identificador válido, nunca se publica.
const NEW_KEY = "_nuevo";
const isBranding = (path: string) => path.startsWith("branding/") || /^servers\/[^/]+\/branding\//.test(path);
// Archivos propios: "files/" se mantiene siempre igual que lo publicado;
// "defaults/" se copia una vez y luego respeta los cambios del jugador.
const FILE_GROUPS: { prefix: string; label: string; help: string; folders: string[] }[] = [
  { prefix: "files", label: "Siempre igual", help: "Se instala tal cual y se repone si el jugador lo cambia o lo borra.", folders: ["mods", "config", "resourcepacks", "shaderpacks"] },
  { prefix: "defaults", label: "Solo la primera vez", help: "Se copia si el jugador no lo tiene; después respeta sus cambios.", folders: ["config", "resourcepacks", "shaderpacks"] },
];

// Nombre e icono de cada mod de Modrinth, para no mostrar solo su identificador.
const modInfo = new Map<string, { title: string; iconUrl: string | null }>();

// Selector de color propio: el <input type="color"> nativo no siempre avisa
// el color elegido dentro del WebView de macOS. Paleta y código hex.
const COLOR_PRESETS = [
  "#f5b942", "#eab308", "#f97316", "#ef4444", "#e11d48", "#ec4899", "#d946ef", "#a855f7",
  "#8b5cf6", "#6366f1", "#3b82f6", "#0ea5e9", "#06b6d4", "#14b8a6", "#3fb68b", "#22c55e",
  "#84cc16", "#f4f4f2", "#9ca3af", "#78716c",
];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
let closeOpenColorPicker: (() => void) | null = null;

function colorPicker(current: string | null | undefined, fallback: string, onpick: (value: string | null) => void): HTMLElement {
  const shown = (value: string | null | undefined) => value && HEX_COLOR.test(value) ? value : fallback;
  const swatch = h("button", { type: "button", class: "owner-color-swatch", "aria-haspopup": "true", "aria-expanded": "false", title: "Elegir color" }) as HTMLButtonElement;
  swatch.style.setProperty("--swatch", shown(current));
  const hex = h("input", { type: "text", class: "owner-color-hex", value: current ?? "", placeholder: "#rrggbb", maxLength: 7, "aria-label": "Código de color" }) as HTMLInputElement;
  hex.spellcheck = false;
  const pop = h("div", { class: "owner-color-pop", role: "dialog", "aria-label": "Elegir color", hidden: true });
  const pick = (value: string | null) => {
    swatch.style.setProperty("--swatch", shown(value));
    hex.value = value ?? "";
    close();
    onpick(value);
  };
  const close = () => {
    if (pop.hidden) return;
    pop.hidden = true;
    swatch.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (closeOpenColorPicker === close) closeOpenColorPicker = null;
  };
  const outside = (event: Event) => { if (!wrap.contains(event.target as Node)) close(); };
  const grid = h("div", { class: "owner-color-grid" }, ...COLOR_PRESETS.map(value => {
    const option = h("button", { type: "button", class: "owner-color-option", title: value, "aria-label": value }) as HTMLButtonElement;
    option.style.setProperty("--swatch", value);
    option.addEventListener("click", () => pick(value));
    return option;
  }));
  hex.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); if (HEX_COLOR.test(hex.value.trim())) pick(hex.value.trim().toLowerCase()); }
    if (event.key === "Escape") { close(); swatch.focus(); }
  });
  pop.append(grid, hex);
  swatch.addEventListener("click", () => {
    if (!pop.hidden) { close(); return; }
    closeOpenColorPicker?.();
    pop.hidden = false;
    swatch.setAttribute("aria-expanded", "true");
    closeOpenColorPicker = close;
    document.addEventListener("pointerdown", outside, true);
  });
  pop.addEventListener("keydown", event => { if (event.key === "Escape") { close(); swatch.focus(); } });
  const wrap = h("div", { class: "owner-color-picker" }, swatch, pop);
  return wrap;
}

/** Icono de un mod de Modrinth; si no tiene, la inicial de su nombre. */
function modIcon(title: string, iconUrl: string | null): HTMLElement {
  const initial = (title || "?").slice(0, 1).toUpperCase();
  const icon = h("div", { class: "owner-mod-icon" });
  if (!iconUrl) { icon.textContent = initial; return icon; }
  const img = h("img", { src: iconUrl, alt: "", loading: "lazy" }) as HTMLImageElement;
  img.addEventListener("error", () => { icon.textContent = initial; }, { once: true });
  icon.append(img);
  return icon;
}
const modInfoAsked = new Set<string>();
let gameVersions: GameVersion[] | null = null;

let hooks: Hooks;
let status: OwnerStatus = { connected: false, login: null, repository: null, error: null };
let original: OwnerNetwork | null = null;
let network: NetworkConfig | null = null;
let servers = new Map<string, OwnerServerData & { isNew?: boolean }>();
let deleted = new Set<string>();
let uploads = new Map<string, Upload>();
let removed = new Set<string>();
let editing: { id: string; snapshot: string; isNew: boolean; uploads: Map<string, Upload>; removed: Set<string>; baseline?: string } | null = null;
let loading = false;

// Pequeño ayudante para crear nodos sin innerHTML: todo texto entra como texto.
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string | null | false | undefined)[]) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = String(value);
    else if (key === "text") node.textContent = String(value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value as EventListener);
    else if (key in node) (node as unknown as Record<string, unknown>)[key] = value;
    else node.setAttribute(key, String(value));
  }
  for (const child of children) if (child) node.append(child);
  return node;
}
const kicker = (text: string) => h("span", { class: "panel-kicker", text });
const titleBlock = (k: string, title: string) => h("div", {}, kicker(k), h("h3", { text: title }));
const button = (label: string, kind: "primary" | "secondary" | "danger", onclick: () => void, extra: Record<string, unknown> = {}) =>
  h("button", { class: kind === "danger" ? "secondary danger-action" : kind, text: label, type: "button", onclick, ...extra });
const field = (label: string, input: HTMLElement, hint?: string) => h("div", { class: "library-select" }, h("label", { text: label, title: hint ?? "" }), input);
// Grupos y filas con el mismo estilo que Ajustes: cada fila es un nombre (con
// una línea de estado opcional debajo) y sus controles a la derecha.
const statusRow = (label: string, status: Node | null, ...controls: (Node | null)[]) =>
  h("div", { class: "setting-row" }, h("div", { class: "setting-main" }, h("strong", { text: label }), status), h("div", { class: "setting-actions" }, ...controls));
const row = (label: string, ...controls: (Node | null)[]) => statusRow(label, null, ...controls);
const group = (title: string | HTMLElement, action: Node | null, ...rows: Node[]) =>
  h("section", { class: "settings-group" },
    h("div", { class: "settings-group-head" }, typeof title === "string" ? h("h4", { class: "settings-group-title", text: title }) : title, action),
    h("div", { class: "settings-group-body" }, ...rows));
// Opción de activar/desactivar como tarjeta (igual que en Ajustes). Van
// dentro de un setGrid() para que se ordenen en cuadrícula.
const switchTile = (icon: IconNode, label: string, checked: boolean, onchange: (value: boolean) => void) => {
  const box = checkbox(checked, onchange);
  box.setAttribute("role", "switch");
  return h("label", { class: "setting-tile" },
    h("span", { class: "setting-tile-head" }, h("span", { class: "setting-tile-icon" }, createElement(icon, { width: "18", height: "18", "stroke-width": "1.75", "aria-hidden": "true" })), box),
    h("strong", { text: label }),
    h("small", { class: "setting-tile-state", "aria-hidden": "true" }));
};
const setGrid = (...tiles: Node[]) => h("div", { class: "setting-grid" }, ...tiles);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sizeLabel = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

function input(value: string, oninput: (value: string) => void, props: Record<string, unknown> = {}) {
  const node = h("input", { value, ...props }) as HTMLInputElement;
  node.addEventListener("input", () => oninput(node.value));
  return node;
}

function checkbox(checked: boolean, onchange: (value: boolean) => void) {
  const node = h("input", { type: "checkbox", checked }) as HTMLInputElement;
  node.addEventListener("change", () => onchange(node.checked));
  return node;
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// Logo y fondo se guardan como logo.png o fondo.webp, sin importar cómo se
// llamaba el archivo en el equipo del owner.
function brandingName(key: "logo" | "background", original: string) {
  const ext = (original.split(".").pop() ?? "png").toLowerCase().replace("jpeg", "jpg");
  return `${key === "logo" ? "logo" : "fondo"}.${ext}`;
}

function safeFileName(name: string) {
  return name.replace(/[\\/]/g, "_").replace(/^\.+/, "").trim().slice(0, 120);
}

function filePicker(accept: string, multiple: boolean, onfiles: (files: File[]) => void, label: string, kind: "primary" | "secondary" = "secondary") {
  const picker = h("input", { type: "file", accept, multiple, hidden: true }) as HTMLInputElement;
  picker.addEventListener("change", () => { onfiles([...(picker.files ?? [])]); picker.value = ""; });
  return h("span", {}, picker, button(label, kind, () => picker.click()));
}

const MEDIA_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", webm: "video/webm" };

// Lo que se ve en «Vista previa»: el archivo recién elegido o, si no cambió,
// el que ya está publicado.
function brandingPreview(key: "logo" | "background"): string | null {
  const path = network?.branding?.[key];
  if (!path) return null;
  const upload = uploads.get(path);
  if (upload) {
    const type = MEDIA_TYPES[path.split(".").pop()?.toLowerCase() ?? ""];
    return type ? `data:${type};base64,${upload.contentBase64}` : null;
  }
  if (path !== original?.network.branding?.[key]) return null;
  return hooks.publishedBranding()[key];
}

// Igual que brandingPreview, para el logo o el fondo de un servidor.
function serverBrandingPreview(id: string, config: ServerConfig, key: "logo" | "background"): string | null {
  const ref = config.branding?.[key];
  if (!ref) return null;
  const upload = uploads.get(`servers/${id}/${ref}`);
  if (upload) {
    const type = MEDIA_TYPES[String(ref).split(".").pop()?.toLowerCase() ?? ""];
    return type ? `data:${type};base64,${upload.contentBase64}` : null;
  }
  if (ref !== original?.servers.find(item => item.id === id)?.config.branding?.[key]) return null;
  return hooks.publishedServer(id)[key];
}

// Abre el Inicio tal como lo verán los jugadores con el borrador actual:
// nombre, color, logo y fondo juntos.
function previewHome(focus: "logo" | "background") {
  if (!network) return;
  hooks.previewHome({
    name: network.name ?? "",
    accent: network.branding?.accent ?? null,
    logo: brandingPreview("logo"),
    background: brandingPreview("background"),
  }, focus);
}

function openGitHub(url: string | null | undefined) {
  if (url && url.startsWith("https://github.com/")) void openUrl(url);
}

// ── Estado de conexión ─────────────────────────────────────────────────────
function applyStatus() {
  const nav = el<HTMLButtonElement>("#owner-nav");
  nav.hidden = !status.connected;
  const card = el("#owner-connect-card");
  card.classList.toggle("advanced-only", !status.connected);
  // Ya conectado, el panel está en la pestaña Owner; aquí solo se ofrece conectar.
  card.hidden = status.connected;
  el("#owner-connect-title").textContent = status.connected ? `Conectado como ${status.login}` : "Administra tu red desde aquí";
  // Solo se muestra texto debajo si hubo un error al conectar.
  el("#owner-connect-copy").textContent = status.connected ? "" : status.error ?? "";
  el("#owner-connect").textContent = status.connected ? "Abrir panel" : "Conectar GitHub";
}

async function refreshStatus() {
  try { status = await invoke<OwnerStatus>("owner_status"); } catch (error) { status = { connected: false, login: null, repository: null, error: String(error) }; }
  applyStatus();
}

function openTokenDialog() {
  const dialog = el<HTMLDialogElement>("#owner-token-dialog");
  el<HTMLInputElement>("#owner-token").value = "";
  el("#owner-token-error").textContent = "";
  el("#owner-token-repo").textContent = status.repository ?? "el repositorio de tu red";
  dialog.showModal();
}

async function connect() {
  const tokenInput = el<HTMLInputElement>("#owner-token");
  const submit = el<HTMLButtonElement>("#owner-token-submit");
  submit.disabled = true;
  el("#owner-token-error").textContent = "Comprobando el acceso…";
  try {
    status = await invoke<OwnerStatus>("owner_connect", { token: tokenInput.value });
    tokenInput.value = "";
    el<HTMLDialogElement>("#owner-token-dialog").close();
    applyStatus();
    hooks.toast(`Conectado como ${status.login}.`);
    hooks.openView("owner");
  } catch (error) {
    el("#owner-token-error").textContent = String(error);
  } finally {
    submit.disabled = false;
  }
}

async function disconnect() {
  try { await invoke("owner_disconnect"); } catch (error) { hooks.notice(String(error), "error"); return; }
  status = { connected: false, login: null, repository: status.repository, error: null };
  original = null; network = null; servers.clear(); resetDraft();
  applyStatus();
  hooks.openView("settings");
  hooks.toast("Se borró el acceso de GitHub de este equipo.");
}

// ── Carga y borrador ───────────────────────────────────────────────────────
function resetDraft() {
  deleted = new Set(); uploads = new Map(); removed = new Set(); editing = null;
}

// «Personalizar portada» vive en index.html. En la vista de la red se coloca en
// la columna derecha; en las demás vuelve encima del panel para no perderse.
let coverCard: HTMLElement | null = null;
// La portada es de este equipo, no del servidor: en el editor se oculta para
// no mezclarla con la apariencia que verán los jugadores.
function parkCover(visible = true) {
  coverCard ??= document.querySelector<HTMLElement>(".owner-cover");
  if (!coverCard) return;
  el("#owner-root").before(coverCard);
  coverCard.hidden = !visible;
}
function setOwnerRoot(...children: Node[]) {
  parkCover();
  el("#owner-root").replaceChildren(...children);
}

export async function loadOwnerPanel(force = false) {
  if (!status.connected) { renderDisconnected(); return; }
  if (original && !force) { render(); return; }
  if (loading) return;
  loading = true;
  setOwnerRoot(h("p", { class: "muted-copy", text: "Leyendo tu red desde GitHub…" }));
  try {
    original = await invoke<OwnerNetwork>("owner_load");
    network = clone(original.network);
    network.branding ??= {};
    network.news ??= [];
    servers = new Map(original.servers.map(server => [server.id, clone(server)]));
    resetDraft();
    render();
  } catch (error) {
    setOwnerRoot(h("article", { class: "panel" }, titleBlock("OWNER", "No se pudo leer tu red"), h("p", { class: "muted-copy", text: String(error) }), button("Reintentar", "secondary", () => void loadOwnerPanel(true))));
  } finally {
    loading = false;
  }
}

function renderDisconnected() {
  setOwnerRoot(h("article", { class: "panel settings-row" },
    h("div", {}, kicker("OWNER"), h("h3", { text: "Conecta tu GitHub" })),
    button("Conectar GitHub", "primary", openTokenDialog)));
}

function changes(): string[] {
  if (!original || !network) return [];
  const list: string[] = [];
  const before = original.network;
  if ((before.name ?? "") !== network.name) list.push(`Red: nombre "${network.name}"`);
  if (!same(before.branding ?? {}, network.branding ?? {})) list.push("Red: color, logo o fondo");
  if (!same(before.news ?? [], network.news ?? [])) list.push("Red: noticias actualizadas");
  if (!same(before.discord ?? null, network.discord ?? null)) list.push("Red: Discord (invitación o botones)");
  for (const [id, server] of servers) {
    const prev = original.servers.find(item => item.id === id);
    if (!prev) { list.push(`${server.config.name || id}: servidor nuevo`); continue; }
    const a = prev.config.modrinth ?? [];
    const b = server.config.modrinth ?? [];
    const mods: string[] = [];
    for (const mod of b) {
      const old = a.find(item => item.project === mod.project);
      if (!old) mods.push(`+ ${mod.project}`);
      else if (old.version !== mod.version) mods.push(`${mod.project} ${old.version === "latest" ? "última" : old.version} → ${mod.version === "latest" ? "última" : mod.version}`);
    }
    for (const mod of a) if (!b.some(item => item.project === mod.project)) mods.push(`− ${mod.project}`);
    const restA = { ...prev.config, modrinth: undefined };
    const restB = { ...server.config, modrinth: undefined };
    const parts = [...mods];
    if (!same(restA, restB)) parts.push("datos actualizados");
    if (parts.length) list.push(`${server.config.name || id}: ${parts.join(" · ")}`);
  }
  for (const id of deleted) list.push(`${original.servers.find(item => item.id === id)?.config.name ?? id}: servidor eliminado`);
  const added = [...uploads.values()].filter(upload => !isBranding(upload.path));
  if (added.length) list.push(`${added.length} archivo(s) propio(s) subido(s)`);
  if (removed.size) list.push(`${removed.size} archivo(s) propio(s) quitado(s)`);
  return list;
}

// ── Vista principal ────────────────────────────────────────────────────────
function render() {
  if (editing) { renderEditor(); return; }
  if (!original || !network) return;
  const pending = changes();
  const root = el("#owner-root");
  const heading = h("div", { class: "library-heading" },
    h("div", {}, kicker("OWNER"), h("h2", { text: "Tu red" })),
    h("div", { class: "actions owner-actions" },
      pending.length ? h("span", { class: "state-pill owner-pending", text: `${pending.length} cambio${pending.length === 1 ? "" : "s"} sin publicar` }) : null,
      button("Publicar cambios", "primary", openPublishDialog, { disabled: !pending.length })));

  const net = network;
  net.branding ??= {};
  const brandingInfo = (key: "logo" | "background") => net.branding?.[key] ? String(net.branding[key]).split("/").pop()! : "Sin imagen";
  // El logo es una imagen fija; el fondo también acepta GIF, WebP animado y video corto.
  const imagePicker = (key: "logo" | "background") => filePicker(key === "logo" ? "image/png,image/jpeg,image/webp" : "image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm", false, async files => {
    const file = files[0]; if (!file) return;
    const video = /\.(mp4|webm)$/i.test(file.name);
    if (key === "logo" && !/\.(png|jpe?g|webp)$/i.test(file.name)) return hooks.notice("El logo debe ser PNG, JPG o WebP.", "error");
    if (key === "background" && !video && !/\.(png|jpe?g|webp|gif)$/i.test(file.name)) return hooks.notice("El fondo debe ser PNG, JPG, WebP, GIF, MP4 o WebM.", "error");
    if (video && file.size > 10 * 1024 * 1024) return hooks.notice("El video supera 10 MB.", "error");
    if (!video && file.size > 2 * 1024 * 1024) return hooks.notice("La imagen supera 2 MB.", "error");
    const name = brandingName(key, file.name);
    uploads.set(`branding/${name}`, { path: `branding/${name}`, contentBase64: await readBase64(file), size: file.size });
    net.branding![key] = `branding/${name}`;
    render();
  }, net.branding?.[key] ? "Cambiar" : "Subir");
  const color = colorPicker(net.branding.accent, "#f5b942", value => {
    if (value) net.branding!.accent = value; else delete net.branding!.accent;
    render();
  });
  const mediaRow = (key: "logo" | "background", label: string, help: string) => {
    const picker = imagePicker(key);
    picker.title = help;
    return row(label,
      h("span", { class: "setting-value", text: brandingInfo(key), title: brandingInfo(key) }),
      net.branding?.[key] ? button("Vista previa", "secondary", () => previewHome(key), { title: "Ver el Inicio como lo verán tus jugadores" }) : null,
      picker);
  };
  const nameInput = input(net.name ?? "", value => { net.name = value; refreshPending(); }, { maxLength: 48, class: "setting-input", "aria-label": "Nombre de la red" });
  const red = group("Red", null,
    row("Nombre", nameInput),
    row("Color", h("span", { class: "setting-value", text: net.branding.accent ?? "Sin color" }), color),
    mediaRow("logo", "Logo", "PNG, JPG o WebP, hasta 2 MB"),
    mediaRow("background", "Fondo de Inicio", "PNG, JPG, WebP o GIF hasta 2 MB; MP4 o WebM hasta 10 MB. Se usa si el jugador no puso su propia portada"));

  const discordCard = discordEditor(net);

  const serverRows: Node[] = [];
  for (const [id, server] of servers) {
    const prev = original.servers.find(item => item.id === id);
    const dirty = !prev || !same(prev.config, server.config) || [...uploads.keys(), ...removed].some(path => path.startsWith(`servers/${id}/`));
    serverRows.push(h("div", { class: "setting-row" },
      h("div", { class: "setting-main" }, h("strong", { text: server.config.name || id }),
        h("span", { class: `setting-meta${dirty ? " owner-dirty" : ""}`, text: `${server.config.address || "sin dirección"} · ${server.config.minecraft} · ${(server.config.modrinth ?? []).length} mods${dirty ? " · sin publicar" : ""}` })),
      button("Editar", "secondary", () => openEditor(id))));
  }
  if (!serverRows.length) serverRows.push(h("div", { class: "setting-row setting-empty", text: "Todavía no tienes servidores." }));
  const serversCard = group("Servidores", button("Añadir servidor", "secondary", newServer), ...serverRows);

  const newsCard = group("Noticias",
    button("Añadir noticia", "secondary", () => { net.news = [{ title: "Nueva noticia", body: "", date: new Date().toISOString().slice(0, 10) }, ...(net.news ?? [])].slice(0, 20); render(); }),
    newsEditor(net.news ??= [], render));

  const run = original.lastRun;
  const runLabel = !run ? "Sin publicaciones todavía" : run.status !== "completed" ? "En curso" : run.conclusion === "success" ? "Correcta" : "Falló";
  const publishCard = group("Publicación", null,
    row(run?.createdAt ? `Última: ${new Date(run.createdAt).toLocaleString()}` : "Todavía no publicaste",
      run ? h("span", { class: `state-pill${run.conclusion === "success" ? " good" : ""}`, text: runLabel }) : null,
      run?.url ? button("Ver en GitHub", "secondary", () => openGitHub(run.url)) : null),
    row(`GitHub · ${status.login ?? ""}`, button("Desconectar", "secondary", () => void disconnect())));

  coverCard ??= document.querySelector<HTMLElement>(".owner-cover");
  if (coverCard) coverCard.hidden = false;
  const list = h("div", { class: "settings-list owner-list-view" }, red, discordCard, serversCard, newsCard, ...(coverCard ? [coverCard] : []), publishCard);
  root.replaceChildren(heading, list);
}

// ── Discord ────────────────────────────────────────────────────────────────
// La invitación se usa en el ícono de Discord del launcher; los botones (hasta
// dos) salen en la actividad de cada jugador en Discord. Los mismos límites se
// comprueban al publicar y al armar la red.
const DISCORD_INVITE = /^https:\/\/(discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]{1,32}\/?$/;
const httpsLink = (value: string) => {
  try { const url = new URL(value); return url.protocol === "https:" && Boolean(url.hostname) && value.length <= 512; } catch { return false; }
};

function discordEditor(net: NetworkConfig) {
  const current = net.discord ?? {};
  let invite = current.invite ?? "";
  const slots: PresenceButton[] = [0, 1].map(index => ({ label: current.buttons?.[index]?.label ?? "", url: current.buttons?.[index]?.url ?? "" }));
  // Solo se guarda «discord» en network.json si hay algo escrito.
  const save = () => {
    const buttons = slots.filter(slot => slot.label.trim() || slot.url.trim()).map(slot => ({ label: slot.label.trim(), url: slot.url.trim() }));
    const value: DiscordConfig = { ...(invite.trim() ? { invite: invite.trim() } : {}), ...(buttons.length ? { buttons } : {}) };
    if (Object.keys(value).length) net.discord = value; else delete net.discord;
    refreshPending();
  };
  const hint = () => h("small", { class: "setting-meta", "aria-live": "polite" });
  const inviteHint = hint();
  const checkInvite = () => {
    const value = invite.trim();
    inviteHint.textContent = !value ? "Sin invitación: el ícono de Discord usa la del launcher." : DISCORD_INVITE.test(value) ? "" : "Debe ser una invitación como https://discord.gg/abc123";
    inviteHint.classList.toggle("owner-error", Boolean(value) && !DISCORD_INVITE.test(value));
  };
  const inviteInput = input(invite, value => { invite = value; checkInvite(); save(); }, { class: "setting-input", placeholder: "https://discord.gg/…", maxLength: 80, "aria-label": "Invitación de Discord" });
  checkInvite();
  const buttonRows = slots.map((slot, index) => {
    const status = hint();
    const check = () => {
      const empty = !slot.label.trim() && !slot.url.trim();
      const problem = empty ? "" : !slot.label.trim() || [...slot.label.trim()].length > 32 ? "Ponle un texto de hasta 32 caracteres." : !httpsLink(slot.url.trim()) ? "El enlace debe empezar con https://" : "";
      status.textContent = empty ? "Vacío: no se muestra." : problem;
      status.classList.toggle("owner-error", Boolean(problem));
    };
    const label = input(slot.label, value => { slot.label = value; check(); save(); }, { class: "setting-input", maxLength: 32, placeholder: index === 0 ? "Unirse al Discord" : "Tienda", "aria-label": `Texto del botón ${index + 1}` });
    const url = input(slot.url, value => { slot.url = value; check(); save(); }, { class: "setting-input", maxLength: 512, placeholder: index === 0 ? "https://discord.gg/…" : "https://…", "aria-label": `Enlace del botón ${index + 1}` });
    check();
    return statusRow(`Botón ${index + 1}`, status, label, url);
  });
  return group("Discord", null,
    statusRow("Invitación del servidor", inviteHint, inviteInput),
    ...buttonRows);
}

function refreshPending() {
  const pending = changes().length;
  const pill = document.querySelector<HTMLElement>(".owner-pending");
  const publish = document.querySelector<HTMLButtonElement>(".owner-actions .primary");
  if (publish) publish.disabled = !pending;
  if (pill) pill.textContent = `${pending} cambio${pending === 1 ? "" : "s"} sin publicar`;
  else if (pending && !editing) render();
}

function newsEditor(news: News[], rerender: () => void) {
  const list = h("div", { class: "owner-news-list" });
  news.forEach((item, index) => {
    list.append(h("div", { class: "owner-news" },
      h("div", { class: "owner-grid" },
        field("Título", input(item.title, value => { item.title = value; refreshPending(); }, { maxLength: 120 })),
        field("Fecha", input(item.date, value => { item.date = value; refreshPending(); }, { maxLength: 32, placeholder: "2026-12-13" }))),
      field("Texto", (() => { const area = h("textarea", { rows: 3, maxLength: 2000, value: item.body }) as HTMLTextAreaElement; area.addEventListener("input", () => { item.body = area.value; refreshPending(); }); return area; })()),
      h("div", { class: "account-actions" }, button("Quitar", "danger", () => { news.splice(index, 1); rerender(); }))));
  });
  if (!news.length) list.append(h("div", { class: "setting-row setting-empty", text: "Sin noticias." }));
  return list;
}

// ── Editor de servidor ─────────────────────────────────────────────────────
function newServer() {
  const template: ServerConfig = {
    name: "", description: "", address: "", minecraft: "1.21.11",
    loader: { type: "fabric", version: [...servers.values()][0]?.config.loader?.version ?? "0.19.3" },
    memory: { recommendedMb: 6144, minimumMb: 4096 },
    includeAureusMod: true, exclusiveMods: true,
    modrinth: [{ project: "fabric-api", version: "latest" }],
    branding: { accent: null, logo: null, background: null }, news: [],
  };
  editing = { id: NEW_KEY, snapshot: JSON.stringify(template), isNew: true, uploads: new Map(uploads), removed: new Set(removed) };
  servers.set(NEW_KEY, { id: NEW_KEY, config: template, files: [], isNew: true });
  render();
}

function openEditor(id: string) {
  const server = servers.get(id);
  if (!server) return;
  editing = { id, snapshot: JSON.stringify(server.config), isNew: Boolean(server.isNew), uploads: new Map(uploads), removed: new Set(removed) };
  render();
}

function closeEditor() {
  if (!editing) return;
  // Cancelar deshace todo lo hecho en el editor, archivos incluidos.
  uploads = editing.uploads;
  removed = editing.removed;
  if (editing.id === NEW_KEY) servers.delete(NEW_KEY);
  else servers.get(editing.id)!.config = JSON.parse(editing.snapshot);
  editing = null;
  render();
}

function validMapUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return value.length <= 300 && (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}

function validateServer(id: string, config: ServerConfig): string | null {
  if (!SERVER_ID.test(id)) return "El identificador usa minúsculas, números y guiones, sin espacios.";
  if (!config.name.trim()) return "Pon un nombre al servidor.";
  if (!config.address.trim() || /\s/.test(config.address)) return "Pon la dirección del servidor, por ejemplo play.miservidor.net.";
  if (!/^\d+\.\d+(\.\d+)?$/.test(config.minecraft.trim())) return "La versión de Minecraft no es válida.";
  if (!/^\d+\.\d+\.\d+/.test(config.loader.version.trim())) return "La versión de Fabric Loader no es válida.";
  const memory = config.memory;
  if (memory && (memory.minimumMb > memory.recommendedMb)) return "La RAM mínima no puede ser mayor que la recomendada.";
  if (config.mapUrl && !validMapUrl(config.mapUrl)) return "La dirección del mapa debe empezar por http:// o https://, por ejemplo http://play.miservidor.net:8080.";
  return null;
}

// El aviso general queda arriba de la página, fuera de la vista en el editor:
// el motivo también se escribe en la barra de guardar.
function editorProblem(message: string) {
  hooks.notice(message, "error");
  const bar = document.querySelector<HTMLElement>(".owner-editor-bar");
  const state = bar?.querySelector<HTMLElement>(".owner-editor-state");
  if (!bar || !state) return;
  state.textContent = message;
  bar.classList.add("error");
}

function saveEditor(idInput: HTMLInputElement | null) {
  if (!editing) return;
  const server = servers.get(editing.id)!;
  let id = editing.id;
  if (editing.id === NEW_KEY && idInput) {
    id = idInput.value.trim();
    if (servers.has(id) || deleted.has(id)) return editorProblem(`Ya existe un servidor con el identificador «${id}». Usa otro.`);
  }
  const problem = validateServer(id, server.config);
  if (problem) return editorProblem(problem);
  if (id !== editing.id) {
    servers.delete(editing.id);
    server.id = id;
    for (const [path, upload] of [...uploads]) {
      if (path.startsWith(`servers/${editing.id}/`)) {
        uploads.delete(path);
        const moved = path.replace(`servers/${editing.id}/`, `servers/${id}/`);
        uploads.set(moved, { ...upload, path: moved });
      }
    }
    servers.set(id, server);
  }
  editing = null;
  hooks.notice(`${server.config.name} queda guardado aquí. Publica para que llegue a tus jugadores.`, "success");
  render();
}

function renderEditor() {
  if (!editing) return;
  const server = servers.get(editing.id)!;
  const config = server.config;
  config.branding ??= {};
  config.memory ??= { recommendedMb: 6144, minimumMb: 4096 };
  config.modrinth ??= [];
  config.news ??= [];
  // Base para el aviso de cambios, ya con los valores por defecto puestos.
  editing.baseline ??= JSON.stringify(config);
  const id = editing.id;
  const unsaved = id === NEW_KEY;
  const root = el("#owner-root");
  const idInput = unsaved ? input("", () => undefined, { maxLength: 40, placeholder: "survival" }) as HTMLInputElement : null;
  const back = h("button", { class: "owner-back", type: "button", text: "← Tu red", onclick: () => closeEditor() });
  const heading = h("div", { class: "library-heading" },
    h("div", {}, kicker("SERVIDOR"), h("h2", { text: config.name || "Servidor nuevo" })));

  // Barra fija abajo: siempre a mano para guardar sin volver arriba, y avisa si
  // hay cambios sin guardar.
  const dirtyText = h("span", { class: "owner-editor-state" });
  const editorBar = h("div", { class: "owner-editor-bar" }, dirtyText,
    h("div", { class: "actions" }, button("Cancelar", "secondary", () => closeEditor()), button("Guardar", "primary", () => saveEditor(idInput))));
  const snapshotUploads = editing.uploads;
  const snapshotRemoved = editing.removed;
  const refreshBar = (clearError = true) => {
    if (!editing) return;
    // Un error al guardar se queda hasta que se vuelve a editar algo.
    if (!clearError && editorBar.classList.contains("error")) return;
    const filesChanged = uploads.size !== snapshotUploads.size || removed.size !== snapshotRemoved.size
      || [...uploads].some(([path, upload]) => snapshotUploads.get(path) !== upload)
      || [...removed].some(path => !snapshotRemoved.has(path));
    const dirty = unsaved || filesChanged || JSON.stringify(config) !== editing.baseline;
    dirtyText.textContent = unsaved ? "Servidor nuevo · sin guardar" : dirty ? "Cambios sin guardar" : "Sin cambios";
    editorBar.classList.toggle("dirty", dirty);
    editorBar.classList.remove("error");
  };

  // Probar conexión usa el mismo ping que la pestaña Servidores.
  const pingState = h("small", { class: "owner-ping" });
  const ping = button("Probar conexión", "secondary", async () => {
    const address = config.address.trim();
    pingState.dataset.state = "";
    if (!address) { pingState.textContent = "Escribe primero la dirección."; return; }
    ping.disabled = true;
    pingState.textContent = "Probando…";
    try {
      const result = await invoke<PingStatus>("ping_server", { address });
      // Aternos y otros hosts contestan aunque el servidor esté apagado, con
      // una versión tipo «● Offline».
      const version = result.version.replace(/§./g, "").trim();
      if (result.online && /offline/i.test(version)) {
        pingState.dataset.state = "bad";
        pingState.textContent = "La dirección es correcta, pero el servidor está apagado. Enciéndelo desde tu panel (por ejemplo, Aternos).";
      } else if (result.online) {
        pingState.dataset.state = "good";
        pingState.textContent = `En línea · ${version} · ${result.playersOnline}/${result.playersMax} jugadores${result.latencyMs !== null ? ` · ${result.latencyMs} ms` : ""}`;
      } else {
        pingState.dataset.state = "bad";
        const aternos = /^aternos\.me(:\d+)?$/i.test(address) ? " En Aternos la dirección completa es tunombre.aternos.me." : "";
        pingState.textContent = `Sin respuesta${result.error ? ` (${result.error})` : ""}. Revisa la dirección y que el servidor esté encendido.${aternos}`;
      }
    } catch (error) {
      pingState.dataset.state = "bad";
      pingState.textContent = String(error);
    } finally { ping.disabled = false; }
  });

  // Versiones: se eligen de una lista en vez de escribirlas a mano.
  const mcSelect = h("select", {}, h("option", { value: config.minecraft, text: config.minecraft })) as HTMLSelectElement;
  const mcHint = h("small", {});
  const loaderSelect = h("select", {}, h("option", { value: config.loader.version, text: config.loader.version })) as HTMLSelectElement;
  const loaderHint = h("small", {});
  const drawMcHint = () => {
    mcHint.textContent = config.includeAureusMod !== false && config.minecraft !== "1.21.11" ? "El mod de Valiand es para 1.21.11; en esta versión no se instalará." : "";
  };
  const fillLoaders = async (pickRecommended: boolean, forceRecommended = false) => {
    loaderSelect.disabled = true;
    loaderHint.textContent = "Cargando versiones…";
    try {
      const list = await invoke<LoaderVersion[]>("owner_loader_versions", { minecraft: config.minecraft });
      if (!list.length) { loaderHint.textContent = `Fabric aún no tiene loader para ${config.minecraft}.`; return; }
      const recommended = list.find(item => item.stable)?.version ?? list[0].version;
      const known = list.some(item => item.version === config.loader.version);
      if (forceRecommended || (!known && pickRecommended)) config.loader.version = recommended;
      const options = list.map(item => h("option", { value: item.version, text: `${item.version}${item.version === recommended ? " · recomendada" : item.stable ? "" : " · beta"}` }));
      if (!list.some(item => item.version === config.loader.version)) options.unshift(h("option", { value: config.loader.version, text: `${config.loader.version} · no existe para ${config.minecraft}` }));
      loaderSelect.replaceChildren(...options);
      loaderSelect.value = config.loader.version;
      loaderHint.textContent = list.some(item => item.version === config.loader.version) ? "" : "Elige una versión de la lista.";
    } catch {
      loaderHint.textContent = "No se pudo cargar la lista; se mantiene la versión actual.";
    } finally { loaderSelect.disabled = false; refreshBar(); }
  };
  const fillVersions = async () => {
    try {
      gameVersions ??= (await invoke<GameVersion[]>("version_catalog")).filter(item => item.versionType === "release");
      const ids = gameVersions.map(item => item.id);
      if (!ids.includes(config.minecraft)) ids.unshift(config.minecraft);
      mcSelect.replaceChildren(...ids.map(version => h("option", { value: version, text: version === "1.21.11" ? `${version} · la del mod de Valiand` : version })));
      mcSelect.value = config.minecraft;
    } catch { /* se queda la versión actual como única opción */ }
  };
  mcSelect.addEventListener("change", () => {
    config.minecraft = mcSelect.value;
    drawCard(); drawMcHint();
    void fillLoaders(true);
    if ((config.modrinth ?? []).some(mod => mod.version !== "latest")) hooks.notice("Revisa los mods con versión fijada: puede que no existan para esta versión de Minecraft.", "neutral");
  });
  loaderSelect.addEventListener("change", () => { config.loader.version = loaderSelect.value; loaderHint.textContent = ""; });
  drawMcHint();
  void fillVersions();
  // Un servidor nuevo empieza con el loader estable más reciente.
  void fillLoaders(false, unsaved);

  const textInput = (value: string, oninput: (value: string) => void, props: Record<string, unknown> = {}) =>
    input(value, oninput, { class: "setting-input", ...props });
  const general = group("General", null,
    row("Nombre", textInput(config.name, value => { config.name = value; drawCard(); }, { maxLength: 48, "aria-label": "Nombre" })),
    row("Identificador", (() => {
      const node = idInput ?? h("input", { value: id, disabled: true });
      node.classList.add("setting-input");
      node.title = unsaved ? "Minúsculas, números y guiones. No se puede cambiar después de publicar" : "No se puede cambiar después de publicar";
      return node;
    })()),
    statusRow("Dirección", pingState,
      textInput(config.address, value => { config.address = value.trim(); pingState.textContent = ""; drawCard(); }, { maxLength: 260, placeholder: "play.miservidor.net", "aria-label": "Dirección" }), ping),
    statusRow("Versión de Minecraft", mcHint, mcSelect),
    statusRow("Fabric Loader", loaderHint, loaderSelect),
    row("Descripción", textInput(config.description ?? "", value => { config.description = value; drawCard(); }, { maxLength: 240, "aria-label": "Descripción" })),
    row("Mapa en vivo", textInput(config.mapUrl ?? "", value => { const url = value.trim(); if (url) config.mapUrl = url; else delete config.mapUrl; drawCard(); },
      { maxLength: 300, placeholder: "Opcional: squaremap, BlueMap o Dynmap", title: "Tus jugadores la abren con el botón «Mapa» de la tarjeta del servidor", "aria-label": "Mapa en vivo" })));
  mcSelect.classList.add("setting-input");
  loaderSelect.classList.add("setting-input");

  const gb = (mb: number) => String(Math.round(mb / 1024));
  const gbInput = (mb: number, onvalue: (gb: number) => void, label: string) =>
    input(gb(mb), value => onvalue(Math.min(32, Math.max(1, Number(value) || 1))), { type: "number", min: 1, max: 32, class: "setting-input setting-input-small", "aria-label": label });
  const memory = group("Memoria", null,
    row("Recomendada (GB)", gbInput(config.memory.recommendedMb, value => { config.memory!.recommendedMb = value * 1024; }, "Recomendada (GB)")),
    row("Mínima (GB)", gbInput(config.memory.minimumMb, value => { config.memory!.minimumMb = value * 1024; }, "Mínima (GB)")));

  const modList = h("div", { class: "owner-rows" });
  const modsHeading = h("h4", { class: "settings-group-title", text: "Mods" });
  const lookupMods = () => {
    const missing = (config.modrinth ?? []).map(mod => mod.project).filter(project => !modInfo.has(project) && !modInfoAsked.has(project));
    if (!missing.length) return;
    missing.forEach(project => modInfoAsked.add(project));
    void invoke<ModProject[]>("owner_mod_projects", { projects: missing }).then(found => {
      for (const item of found) modInfo.set(item.slug, { title: item.title, iconUrl: item.iconUrl });
      if (found.length && modList.isConnected) drawMods();
    }).catch(() => undefined);
  };
  const drawMods = () => {
    const count = (config.modrinth ?? []).length;
    modsHeading.textContent = `Mods de Modrinth · ${count}`;
    lookupMods();
    modList.replaceChildren(...(config.modrinth ?? []).map((mod, index) => {
      const actions = h("div", { class: "setting-actions" });
      const pin = button(mod.version === "latest" ? "Fijar versión" : "Cambiar versión", "secondary", async () => {
        pin.disabled = true;
        try {
          const versions = await invoke<ModVersion[]>("owner_mod_versions", { project: mod.project, minecraft: config.minecraft });
          const select = h("select", {}, h("option", { value: "latest", text: "Última versión" }), ...versions.map(v => h("option", { value: v.versionNumber, text: `${v.versionNumber}${v.versionType === "release" ? "" : ` (${v.versionType})`}` }))) as HTMLSelectElement;
          select.value = mod.version;
          select.addEventListener("change", () => { mod.version = select.value; drawMods(); });
          actions.replaceChildren(select, remove);
        } catch (error) { hooks.notice(String(error), "error"); pin.disabled = false; }
      });
      const remove = button("Quitar", "danger", () => { config.modrinth!.splice(index, 1); drawMods(); });
      actions.append(pin, remove);
      const info = modInfo.get(mod.project);
      return h("div", { class: "setting-row" },
        modIcon(info?.title ?? mod.project, info?.iconUrl ?? null),
        h("div", { class: "setting-main" }, h("strong", { text: info?.title ?? mod.project }), h("span", { class: "setting-meta", text: `${mod.project} · ${mod.version === "latest" ? "última versión" : `${mod.version} (fijada)`}` })),
        actions);
    }));
    if (!config.modrinth?.length) modList.append(h("div", { class: "setting-row setting-empty", text: "Sin mods de Modrinth." }));
  };
  drawMods();
  const results = h("div", { class: "owner-rows owner-search-results", hidden: true });
  const search = h("input", { type: "search", class: "setting-input setting-input-grow", placeholder: "Buscar mods compatibles en Modrinth" }) as HTMLInputElement;
  const doSearch = async () => {
    if (!search.value.trim()) return;
    results.hidden = false;
    results.replaceChildren(h("div", { class: "setting-row setting-empty", text: "Buscando…" }));
    try {
      const hits = await invoke<ModrinthHit[]>("search_modrinth", { query: search.value.trim(), version: config.minecraft });
      results.replaceChildren(...hits.slice(0, 8).map(hit => {
        const iconUrl = hit.icon_url?.startsWith("https://cdn.modrinth.com/") ? hit.icon_url : null;
        return h("div", { class: "setting-row" },
        modIcon(hit.title, iconUrl),
        h("div", { class: "setting-main" }, h("strong", { text: hit.title }), h("span", { class: "setting-meta", text: hit.description.slice(0, 90) })),
        h("div", { class: "setting-actions" }, button((config.modrinth ?? []).some(mod => mod.project === hit.slug) ? "Añadido" : "Añadir", "secondary", () => {
          modInfo.set(hit.slug, { title: hit.title, iconUrl });
          if (!(config.modrinth ?? []).some(mod => mod.project === hit.slug)) config.modrinth!.push({ project: hit.slug, version: "latest" });
          drawMods(); results.hidden = true; search.value = "";
        })));
      }));
      if (!hits.length) results.replaceChildren(h("div", { class: "setting-row setting-empty", text: `Sin resultados para Fabric ${config.minecraft}.` }));
    } catch (error) { results.replaceChildren(h("div", { class: "setting-row setting-empty", text: String(error) })); }
  };
  search.addEventListener("keydown", event => { if (event.key === "Enter") void doSearch(); });
  const mods = group(modsHeading, null,
    h("div", { class: "setting-row" }, search, button("Buscar", "secondary", () => void doSearch())),
    results, modList,
    setGrid(
      switchTile(Puzzle, "Incluir el mod de Valiand", config.includeAureusMod !== false, value => { config.includeAureusMod = value; drawMcHint(); }),
      switchTile(Lock, "Bloquear mods del jugador", config.exclusiveMods !== false, value => { config.exclusiveMods = value; })));

  const target = h("select", { class: "setting-input setting-input-grow", title: "Dónde se instalan los archivos que subas" }, ...FILE_GROUPS.map(group => h("optgroup", { label: group.label },
    ...group.folders.map(folder => h("option", { value: `${group.prefix}/${folder}`, text: `${group.label} · ${folder}` }))))) as HTMLSelectElement;
  const fileRows = h("div", { class: "owner-rows" });
  const drawFiles = () => {
    const current = server.files.filter(file => !file.path.startsWith("branding/") && !removed.has(`servers/${id}/${file.path}`)).map(file => ({ path: file.path, size: file.size, pending: false }));
    const pending = [...uploads.values()].filter(upload => upload.path.startsWith(`servers/${id}/`) && !upload.path.startsWith(`servers/${id}/branding/`)).map(upload => ({ path: upload.path.slice(`servers/${id}/`.length), size: upload.size, pending: true }));
    const rows = [...current.filter(file => !pending.some(p => p.path === file.path)), ...pending];
    const fileRow = (file: (typeof rows)[number]) => h("div", { class: "setting-row" },
      h("div", { class: "setting-main" }, h("strong", { text: file.path.split("/").pop() ?? file.path }), h("span", { class: `setting-meta${file.pending ? " owner-dirty" : ""}`, text: `${file.path.split("/").slice(1, -1).join("/")} · ${sizeLabel(file.size)}${file.pending ? " · sin publicar" : ""}` })),
      h("div", { class: "setting-actions" }, button("Quitar", "danger", () => {
        const full = `servers/${id}/${file.path}`;
        if (file.pending) uploads.delete(full); else removed.add(full);
        drawFiles();
      })));
    fileRows.replaceChildren(...FILE_GROUPS.flatMap(fileGroup => {
      const inGroup = rows.filter(file => file.path.startsWith(`${fileGroup.prefix}/`));
      if (!inGroup.length) return [];
      return [h("div", { class: "setting-subhead", text: fileGroup.label, title: fileGroup.help }), ...inGroup.map(fileRow)];
    }));
    if (!fileRows.childElementCount) fileRows.append(h("div", { class: "setting-row setting-empty", text: "Todavía no subiste archivos." }));
    refreshBar();
  };
  drawFiles();
  const files = group("Archivos propios", null, h("div", { class: "setting-row" }, target, filePicker("", true, async picked => {
    for (const file of picked) {
      if (file.size > 50 * 1024 * 1024) { hooks.notice(`${file.name} supera 50 MB.`, "error"); continue; }
      const path = `servers/${id}/${target.value}/${safeFileName(file.name)}`;
      uploads.set(path, { path, contentBase64: await readBase64(file), size: file.size });
    }
    drawFiles();
  }, "Subir archivos", "primary")), fileRows);

  // Vista de la tarjeta tal como sale en Inicio: se actualiza con cada cambio.
  const card = h("article", { class: "network-server owner-server-card" });
  const drawCard = () => {
    // Todos los servidores usan el color de la red.
    const accent = network?.branding?.accent;
    if (accent) card.style.setProperty("--server-accent", accent); else card.style.removeProperty("--server-accent");
    const logo = serverBrandingPreview(id, config, "logo");
    const icon = h("div", { class: "network-server-icon" }, logo ? h("img", { src: logo, alt: "" }) : (config.name || "?").slice(0, 1).toUpperCase());
    card.replaceChildren(icon,
      h("div", { class: "network-server-copy" },
        h("strong", { text: config.name || "Nombre del servidor" }),
        h("small", { text: `${config.address || "play.miservidor.net"} · Minecraft ${config.minecraft || "?"}` }),
        config.description ? h("p", { text: config.description }) : null,
        h("small", { class: "network-server-state", text: "En línea · 12/100 jugadores" })),
      h("div", { class: "network-server-actions" },
        config.mapUrl ? h("button", { class: "secondary", type: "button", text: "Mapa", tabIndex: -1 }) : null,
        h("button", { class: "primary", type: "button", text: "Jugar", tabIndex: -1 })));
  };
  const backgroundThumb = h("div", { class: "owner-thumb" });
  const drawThumb = () => {
    const background = serverBrandingPreview(id, config, "background");
    backgroundThumb.replaceChildren(...(background ? [h("img", { src: background, alt: "" })] : []));
    backgroundThumb.hidden = !background;
  };
  const mediaRow = (key: "logo" | "background", label: string, help: string) => {
    const name = h("span", { class: "setting-value", text: config.branding?.[key] ? String(config.branding[key]).split("/").pop()! : "Sin imagen" });
    const preview = button("Vista previa", "secondary", () => {
      const target = key === "logo" ? card : backgroundThumb;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.classList.remove("owner-spot");
      void target.offsetWidth;
      target.classList.add("owner-spot");
    }, { title: key === "logo" ? "Ver cómo queda en la tarjeta del servidor" : "Ver el fondo elegido" });
    preview.hidden = !config.branding?.[key];
    const picker = filePicker("image/png,image/jpeg,image/webp", false, async picked => {
      const file = picked[0]; if (!file) return;
      if (!/\.(png|jpe?g|webp)$/i.test(file.name)) return hooks.notice("Usa una imagen PNG, JPG o WebP.", "error");
      if (file.size > 2 * 1024 * 1024) return hooks.notice("La imagen supera 2 MB.", "error");
      const fileName = brandingName(key, file.name);
      const path = `servers/${id}/branding/${fileName}`;
      uploads.set(path, { path, contentBase64: await readBase64(file), size: file.size });
      config.branding![key] = `branding/${fileName}`;
      name.textContent = fileName;
      preview.hidden = false;
      pickerButton.textContent = "Cambiar";
      drawCard(); drawThumb(); refreshBar();
    }, config.branding?.[key] ? "Cambiar" : "Subir");
    picker.title = help;
    const pickerButton = picker.querySelector("button")!;
    return h("div", { class: "setting-row owner-media-actions" }, h("div", { class: "setting-main" }, h("strong", { text: label })), h("div", { class: "setting-actions" }, name, preview, picker));
  };
  const look = group("Apariencia", null,
    mediaRow("logo", "Logo", "PNG, JPG o WebP, hasta 2 MB. Mejor cuadrado"),
    mediaRow("background", "Fondo", "PNG, JPG o WebP, hasta 2 MB"),
    h("div", { class: "setting-block owner-look-preview" }, card, backgroundThumb));
  drawCard(); drawThumb();

  const newsCard = group("Noticias del servidor",
    button("Añadir noticia", "secondary", () => { config.news = [{ title: "Nueva noticia", body: "", date: new Date().toISOString().slice(0, 10) }, ...(config.news ?? [])].slice(0, 20); renderEditor(); }),
    newsEditor(config.news, renderEditor));

  const danger = group("Zona de peligro", null, row("Eliminar servidor",
    button("Eliminar", "danger", async () => {
      if (!(await confirmAction(`¿Quitar ${config.name || "este servidor"} de tu red? Se aplica al publicar.`, "Quitar", true))) return;
      if (original?.servers.some(item => item.id === id)) deleted.add(id);
      for (const path of [...uploads.keys()]) if (path.startsWith(`servers/${id}/`)) uploads.delete(path);
      for (const path of [...removed]) if (path.startsWith(`servers/${id}/`)) removed.delete(path);
      servers.delete(id);
      editing = null;
      render();
    })));

  // Una sola columna de grupos, como Ajustes y Tu red.
  const columns = h("div", { class: "settings-list owner-list-view" }, general, look, memory, mods, files, newsCard, ...(unsaved ? [] : [danger]));
  const editor = h("div", { class: "owner-editor" }, back, heading, columns, editorBar);
  // Los campos cambian config directamente; tras cada edición se recalcula el aviso.
  for (const type of ["input", "change"]) editor.addEventListener(type, () => setTimeout(refreshBar));
  editor.addEventListener("click", () => setTimeout(() => refreshBar(false)));
  refreshBar();
  parkCover(false);
  root.replaceChildren(editor);
}

// ── Publicar ───────────────────────────────────────────────────────────────
function openPublishDialog() {
  const list = changes();
  if (!list.length) return;
  el("#owner-publish-summary").replaceChildren(...list.map(item => h("div", {}, h("b", { text: item }))));
  el("#owner-publish-body").hidden = false;
  el("#owner-publish-progress").hidden = true;
  el<HTMLButtonElement>("#owner-publish-confirm").hidden = false;
  el<HTMLButtonElement>("#owner-publish-confirm").disabled = false;
  el<HTMLButtonElement>("#owner-publish-cancel").textContent = "Cancelar";
  el<HTMLButtonElement>("#owner-publish-github").hidden = true;
  el<HTMLDialogElement>("#owner-publish-dialog").showModal();
}

function setStep(index: number, state: "done" | "run" | "todo" | "fail") {
  const step = document.querySelectorAll<HTMLElement>("#owner-publish-progress li")[index];
  if (step) step.dataset.state = state;
}

async function publish() {
  if (!original || !network) return;
  const list = changes();
  const confirm = el<HTMLButtonElement>("#owner-publish-confirm");
  confirm.disabled = true;
  el("#owner-publish-body").hidden = true;
  el("#owner-publish-progress").hidden = false;
  el("#owner-publish-message").textContent = "Guardando tus cambios en GitHub…";
  setStep(0, "run"); setStep(1, "todo"); setStep(2, "todo");
  const referenced = new Set<string>();
  if (network.branding?.logo) referenced.add(String(network.branding.logo));
  if (network.branding?.background) referenced.add(String(network.branding.background));
  for (const [id, server] of servers) for (const key of ["logo", "background"] as const) if (server.config.branding?.[key]) referenced.add(`servers/${id}/${server.config.branding[key]}`);
  const finalUploads = [...uploads.values()].filter(upload => !isBranding(upload.path) || referenced.has(upload.path));
  try {
    const result = await invoke<{ commitSha: string; commitUrl: string | null }>("owner_publish", {
      request: {
        baseSha: original.baseSha,
        network,
        servers: [...servers.values()].map(server => ({ id: server.id, config: server.config })),
        deletedServers: [...deleted],
        uploads: finalUploads.map(upload => ({ path: upload.path, contentBase64: upload.contentBase64 })),
        removedFiles: [...removed],
        message: list.slice(0, 3).join("; ").slice(0, 190) || "Cambios desde el panel de owner",
      },
    });
    setStep(0, "done"); setStep(1, "run");
    el("#owner-publish-message").textContent = "La Action está firmando y subiendo los archivos. Puedes seguir usando el launcher.";
    confirm.hidden = true;
    el<HTMLButtonElement>("#owner-publish-cancel").textContent = "Cerrar";
    original = null;
    void followRun(result.commitSha);
  } catch (error) {
    setStep(0, "fail");
    el("#owner-publish-message").textContent = String(error);
    confirm.hidden = true;
    el<HTMLButtonElement>("#owner-publish-cancel").textContent = "Cerrar";
  }
}

async function followRun(sha: string) {
  const github = el<HTMLButtonElement>("#owner-publish-github");
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    let run: OwnerRun | null = null;
    try { run = await invoke<OwnerRun | null>("owner_publish_status", { commitSha: sha }); } catch { continue; }
    if (!run) continue;
    github.hidden = !run.url;
    github.onclick = () => openGitHub(run!.url);
    if (run.status !== "completed") continue;
    if (run.conclusion === "success") {
      setStep(1, "done"); setStep(2, "done");
      el("#owner-publish-message").textContent = "Listo. Tus jugadores reciben los cambios la próxima vez que pulsen Jugar.";
      hooks.toast("Tu red quedó publicada.");
    } else {
      setStep(1, "fail");
      el("#owner-publish-message").textContent = "La Action falló y no publicó nada: tus jugadores siguen con la versión anterior. Revisa el detalle en GitHub.";
      hooks.notice("La publicación de tu red falló. Abre el detalle en GitHub desde el panel de owner.", "error");
    }
    void loadOwnerPanel(true);
    return;
  }
  el("#owner-publish-message").textContent = "La Action sigue en curso. Revisa su estado en GitHub.";
  void loadOwnerPanel(true);
}

export async function setupOwner(options: Hooks) {
  hooks = options;
  el("#owner-connect").addEventListener("click", () => status.connected ? hooks.openView("owner") : openTokenDialog());
  el("#owner-token-open").addEventListener("click", () => void openUrl(GITHUB_TOKEN_PAGE));
  el("#owner-token-submit").addEventListener("click", () => void connect());
  el("#owner-token-cancel").addEventListener("click", () => el<HTMLDialogElement>("#owner-token-dialog").close());
  el("#owner-publish-confirm").addEventListener("click", () => void publish());
  el("#owner-publish-cancel").addEventListener("click", () => el<HTMLDialogElement>("#owner-publish-dialog").close());
  await refreshStatus();
  if (document.querySelector(".view.active")?.getAttribute("data-view-panel") === "owner") void loadOwnerPanel();
}
