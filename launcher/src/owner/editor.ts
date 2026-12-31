// Editor de un servidor de la red: datos, mods, archivos propios y validación.

import { invoke } from "@tauri-apps/api/core";
import { Lock, Puzzle } from "lucide";
import { confirmAction } from "../dialogs";
import { S } from "./state";
import { brandingName, safeFileName, serverBrandingPreview } from "./branding";
import { titleEditor } from "./title";
import { newsEditor, parkCover, render } from "./panel";
import type { GameVersion, LoaderVersion, ModProject, ModVersion, ModrinthHit, PingStatus, ServerConfig } from "./types";
import { button, el, filePicker, group, h, input, kicker, modIcon, modInfo, modInfoAsked, readBase64, row, setGrid, sizeLabel, statusRow, switchTile } from "./ui";

export const SERVER_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

// Clave temporal de un servidor nuevo sin guardar: no es un identificador válido, nunca se publica.
export const NEW_KEY = "_nuevo";

// Archivos propios: "files/" se mantiene siempre igual que lo publicado;
// "defaults/" se copia una vez y luego respeta los cambios del jugador.
export const FILE_GROUPS: { prefix: string; label: string; help: string; folders: string[] }[] = [
  { prefix: "files", label: "Siempre igual", help: "Se instala tal cual y se repone si el jugador lo cambia o lo borra.", folders: ["mods", "config", "resourcepacks", "shaderpacks"] },
  { prefix: "defaults", label: "Solo la primera vez", help: "Se copia si el jugador no lo tiene; después respeta sus cambios.", folders: ["config", "resourcepacks", "shaderpacks"] },
];

// ── Editor de servidor ─────────────────────────────────────────────────────
export function newServer() {
  const template: ServerConfig = {
    name: "", description: "", address: "", minecraft: "1.21.11",
    loader: { type: "fabric", version: [...S.servers.values()][0]?.config.loader?.version ?? "0.19.3" },
    memory: { recommendedMb: 6144, minimumMb: 4096 },
    includeAureusMod: true, exclusiveMods: true,
    modrinth: [{ project: "fabric-api", version: "latest" }],
    branding: { accent: null, logo: null, background: null }, news: [],
  };
  S.editing = { id: NEW_KEY, snapshot: JSON.stringify(template), isNew: true, uploads: new Map(S.uploads), removed: new Set(S.removed) };
  S.servers.set(NEW_KEY, { id: NEW_KEY, config: template, files: [], isNew: true });
  render();
}

export function openEditor(id: string) {
  const server = S.servers.get(id);
  if (!server) return;
  S.editing = { id, snapshot: JSON.stringify(server.config), isNew: Boolean(server.isNew), uploads: new Map(S.uploads), removed: new Set(S.removed) };
  render();
}

export function closeEditor() {
  if (!S.editing) return;
  // Cancelar deshace todo lo hecho en el editor, archivos incluidos.
  S.uploads = S.editing.uploads;
  S.removed = S.editing.removed;
  if (S.editing.id === NEW_KEY) S.servers.delete(NEW_KEY);
  else S.servers.get(S.editing.id)!.config = JSON.parse(S.editing.snapshot);
  S.editing = null;
  render();
}

export function validMapUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return value.length <= 300 && (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}

