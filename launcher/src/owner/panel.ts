// Vista principal de «Tu red»: carga, borrador, cambios pendientes y noticias.

import { invoke } from "@tauri-apps/api/core";
import { S } from "./state";
import { brandingName, isBranding, previewHome } from "./branding";
import { disconnect, openGitHub, openTokenDialog } from "./connection";
import { discordEditor } from "./discord";
import { newServer, openEditor, renderEditor } from "./editor";
import { openPublishDialog } from "./publish";
import type { News, OwnerNetwork } from "./types";
import { button, clone, colorPicker, el, field, filePicker, group, h, input, kicker, readBase64, row, same, titleBlock } from "./ui";

// ── Carga y borrador ───────────────────────────────────────────────────────
export function resetDraft() {
  S.deleted = new Set(); S.uploads = new Map(); S.removed = new Set(); S.editing = null;
}

// La portada es de este equipo, no del servidor: en el editor se oculta para
// no mezclarla con la apariencia que verán los jugadores.
export function parkCover(visible = true) {
  S.coverCard ??= document.querySelector<HTMLElement>(".owner-cover");
  if (!S.coverCard) return;
  el("#owner-root").before(S.coverCard);
  S.coverCard.hidden = !visible;
}

export function setOwnerRoot(...children: Node[]) {
  parkCover();
  el("#owner-root").replaceChildren(...children);
}

export async function loadOwnerPanel(force = false) {
  if (!S.status.connected) { renderDisconnected(); return; }
  if (S.publishing) { showPublishing(); return; }
  if (S.original && !force) { render(); return; }
  if (S.loading) return;
  S.loading = true;
  setOwnerRoot(h("p", { class: "muted-copy", text: "Leyendo tu red desde GitHub…" }));
  try {
    S.original = await invoke<OwnerNetwork>("owner_load");
    S.network = clone(S.original.network);
    S.network.branding ??= {};
    S.network.news ??= [];
    S.servers = new Map(S.original.servers.map(server => [server.id, clone(server)]));
    resetDraft();
    render();
  } catch (error) {
    setOwnerRoot(h("article", { class: "panel" }, titleBlock("OWNER", "No se pudo leer tu red"), h("p", { class: "muted-copy", text: String(error) }), button("Reintentar", "secondary", () => void loadOwnerPanel(true))));
  } finally {
    S.loading = false;
  }
}

export function renderDisconnected() {
  setOwnerRoot(h("article", { class: "panel settings-row" },
    h("div", {}, kicker("OWNER"), h("h3", { text: "Conecta tu GitHub" })),
    button("Conectar GitHub", "primary", openTokenDialog)));
}

