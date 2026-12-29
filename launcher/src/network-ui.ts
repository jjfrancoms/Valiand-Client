// Red de servidores: tarjetas, noticias, marca y preparación previa.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { MinecraftSession, LaunchProgress, ServerStatus, NewsItem, NetworkServer, NetworkOverview, NetworkSyncResult } from "./types";
import { state } from "./state";
import { applyMinecraftSession } from "./accounts";
import { all, el } from "./dom";
import { localCover, setStageMedia } from "./home-media";
import { failLaunch, launchLocked, launchRequestInProgress, launchStillWanted, lockLaunch, requestMinecraftLaunch, showLaunchProgress } from "./launch";
import { showNotice, showToast } from "./notice";
import { updatePingAllButton } from "./servers-ui";
import { switchView } from "./views";

// ── Red de servidores del owner ─────────────────────────────────────────────
// Cuando el launcher trae una red configurada, PLAY entra al servidor elegido
// después de sincronizar sus mods; las instancias personales siguen
// disponibles desde Biblioteca.
export const SAFE_COLOR = /^#[0-9a-fA-F]{6}$/;

export function preferredNetworkServer(): NetworkServer | null {
  if (!state.network?.configured || !state.network.servers.length) return null;
  const selected = state.network.servers.find(server => server.instanceId === state.selectedInstanceId);
  if (selected) return selected;
  const saved = localStorage.getItem("valiand.networkServer");
  return state.network.servers.find(server => server.id === saved) ?? state.network.servers[0];
}

export function networkModeActive() {
  return Boolean(preferredNetworkServer()) && (state.selectedInstanceId.startsWith("server-") || localStorage.getItem("valiand.mode") !== "personal");
}

export function rememberPersonalMode() {
  localStorage.setItem("valiand.mode", "personal");
  updateNetworkStage();
}

export function updateNetworkStage() {
  const server = networkModeActive() ? preferredNetworkServer() : null;
  const title = el(".stage-placeholder strong");
  const subtitle = el(".stage-placeholder span");
  if (server) {
    title.textContent = server.name;
    subtitle.textContent = `${server.address} · tus mods se actualizan al jugar`;
  } else {
    title.textContent = state.network?.configured && state.network.name ? state.network.name : "Valiand";
    subtitle.textContent = "";
  }
}

export function applyNetworkBranding(overview: NetworkOverview) {
  const root = document.documentElement;
  if (overview.accent && SAFE_COLOR.test(overview.accent)) root.style.setProperty("--network-accent", overview.accent);
  else root.style.removeProperty("--network-accent");
  if (overview.name) {
    el(".brand-name").textContent = overview.name.toUpperCase();
    document.title = overview.name;
  }
  const mark = el(".brand-mark");
  if (overview.logo) {
    const image = Object.assign(document.createElement("img"), { src: overview.logo, alt: "" });
    mark.replaceChildren(image);
    mark.classList.add("has-logo");
  }
  // La portada del owner solo se usa si el jugador no puso una propia.
  state.networkBackground = overview.background ?? null;
  if (!localCover && state.networkBackground) setStageMedia(state.networkBackground, state.networkBackground.startsWith("data:video/"));
}

// «2026-12-23» → «23 dic»; el año solo si no es el actual. Otro texto queda igual.
export function newsDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return value;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  if (date.getFullYear() !== new Date().getFullYear()) options.year = "numeric";
  return date.toLocaleDateString("es", options).replace(".", "");
}

export function newsList(items: NewsItem[]) {
  const list = document.createElement("div");
  list.className = "network-news";
  for (const item of items.slice(0, 5)) {
    const entry = document.createElement("article");
    const heading = Object.assign(document.createElement("strong"), { textContent: item.title });
    const date = Object.assign(document.createElement("small"), { textContent: newsDate(item.date) });
    const body = Object.assign(document.createElement("p"), { textContent: item.body });
    entry.append(heading, date, body);
    list.append(entry);
  }
  return list;
}

// Estado de instalación de cada servidor de la red (preparación en segundo
// plano incluida), para mostrarlo dentro de su tarjeta.
export const installNotes = new Map<string, string>();

export let prefetchServerId: string | null = null;

export function setInstallNote(id: string, text: string) {
  installNotes.set(id, text);
  const pill = document.querySelector<HTMLElement>(`.network-server[data-server-id="${CSS.escape(id)}"] .server-install`);
  if (pill) pill.textContent = text;
}