export function validateServer(id: string, config: ServerConfig): string | null {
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
export function editorProblem(message: string) {
  S.hooks.notice(message, "error");
  const bar = document.querySelector<HTMLElement>(".owner-editor-bar");
  const state = bar?.querySelector<HTMLElement>(".owner-editor-state");
  if (!bar || !state) return;
  state.textContent = message;
  bar.classList.add("error");
}

export function saveEditor(idInput: HTMLInputElement | null) {
  if (!S.editing) return;
  const server = S.servers.get(S.editing.id)!;
  let id = S.editing.id;
  if (S.editing.id === NEW_KEY && idInput) {
    id = idInput.value.trim();
    if (S.servers.has(id) || S.deleted.has(id)) return editorProblem(`Ya existe un servidor con el identificador «${id}». Usa otro.`);
  }
  const problem = validateServer(id, server.config);
  if (problem) return editorProblem(problem);
  if (id !== S.editing.id) {
    S.servers.delete(S.editing.id);
    server.id = id;
    for (const [path, upload] of [...S.uploads]) {
      if (path.startsWith(`servers/${S.editing.id}/`)) {
        S.uploads.delete(path);
        const moved = path.replace(`servers/${S.editing.id}/`, `servers/${id}/`);
        S.uploads.set(moved, { ...upload, path: moved });
      }
    }
    S.servers.set(id, server);
  }
  S.editing = null;
  S.hooks.notice(`${server.config.name} queda guardado aquí. Publica para que llegue a tus jugadores.`, "success");
  render();
}

export function renderEditor() {
  if (!S.editing) return;
  const server = S.servers.get(S.editing.id)!;
  const config = server.config;
  config.branding ??= {};
  config.memory ??= { recommendedMb: 6144, minimumMb: 4096 };
  config.modrinth ??= [];
  config.news ??= [];
  // Base para el aviso de cambios, ya con los valores por defecto puestos.
  S.editing.baseline ??= JSON.stringify(config);
  const id = S.editing.id;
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
  const snapshotUploads = S.editing.uploads;
  const snapshotRemoved = S.editing.removed;
  const refreshBar = (clearError = true) => {
    if (!S.editing) return;
    // Un error al guardar se queda hasta que se vuelve a editar algo.
    if (!clearError && editorBar.classList.contains("error")) return;
    const filesChanged = S.uploads.size !== snapshotUploads.size || S.removed.size !== snapshotRemoved.size
      || [...S.uploads].some(([path, upload]) => snapshotUploads.get(path) !== upload)
      || [...S.removed].some(path => !snapshotRemoved.has(path));
    const dirty = unsaved || filesChanged || JSON.stringify(config) !== S.editing.baseline;
    dirtyText.textContent = unsaved ? "Servidor nuevo · sin guardar" : dirty ? "Cambios sin guardar" : "Sin cambios";
    editorBar.classList.toggle("dirty", dirty);
    editorBar.classList.remove("error");
  };

  // Probar conexión usa el mismo ping que el estado del servidor en Inicio.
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
      S.gameVersions ??= (await invoke<GameVersion[]>("version_catalog")).filter(item => item.versionType === "release");
      const ids = S.gameVersions.map(item => item.id);
      if (!ids.includes(config.minecraft)) ids.unshift(config.minecraft);
      mcSelect.replaceChildren(...ids.map(version => h("option", { value: version, text: version === "1.21.11" ? `${version} · la del mod de Valiand` : version })));
      mcSelect.value = config.minecraft;
    } catch { /* se queda la versión actual como única opción */ }
  };
  mcSelect.addEventListener("change", () => {
    config.minecraft = mcSelect.value;
    drawCard(); drawMcHint();
    void fillLoaders(true);
    if ((config.modrinth ?? []).some(mod => mod.version !== "latest")) S.hooks.notice("Revisa los mods con versión fijada: puede que no existan para esta versión de Minecraft.", "neutral");
  });
  loaderSelect.addEventListener("change", () => { config.loader.version = loaderSelect.value; loaderHint.textContent = ""; });
  drawMcHint();
  void fillVersions();
  // Un servidor nuevo empieza con el loader estable más reciente.
  void fillLoaders(false, unsaved);

  const textInput = (value: string, oninput: (value: string) => void, props: Record<string, unknown> = {}) =>
    input(value, oninput, { class: "setting-input", ...props });
  const general = group("General", null,
    row("Nombre", textInput(config.name, value => { config.name = value; drawCard(); titleCard.refresh(); }, { maxLength: 48, "aria-label": "Nombre" })),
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
  const titleCard = titleEditor(id, config, () => refreshBar());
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
        } catch (error) { S.hooks.notice(String(error), "error"); pin.disabled = false; }
      });
      const remove = button("Quitar", "danger", () => { config.modrinth!.splice(index, 1); drawMods(); S.hooks.toast(`${modInfo.get(mod.project)?.title ?? mod.project} quitado. Guarda y publica.`); });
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
          S.hooks.toast(`${hit.title} añadido. Guarda y publica.`);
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
    const current = server.files.filter(file => !file.path.startsWith("branding/") && !S.removed.has(`servers/${id}/${file.path}`)).map(file => ({ path: file.path, size: file.size, pending: false }));
    const pending = [...S.uploads.values()].filter(upload => upload.path.startsWith(`servers/${id}/`) && !upload.path.startsWith(`servers/${id}/branding/`)).map(upload => ({ path: upload.path.slice(`servers/${id}/`.length), size: upload.size, pending: true }));
    const rows = [...current.filter(file => !pending.some(p => p.path === file.path)), ...pending];
    const fileRow = (file: (typeof rows)[number]) => h("div", { class: "setting-row" },
      h("div", { class: "setting-main" }, h("strong", { text: file.path.split("/").pop() ?? file.path }), h("span", { class: `setting-meta${file.pending ? " owner-dirty" : ""}`, text: `${file.path.split("/").slice(1, -1).join("/")} · ${sizeLabel(file.size)}${file.pending ? " · sin publicar" : ""}` })),
      h("div", { class: "setting-actions" }, button("Quitar", "danger", () => {
        const full = `servers/${id}/${file.path}`;
        if (file.pending) S.uploads.delete(full); else S.removed.add(full);
        drawFiles();
        S.hooks.toast(`${file.path.split("/").pop()} quitado. Guarda y publica.`);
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
    let added = 0;
    for (const file of picked) {
      if (file.size > 50 * 1024 * 1024) { S.hooks.notice(`${file.name} supera 50 MB.`, "error"); continue; }
      const path = `servers/${id}/${target.value}/${safeFileName(file.name)}`;
      S.uploads.set(path, { path, contentBase64: await readBase64(file), size: file.size });
      added += 1;
    }
    drawFiles();
    if (added) S.hooks.toast(`${added} archivo${added === 1 ? " añadido" : "s añadidos"}. Guarda y publica.`);
  }, "Subir archivos", "primary")), fileRows);

  // Vista de la tarjeta tal como sale en Inicio: se actualiza con cada cambio.
  const card = h("article", { class: "network-server owner-server-card" });
  const drawCard = () => {
    // Todos los servidores usan el color de la red.
    const accent = S.network?.branding?.accent;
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
      if (!/\.(png|jpe?g|webp)$/i.test(file.name)) return S.hooks.notice("Usa una imagen PNG, JPG o WebP.", "error");
      if (file.size > 2 * 1024 * 1024) return S.hooks.notice("La imagen supera 2 MB.", "error");
      const fileName = brandingName(key, file.name);
      const path = `servers/${id}/branding/${fileName}`;
      S.uploads.set(path, { path, contentBase64: await readBase64(file), size: file.size });
      config.branding![key] = `branding/${fileName}`;
      name.textContent = fileName;
      preview.hidden = false;
      pickerButton.textContent = "Cambiar";
      drawCard(); drawThumb(); refreshBar();
      S.hooks.toast(`${key === "logo" ? "Logo" : "Fondo"} cambiado. Guarda y publica.`);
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
    button("Añadir noticia", "secondary", () => { config.news = [{ title: "Nueva noticia", body: "", date: new Date().toISOString().slice(0, 10) }, ...(config.news ?? [])].slice(0, 20); renderEditor(); S.hooks.toast("Noticia añadida. Escríbela, guarda y publica."); }),
    newsEditor(config.news, renderEditor));

  const danger = group("Zona de peligro", null, row("Eliminar servidor",
    button("Eliminar", "danger", async () => {
      if (!(await confirmAction(`¿Quitar ${config.name || "este servidor"} de tu red? Se aplica al publicar.`, "Quitar", true))) return;
      if (S.original?.servers.some(item => item.id === id)) S.deleted.add(id);
      for (const path of [...S.uploads.keys()]) if (path.startsWith(`servers/${id}/`)) S.uploads.delete(path);
      for (const path of [...S.removed]) if (path.startsWith(`servers/${id}/`)) S.removed.delete(path);
      S.servers.delete(id);
      if (S.network?.primaryServer === id) delete S.network.primaryServer;
      S.editing = null;
      render();
      S.hooks.toast(`${config.name || id} se quitará cuando publiques.`);
    })));

  // Una sola columna de grupos, como Ajustes y Tu red.
  const columns = h("div", { class: "settings-list owner-list-view" }, general, titleCard.node, look, memory, mods, files, newsCard, ...(unsaved ? [] : [danger]));
  const editor = h("div", { class: "owner-editor" }, back, heading, columns, editorBar);
  // Los campos cambian config directamente; tras cada edición se recalcula el aviso.
  for (const type of ["input", "change"]) editor.addEventListener(type, () => setTimeout(refreshBar));
  editor.addEventListener("click", () => setTimeout(() => refreshBar(false)));
  refreshBar();
  parkCover(false);
  root.replaceChildren(editor);
}
