// Vista principal de «Tu red»: carga, borrador, cambios pendientes y noticias.

import { invoke } from "@tauri-apps/api/core";
import { S } from "./state";
import { brandingName, isBranding, previewHome } from "./branding";
import { GitBranch, History, Server, type IconNode } from "lucide";
import { disconnect, openGitHub, openTokenDialog } from "./connection";
import { discordEditor } from "./discord";
import { newServer, openEditor, renderEditor } from "./editor";
import { openPublishDialog } from "./publish";
import type { News, OwnerNetwork } from "./types";
import { button, clone, colorPicker, el, field, filePicker, group, h, input, kicker, readBase64, row, rowIcon, same, split, titleBlock } from "./ui";

// ── Carga y borrador ───────────────────────────────────────────────────────
export function resetDraft() {
  S.deleted = new Set(); S.uploads = new Map(); S.removed = new Set(); S.editing = null;
}

export function setOwnerRoot(...children: Node[]) {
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
  if (!document.querySelector(".owner-publishing")) setOwnerRoot(h("article", { class: "panel owner-publishing" },
    h("span", { class: "owner-spinner", "aria-hidden": "true" }),
    h("div", { class: "owner-publishing-body" }, h("span", { class: "panel-kicker", "data-publish": "step" }), h("h3", { role: "status", "data-publish": "action" }),
      h("div", { class: "owner-bar", role: "progressbar", "aria-label": "Avance de la publicación", "aria-valuemin": "0", "aria-valuemax": "100" }, h("span", {})),
      h("p", { class: "muted-copy", "data-publish": "percent" }),
      h("ul", { class: "owner-publishing-list" }, ...S.progress.changes.map(text => h("li", { text }))),
      h("p", { class: "muted-copy", text: "Puedes seguir usando el launcher: te avisamos al terminar." }))));
  paintProgress();
}

// La misma barra se ve en la ventana de publicar y en el panel.
export function paintProgress() {
  const { step, action, percent, seconds } = S.progress;
  const time = seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  const texts: Record<string, string> = { step: `PUBLICANDO · PASO ${step} DE 3`, action, percent: `${percent} % · ${time}` };
  // Solo lo que cambió, para que el lector de pantalla no repita la acción.
  document.querySelectorAll<HTMLElement>("[data-publish]").forEach(node => { const text = texts[node.dataset.publish!]; if (node.textContent !== text) node.textContent = text; });
  document.querySelectorAll<HTMLElement>(".owner-bar").forEach(bar => {
    bar.setAttribute("aria-valuenow", String(percent));
    bar.dataset.state = percent === 100 ? "done" : S.publishing ? "run" : "fail";
    (bar.firstElementChild as HTMLElement).style.width = `${percent}%`;
  });
}