export function changes(): string[] {
  if (!S.original || !S.network) return [];
  const list: string[] = [];
  const before = S.original.network;
  if ((before.name ?? "") !== S.network.name) list.push(`Red: nombre "${S.network.name}"`);
  if (!same(before.branding ?? {}, S.network.branding ?? {})) list.push("Red: color, logo o fondo");
  if (!same(before.news ?? [], S.network.news ?? [])) list.push("Red: noticias actualizadas");
  if (!same(before.discord ?? null, S.network.discord ?? null)) list.push("Red: Discord (invitación o botones)");
  if ((before.primaryServer ?? "") !== (S.network.primaryServer ?? "")) list.push(`Red: servidor principal «${S.servers.get(S.network.primaryServer ?? "")?.config.name ?? primaryServerId()}»`);
  for (const [id, server] of S.servers) {
    const prev = S.original.servers.find(item => item.id === id);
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
  for (const id of S.deleted) list.push(`${S.original.servers.find(item => item.id === id)?.config.name ?? id}: servidor eliminado`);
  const added = [...S.uploads.values()].filter(upload => !isBranding(upload.path));
  if (added.length) list.push(`${added.length} archivo(s) propio(s) subido(s)`);
  if (S.removed.size) list.push(`${S.removed.size} archivo(s) propio(s) quitado(s)`);
  return list;
}

// PLAY entra a este servidor. Si el owner no marcó ninguno, el launcher usa
// el primero por identificador, igual que el orden del índice publicado.
export function primaryServerId(): string {
  const marked = S.network?.primaryServer;
  if (marked && S.servers.has(marked)) return marked;
  return [...S.servers.keys()].sort()[0] ?? "";
}

// El que ya usan los jugadores: el que recibe este launcher y, si no se sabe,
// el guardado en GitHub (que puede no haberse llegado a publicar).
function publishedPrimaryId(): string {
  const live = S.hooks.livePrimary();
  if (live && S.original?.servers.some(server => server.id === live)) return live;
  const ids = (S.original?.servers ?? []).map(server => server.id);
  const marked = S.original?.network.primaryServer;
  return marked && ids.includes(marked) ? marked : ids.sort()[0] ?? "";
}

// Mientras GitHub publica no se puede editar: el borrador se vuelve a leer al
// terminar.
export function showPublishing() {
  setOwnerRoot(h("article", { class: "panel owner-publishing", role: "status" },
    h("span", { class: "owner-spinner", "aria-hidden": "true" }),
    h("div", {}, kicker(`PUBLICANDO · PASO ${S.progress.step} DE 3`), h("h3", { text: S.progress.action }),
      h("ul", { class: "owner-publishing-list" }, ...S.progress.changes.map(text => h("li", { text }))),
      h("p", { class: "muted-copy", text: "Puedes seguir usando el launcher: te avisamos al terminar." }))));
}

// ── Vista principal ────────────────────────────────────────────────────────
export function render() {
  if (S.editing) { renderEditor(); return; }
  if (!S.original || !S.network) return;
  const pending = changes();
  const root = el("#owner-root");
  const heading = h("div", { class: "library-heading" },
    h("div", {}, kicker("OWNER"), h("h2", { text: "Tu red" })),
    h("div", { class: "actions owner-actions" },
      pending.length ? h("span", { class: "state-pill owner-pending", text: `${pending.length} cambio${pending.length === 1 ? "" : "s"} sin publicar` }) : null,
      button("Publicar cambios", "primary", openPublishDialog, { disabled: !pending.length })));

  const net = S.network;
  net.branding ??= {};
  const brandingInfo = (key: "logo" | "background") => net.branding?.[key] ? String(net.branding[key]).split("/").pop()! : "Sin imagen";
  // El logo es una imagen fija; el fondo también acepta GIF, WebP animado y video corto.
  const imagePicker = (key: "logo" | "background") => filePicker(key === "logo" ? "image/png,image/jpeg,image/webp" : "image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm", false, async files => {
    const file = files[0]; if (!file) return;
    const video = /\.(mp4|webm)$/i.test(file.name);
    if (key === "logo" && !/\.(png|jpe?g|webp)$/i.test(file.name)) return S.hooks.notice("El logo debe ser PNG, JPG o WebP.", "error");
    if (key === "background" && !video && !/\.(png|jpe?g|webp|gif)$/i.test(file.name)) return S.hooks.notice("El fondo debe ser PNG, JPG, WebP, GIF, MP4 o WebM.", "error");
    if (video && file.size > 10 * 1024 * 1024) return S.hooks.notice("El video supera 10 MB.", "error");
    if (!video && file.size > 2 * 1024 * 1024) return S.hooks.notice("La imagen supera 2 MB.", "error");
    const name = brandingName(key, file.name);
    S.uploads.set(`branding/${name}`, { path: `branding/${name}`, contentBase64: await readBase64(file), size: file.size });
    net.branding![key] = `branding/${name}`;
    render();
    S.hooks.toast(`${key === "logo" ? "Logo" : "Fondo"} cambiado. Falta publicar.`);
  }, net.branding?.[key] ? "Cambiar" : "Subir");
  const color = colorPicker(net.branding.accent, "#f5b942", value => {
    if (value) net.branding!.accent = value; else delete net.branding!.accent;
    render();
    S.hooks.toast(value ? `Color cambiado a ${value}. Falta publicar.` : "Color quitado. Falta publicar.");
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
  const primary = primaryServerId();
  const published = publishedPrimaryId();
  const primarySaved = (S.original.network.primaryServer ?? "") === (net.primaryServer ?? "");
  for (const [id, server] of S.servers) {
    const prev = S.original.servers.find(item => item.id === id);
    const dirty = !prev || !same(prev.config, server.config) || [...S.uploads.keys(), ...S.removed].some(path => path.startsWith(`servers/${id}/`));
    serverRows.push(h("div", { class: "setting-row" },
      h("div", { class: "setting-main" }, h("strong", { text: server.config.name || id }),
        h("span", { class: `setting-meta${dirty ? " owner-dirty" : ""}`, text: `${server.config.address || "sin dirección"} · ${server.config.minecraft} · ${(server.config.modrinth ?? []).length} mods${dirty ? " · sin publicar" : ""}` })),
      id === primary && id === published ? h("span", { class: "state-pill good", text: "Principal", title: "PLAY entra a este servidor" }) : null,
      id === primary && id !== published ? h("span", { class: "state-pill owner-pending-primary", text: primarySaved ? "Principal · no publicado" : "Principal al publicar", title: primarySaved ? "Está guardado en GitHub, pero la publicación no terminó. Revísala en «Publicación»" : "Tus jugadores lo verán cuando publiques" }) : null,
      id !== primary && id === published ? h("span", { class: "state-pill", text: "Principal ahora", title: "Es el que ven tus jugadores hasta que publiques" }) : null,
      // Pide publicar enseguida: sin publicar, nadie ve el cambio.
      id === primary ? null : button("Hacer principal", "secondary", () => { net.primaryServer = id; render(); S.hooks.toast(id === published ? `${server.config.name || id} sigue como principal.` : `${server.config.name || id} será el principal cuando publiques.`); if (changes().length) openPublishDialog(); }, { title: "PLAY entrará a este servidor" }),
      button("Editar", "secondary", () => openEditor(id))));
  }
  if (!serverRows.length) serverRows.push(h("div", { class: "setting-row setting-empty", text: "Todavía no tienes servidores." }));
  const serversCard = group("Servidores", button("Añadir servidor", "secondary", newServer),
    h("div", { class: "setting-row" }, h("p", { class: "setting-status", text: "PLAY lleva a tus jugadores al servidor principal. Las noticias de la red y las de ese servidor aparecen en Noticias." })),
    ...serverRows);

  const newsCard = group("Noticias",
    button("Añadir noticia", "secondary", () => { net.news = [{ title: "Nueva noticia", body: "", date: new Date().toISOString().slice(0, 10) }, ...(net.news ?? [])].slice(0, 20); render(); S.hooks.toast("Noticia añadida. Escríbela y publica."); }),
    newsEditor(net.news ??= [], render));

  const run = S.original.lastRun;
  const runLabel = !run ? "Sin publicaciones todavía" : run.status !== "completed" ? "En curso" : run.conclusion === "success" ? "Correcta" : "Falló";
  const publishCard = group("Publicación", null,
    row(run?.createdAt ? `Última: ${new Date(run.createdAt).toLocaleString()}` : "Todavía no publicaste",
      run ? h("span", { class: `state-pill${run.conclusion === "success" ? " good" : ""}`, text: runLabel }) : null,
      run?.url ? button("Ver en GitHub", "secondary", () => openGitHub(run.url)) : null),
    row(`GitHub · ${S.status.login ?? ""}`, button("Desconectar", "secondary", () => void disconnect())));

  S.coverCard ??= document.querySelector<HTMLElement>(".owner-cover");
  if (S.coverCard) S.coverCard.hidden = false;
  const list = h("div", { class: "settings-list owner-list-view" }, red, discordCard, serversCard, newsCard, ...(S.coverCard ? [S.coverCard] : []), publishCard);
  root.replaceChildren(heading, list);
}

export function refreshPending() {
  const pending = changes().length;
  const pill = document.querySelector<HTMLElement>(".owner-pending");
  const publish = document.querySelector<HTMLButtonElement>(".owner-actions .primary");
  if (publish) publish.disabled = !pending;
  if (pill) pill.textContent = `${pending} cambio${pending === 1 ? "" : "s"} sin publicar`;
  else if (pending && !S.editing) render();
}

export function newsEditor(news: News[], rerender: () => void) {
  const list = h("div", { class: "owner-news-list" });
  news.forEach((item, index) => {
    list.append(h("div", { class: "owner-news" },
      h("div", { class: "owner-grid" },
        field("Título", input(item.title, value => { item.title = value; refreshPending(); }, { maxLength: 120 })),
        field("Fecha", input(item.date, value => { item.date = value; refreshPending(); }, { maxLength: 32, placeholder: "2026-12-13" }))),
      field("Texto", (() => { const area = h("textarea", { rows: 3, maxLength: 2000, value: item.body }) as HTMLTextAreaElement; area.addEventListener("input", () => { item.body = area.value; refreshPending(); }); return area; })()),
      h("div", { class: "account-actions" }, button("Quitar", "danger", () => { news.splice(index, 1); rerender(); S.hooks.toast("Noticia quitada. Falta publicar."); }))));
  });
  if (!news.length) list.append(h("div", { class: "setting-row setting-empty", text: "Sin noticias." }));
  return list;
}