export function networkCard(server: NetworkServer) {
  const card = document.createElement("article");
  card.className = "network-server";
  card.dataset.serverId = server.id;
  if (server.accent && SAFE_COLOR.test(server.accent)) card.style.setProperty("--server-accent", server.accent);
  const icon = document.createElement("div");
  icon.className = "network-server-icon";
  if (server.logo) icon.append(Object.assign(document.createElement("img"), { src: server.logo, alt: "" }));
  else icon.textContent = server.name.slice(0, 1).toUpperCase();
  const copy = document.createElement("div");
  copy.className = "network-server-copy";
  copy.append(
    Object.assign(document.createElement("strong"), { textContent: server.name }),
    Object.assign(document.createElement("small"), { textContent: `${server.address} · Minecraft ${server.minecraft}` }),
  );
  if (server.description) copy.append(Object.assign(document.createElement("p"), { textContent: server.description }));
  // Dos etiquetas: si el servidor contesta y si ya está descargado en este equipo.
  const online = Object.assign(document.createElement("span"), { className: "server-pill server-online", textContent: "Comprobando…" });
  online.dataset.state = "checking";
  const install = Object.assign(document.createElement("span"), {
    className: "server-pill server-install",
    textContent: installNotes.get(server.id) ?? (server.synced ? "Instalado" : "Se descarga al jugar"),
  });
  const pills = Object.assign(document.createElement("div"), { className: "server-pills" });
  pills.append(online, install);
  copy.append(pills);
  const play = Object.assign(document.createElement("button"), { className: "primary", textContent: "Jugar" });
  play.addEventListener("click", () => void playNetworkServer(server));
  const actions = Object.assign(document.createElement("div"), { className: "network-server-actions" });
  // Mapa en vivo (squaremap, BlueMap…) para ver el mundo y a los jugadores antes de entrar.
  if (server.mapUrl) {
    const map = Object.assign(document.createElement("button"), { className: "secondary", type: "button", textContent: "Mapa", title: "Ver el mapa en vivo del servidor" });
    map.addEventListener("click", () => {
      void invoke("open_server_map", { url: server.mapUrl, title: server.name }).catch(error => showNotice(`No se pudo abrir el mapa: ${String(error)}`, "error"));
    });
    actions.append(map);
  }
  actions.append(play);
  card.append(icon, copy, actions);
  void invoke<ServerStatus>("ping_server", { address: server.address }).then(status => {
    const sleeping = status.online && /offline/i.test(status.version.replace(/§./g, ""));
    online.dataset.state = sleeping ? "sleeping" : status.online ? "online" : "offline";
    online.textContent = sleeping ? "Apagado" : status.online
      ? `En línea · ${status.playersOnline}/${status.playersMax}${status.latencyMs !== null ? ` · ${status.latencyMs} ms` : ""}`
      : "Sin respuesta";
    online.title = sleeping ? "El servidor está apagado: enciéndelo desde su panel (por ejemplo, Aternos) para poder entrar." : status.error ?? "";
  }).catch(error => { online.dataset.state = "offline"; online.textContent = "Sin respuesta"; online.title = String(error); });
  if (server.news.length) card.append(newsList(server.news));
  return card;
}

export function applyNetworkMode() {
  // Solo entra en modo red cuando hay una lista verificada con servidores; si
  // la red aún no se publicó o no carga, el launcher sigue en modo normal.
  const configured = Boolean(state.network?.configured && !state.network.error && state.network.servers.length);
  document.body.classList.toggle("has-network", configured);
  document.body.classList.toggle("network-mode", configured && localStorage.getItem("valiand.advancedTools") !== "true");
  updatePingAllButton();
}

// Al abrir el launcher deja listo el servidor elegido en segundo plano, así
// Jugar solo tiene que comprobar los archivos.
export function prefetchNetworkServer() {
  const server = networkModeActive() ? preferredNetworkServer() : null;
  if (!server || state.network?.fromCache || localStorage.getItem("valiand.networkPrefetch") === "false") return;
  prefetchServerId = server.id;
  setInstallNote(server.id, "Preparando…");
  state.networkPrefetch = invoke<NetworkSyncResult>("sync_network_server", { id: server.id, quiet: true })
    .then(result => {
      setInstallNote(server.id, "Listo para jugar");
      if (result.memoryWarning) showNotice(result.memoryWarning, "error");
    })
    .catch(error => {
      console.warn("Preparación en segundo plano", error);
      setInstallNote(server.id, server.synced ? "Instalado" : "Se descarga al jugar");
    })
    .finally(() => { state.networkPrefetch = null; prefetchServerId = null; });
}

export function renderNetwork(overview: NetworkOverview) {
  for (const id of ["#network-servers"]) {
    const panel = el(id);
    // Un 404 significa que la red todavía no se publicó: para el jugador no
    // hay nada que mostrar. Otros errores se resumen sin el texto técnico.
    const notPublished = Boolean(overview.error && /\b404\b/.test(overview.error));
    if (overview.error) console.warn("Red de servidores no disponible", overview.error);
    panel.hidden = !overview.configured || notPublished;
    if (panel.hidden) continue;
    const heading = document.createElement("div");
    heading.className = "panel-title";
    const title = document.createElement("div");
    title.append(
      Object.assign(document.createElement("span"), { className: "panel-kicker", textContent: overview.fromCache ? "SIN CONEXIÓN · ÚLTIMA LISTA VERIFICADA" : "SERVIDORES OFICIALES" }),
      Object.assign(document.createElement("h3"), { textContent: overview.name || "Red de servidores" }),
    );
    const recheck = Object.assign(document.createElement("button"), { className: "secondary", type: "button", textContent: "Comprobar estado", title: "Vuelve a comprobar si cada servidor está en línea" });
    recheck.addEventListener("click", () => { if (state.network) renderNetwork(state.network); });
    heading.append(title, recheck);
    const content: HTMLElement[] = [heading];
    if (overview.error) {
      content.push(Object.assign(document.createElement("p"), { className: "muted-copy", textContent: "No se pudo cargar la lista oficial de servidores. Revisa tu conexión; Valiand la vuelve a buscar cada vez que se abre." }));
    } else {
      const list = document.createElement("div");
      list.className = "network-server-list";
      list.append(...overview.servers.map(networkCard));
      content.push(list);
    }
    panel.replaceChildren(...content);
  }
  // Noticias de la red en su propia tarjeta, en la columna derecha.
  const newsPanel = el("#network-news-panel");
  const news = overview.configured && !overview.error ? overview.news : [];
  newsPanel.hidden = !news.length;
  el("#network-news").replaceChildren(...(news.length ? [newsList(news)] : []));
}