// ── Vista principal ────────────────────────────────────────────────────────
export function render() {
  if (S.editing) { renderEditor(); return; }
  if (!S.original || !S.network) return;
  const root = el("#owner-root");
  const heading = h("div", { class: "library-heading" },
    h("div", {}, kicker("OWNER"), h("h2", { text: "Tu red" })),
    h("div", { class: "actions owner-actions" },
      h("span", { class: "state-pill owner-pending", hidden: true }),
      button("Publicar cambios", "primary", openPublishDialog, { disabled: true })));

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
    mediaRow("background", "Fondo de Inicio", "PNG, JPG, WebP o GIF hasta 2 MB; MP4 o WebM hasta 10 MB"));

  const discordCard = discordEditor(net);

  const serverRows: Node[] = [];
  const primary = primaryServerId();
  const published = publishedPrimaryId();
  const primarySaved = (S.original.network.primaryServer ?? "") === (net.primaryServer ?? "");
  for (const [id, server] of S.servers) {
    const prev = S.original.servers.find(item => item.id === id);
    const dirty = !prev || !same(prev.config, server.config) || [...S.uploads.keys(), ...S.removed].some(path => path.startsWith(`servers/${id}/`));
    serverRows.push(h("div", { class: `setting-row${id === published ? " is-on" : ""}` }, rowIcon(Server),
      h("div", { class: "setting-main" }, h("strong", { text: server.config.name || id }),
        h("span", { class: `setting-meta${dirty ? " owner-dirty" : ""}`, text: `${server.config.address || "sin dirección"} · ${server.config.minecraft} · ${(server.config.modrinth ?? []).length} mods${dirty ? " · sin publicar" : ""}` })),
      id === primary && id === published ? h("span", { class: "state-pill good", text: "Principal", title: "PLAY entra a este servidor" }) : null,
      id === primary && id !== published ? h("span", { class: "state-pill owner-pending-primary", text: primarySaved ? "Principal · no publicado" : "Principal al publicar", title: primarySaved ? "Está guardado en GitHub, pero la publicación no terminó. Revísala en «Estado»" : "Tus jugadores lo verán cuando publiques" }) : null,
      id !== primary && id === published ? h("span", { class: "state-pill", text: "Principal ahora", title: "Es el que ven tus jugadores hasta que publiques" }) : null,
      // Pide publicar enseguida: sin publicar, nadie ve el cambio.
      id === primary ? null : button("Hacer principal", "secondary", () => { net.primaryServer = id; render(); S.hooks.toast(id === published ? `${server.config.name || id} sigue como principal.` : `${server.config.name || id} será el principal cuando publiques.`); if (changes().length) openPublishDialog(); }, { title: "PLAY entrará a este servidor" }),
      button("Editar", "secondary", () => openEditor(id))));
  }
  if (!serverRows.length) serverRows.push(h("div", { class: "setting-row setting-empty", text: "Todavía no tienes servidores." }));
  const serversCard = group("Servidores", button("Añadir servidor", "secondary", newServer),
    ...serverRows);

  const newsCard = group("Noticias",
    button("Añadir noticia", "secondary", () => { net.news = [{ title: "Nueva noticia", body: "", date: new Date().toISOString().slice(0, 10) }, ...(net.news ?? [])].slice(0, 20); render(); S.hooks.toast("Noticia añadida. Escríbela y publica."); }),
    newsEditor(net.news ??= [], render));

  // Columna de información: qué ven ahora los jugadores y cómo fue la última publicación.
  const info = (icon: IconNode, tone: string, label: string, detail: string, ...controls: (Node | null)[]) => h("div", { class: `setting-row ${tone}` }, rowIcon(icon),
    h("div", { class: "setting-main" }, h("strong", { text: label }), h("small", { text: detail })), ...controls);
  const run = S.original.lastRun;
  const failed = run?.status === "completed" && run.conclusion !== "success";
  const runLabel = !run ? "Sin publicaciones" : run.status !== "completed" ? "Publicación en curso" : failed ? "La publicación falló" : "Publicación correcta";
  const liveServer = S.original.servers.find(server => server.id === published);
  const statusCard = group("Estado", null,
    info(Server, liveServer ? "is-on" : "", liveServer ? liveServer.config.name || liveServer.id : "Sin servidor", liveServer ? "PLAY entra aquí" : "Añade uno y publica"),
    info(History, run?.conclusion === "success" ? "is-on" : failed ? "is-bad" : "", runLabel, run?.createdAt ? new Date(run.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Todavía no publicaste",
      failed && run?.url ? button("Ver", "secondary", () => openGitHub(run.url), { title: "Ver el error en GitHub" }) : null),
    info(GitBranch, "", S.status.login ?? "GitHub", "Cuenta de GitHub", button("Salir", "secondary", () => void disconnect(), { title: "Desconectar GitHub" })));
  const pendingCard = group("Sin publicar", null, h("ul", { class: "owner-pending-list" }));
  pendingCard.classList.add("owner-pending-card");

  root.replaceChildren(heading, split([serversCard, red, discordCard, newsCard], [statusCard, pendingCard]));
  refreshPending();
}

// Actualiza los avisos en su sitio, sin redibujar: así no se pierde el cursor al escribir.
export function refreshPending() {
  if (S.editing) return;
  const pending = changes();
  const pill = document.querySelector<HTMLElement>(".owner-pending");
  const publish = document.querySelector<HTMLButtonElement>(".owner-actions .primary");
  const card = document.querySelector<HTMLElement>(".owner-pending-card");
  if (publish) publish.disabled = !pending.length;
  if (pill) {
    pill.hidden = !pending.length;
    pill.textContent = `${pending.length} cambio${pending.length === 1 ? "" : "s"} sin publicar`;
  }
  if (card) {
    card.hidden = !pending.length;
    card.querySelector("ul")!.replaceChildren(...pending.map(text => h("li", { text })));
  }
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