export async function refreshNetwork() {
  try {
    state.network = await invoke<NetworkOverview>("network_overview");
    renderNetwork(state.network);
    if (state.network.configured && !state.network.error) applyNetworkBranding(state.network);
  } catch (error) {
    console.warn("No se pudo cargar la red de servidores", error);
  }
  applyNetworkMode();
  updateNetworkStage();
  if (state.network?.configured && !state.network.error) prefetchNetworkServer();
}

export async function playNetworkServer(server: NetworkServer) {
  if (state.networkSyncInProgress || launchRequestInProgress || state.installInProgress || launchLocked) {
    showToast("Valiand ya está procesando esta acción.", "error");
    return;
  }
  try {
    state.minecraftSession = await invoke<MinecraftSession | null>("ensure_active_session");
    if (state.minecraftSession) applyMinecraftSession(state.minecraftSession);
  } catch { state.minecraftSession = null; }
  if (!state.minecraftSession) {
    showToast("Inicia sesión con Microsoft para poder jugar.", "error");
    switchView("account");
    return;
  }
  const session = lockLaunch();
  state.networkSyncInProgress = true;
  localStorage.setItem("valiand.networkServer", server.id);
  localStorage.setItem("valiand.mode", "network");
  switchView("home");
  all<HTMLButtonElement>(".play-action").forEach(button => button.disabled = true);
  showLaunchProgress();
  let ready = false;
  try {
    if (state.networkPrefetch) {
      showNotice(`Terminando de preparar ${server.name}…`);
      await state.networkPrefetch;
    }
    if (!launchStillWanted(session)) return;
    showNotice(`Actualizando ${server.name}…`);
    const result = await invoke<NetworkSyncResult>("sync_network_server", { id: server.id });
    if (!launchStillWanted(session)) return;
    state.selectedInstanceId = result.instanceId;
    state.selectedMinecraftVersion = result.minecraft;
    const changes = [
      result.downloaded ? `${result.downloaded} descargados` : "",
      result.removed ? `${result.removed} retirados` : "",
      result.disabled.length ? `${result.disabled.length} mods tuyos apartados en mods-desactivados` : "",
    ].filter(Boolean);
    if (result.memoryWarning) showNotice(result.memoryWarning, "error");
    else showNotice(`${result.name} está al día${changes.length ? `: ${changes.join(", ")}` : ""}. Memoria: ${(result.memoryMb / 1024).toFixed(1)} GB.`, "success");
    state.pendingServer = { id: server.id, name: result.name, address: result.address };
    ready = true;
  } catch (error) {
    // Cancelar hace fallar la sincronización a propósito: no es un error.
    if (!launchStillWanted(session)) return;
    showNotice(`No se pudo actualizar ${server.name}: ${String(error)}`, "error");
    failLaunch(session, "No se pudo actualizar", String(error));
  } finally {
    state.networkSyncInProgress = false;
  }
  if (ready) {
    updateNetworkStage();
    await requestMinecraftLaunch(session);
  }
}

export async function repairNetworkInstance(button: HTMLButtonElement) {
  const serverId = state.selectedInstanceId.slice("server-".length);
  if (state.networkSyncInProgress || launchRequestInProgress || state.installInProgress) {
    showToast("Valiand ya está procesando esta acción.", "error");
    return;
  }
  state.networkSyncInProgress = true;
  button.disabled = true;
  showNotice("Reparando los archivos del servidor…");
  try {
    if (state.networkPrefetch) await state.networkPrefetch;
    const result = await invoke<NetworkSyncResult>("sync_network_server", { id: serverId });
    showNotice(`${result.name} reparado: ${result.downloaded} archivos descargados.`, "success");
    el("#verify-integrity").click();
  } catch (error) {
    showNotice(`No se pudo reparar: ${String(error)}`, "error");
    button.disabled = false;
  } finally {
    state.networkSyncInProgress = false;
    el("#launch-progress").hidden = true;
  }
}

export function setupNetwork() {
  void listen<LaunchProgress>("network-prefetch", event => {
    if (state.networkPrefetch && prefetchServerId) setInstallNote(prefetchServerId, `Preparando · ${event.payload.percent}%`);
  }).catch(error => console.warn("No se pudo escuchar la preparación en segundo plano", error));
}
