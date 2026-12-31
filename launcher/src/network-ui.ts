// Red de servidores: servidor principal, vista de Noticias, marca y
// preparación previa.

import { showTitle } from "./title3d";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { MinecraftSession, LaunchProgress, ServerStatus, NewsItem, NetworkServer, NetworkOverview, NetworkSyncResult } from "./types";
import { state } from "./state";
import { applyMinecraftSession } from "./accounts";
import { all, el } from "./dom";
import { localCover, setStageMedia } from "./home-media";
import { failLaunch, launchLocked, launchRequestInProgress, launchStillWanted, lockLaunch, requestMinecraftLaunch, showLaunchProgress } from "./launch";
import { formatMemory } from "./performance";
import { showNotice, showToast } from "./notice";
import { switchView } from "./views";

// ── Red de servidores del owner ─────────────────────────────────────────────
// Cuando el launcher trae una red configurada, PLAY entra al servidor que el
// owner marcó como principal después de sincronizar sus mods; las instancias
// personales siguen disponibles desde Biblioteca.
export const SAFE_COLOR = /^#[0-9a-fA-F]{6}$/;

export function preferredNetworkServer(): NetworkServer | null {
  if (!state.network?.configured || !state.network.servers.length) return null;
  return state.network.servers.find(server => server.id === state.network?.primaryServer) ?? state.network.servers[0];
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
  const map = el<HTMLButtonElement>("#open-server-map");
  map.hidden = !server?.mapUrl;
  if (server) {
    title.textContent = server.name;
    const install = installNote ?? (server.synced ? "" : "se descarga al jugar");
    subtitle.textContent = [server.address, serverState, install].filter(Boolean).join(" · ");
    subtitle.title = serverStateDetail;
  } else {
    title.textContent = state.network?.configured && state.network.name ? state.network.name : "Valiand";
    subtitle.textContent = "";
    subtitle.title = "";
  }
  // El nombre va arriba como título 3D; si no se puede dibujar o el owner lo
  // apagó, se queda como texto encima de PLAY.
  const shown = showTitle(el("#stage-title"), title.textContent ?? "", server?.title, server?.titleImage);
  el(".launcher-stage").classList.toggle("has-title", shown);
}

// Estado del servidor principal para el subtítulo de Inicio: si contesta y,
// mientras se prepara en segundo plano, cuánto lleva.
let serverState = "";
let serverStateDetail = "";
let installNote: string | null = null;

export function setInstallNote(text: string | null) {
  installNote = text;
  updateNetworkStage();
}

export function checkPrimaryServer() {
  const server = networkModeActive() ? preferredNetworkServer() : null;
  if (!server) return;
  serverState = "comprobando…";
  serverStateDetail = "";
  updateNetworkStage();
  void invoke<ServerStatus>("ping_server", { address: server.address }).then(status => {
    const sleeping = status.online && /offline/i.test(status.version.replace(/§./g, ""));
    serverState = sleeping ? "apagado" : status.online ? `en línea · ${status.playersOnline}/${status.playersMax}` : "sin respuesta";
    serverStateDetail = sleeping ? "El servidor está apagado: enciéndelo desde su panel (por ejemplo, Aternos) para poder entrar." : status.error ?? "";
  }).catch(error => { serverState = "sin respuesta"; serverStateDetail = String(error); })
    .finally(updateNetworkStage);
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

// Cada noticia se reconoce por su fecha y título; las vistas se guardan en
// este equipo para marcar con un punto el icono de Noticias si hay nuevas.
const SEEN_KEY = "valiand.newsSeen";
const newsKey = (item: NewsItem) => `${item.date}|${item.title}`;
const seenNews = () => { try { return new Set<string>(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]")); } catch { return new Set<string>(); } };
let currentNews: NewsItem[] = [];

export function newsList(items: NewsItem[], unseen = new Set<string>()) {
  const list = document.createElement("div");
  list.className = "network-news";
  for (const item of items) {
    const entry = document.createElement("article");
    const heading = Object.assign(document.createElement("strong"), { textContent: item.title });
    if (unseen.has(newsKey(item))) heading.append(Object.assign(document.createElement("span"), { className: "news-new", textContent: "Nueva" }));
    const date = Object.assign(document.createElement("small"), { textContent: newsDate(item.date) });
    const body = Object.assign(document.createElement("p"), { textContent: item.body });
    entry.append(heading, date, body);
    list.append(entry);
  }
  return list;
}

function updateNewsDot() {
  const seen = seenNews();
  el("#open-news .news-dot").hidden = !currentNews.some(item => !seen.has(newsKey(item)));
}

// Al abrir Noticias se muestran marcadas las nuevas y quedan leídas.
export function showNews() {
  const seen = seenNews();
  const unseen = new Set(currentNews.map(newsKey).filter(key => !seen.has(key)));
  el("#news-list").replaceChildren(currentNews.length
    ? newsList(currentNews, unseen)
    : Object.assign(document.createElement("p"), { className: "muted-copy", textContent: "Todavía no hay noticias." }));
  localStorage.setItem(SEEN_KEY, JSON.stringify(currentNews.map(newsKey)));
  updateNewsDot();
}

export let prefetchServerId: string | null = null;

export function applyNetworkMode() {
  // Solo entra en modo red cuando hay una lista verificada con servidores; si
  // la red aún no se publicó o no carga, el launcher sigue en modo normal.
  const configured = Boolean(state.network?.configured && !state.network.error && state.network.servers.length);
  document.body.classList.toggle("has-network", configured);
  document.body.classList.toggle("network-mode", configured && localStorage.getItem("valiand.advancedTools") !== "true");
}

// Al abrir el launcher deja listo el servidor elegido en segundo plano, así
// Jugar solo tiene que comprobar los archivos.
export function prefetchNetworkServer() {
  const server = networkModeActive() ? preferredNetworkServer() : null;
  if (!server || state.network?.fromCache || localStorage.getItem("valiand.networkPrefetch") === "false") return;
  prefetchServerId = server.id;
  setInstallNote("preparando…");
  state.networkPrefetch = invoke<NetworkSyncResult>("sync_network_server", { id: server.id, quiet: true })
    .then(result => {
      setInstallNote("listo para jugar");
      if (result.memoryWarning) showNotice(result.memoryWarning, "error");
    })
    .catch(error => {
      console.warn("Preparación en segundo plano", error);
      setInstallNote(null);
    })
    .finally(() => { state.networkPrefetch = null; prefetchServerId = null; });
}

// Noticias de la red y del servidor principal, de la más reciente a la más
// antigua. Si la red no se publicó (404) o no carga, el icono no aparece.
export function renderNetwork(overview: NetworkOverview) {
  if (overview.error) console.warn("Red de servidores no disponible", overview.error);
  const ready = overview.configured && !overview.error;
  const primary = ready ? overview.servers.find(server => server.id === overview.primaryServer) ?? overview.servers[0] : undefined;
  currentNews = ready ? [...overview.news, ...(primary?.news ?? [])].sort((a, b) => b.date.localeCompare(a.date)) : [];
  el("#open-news").hidden = !currentNews.length;
  el("#news-title").textContent = ready && overview.name ? `Novedades de ${overview.name}` : "Novedades";
  if (document.body.dataset.view === "news") showNews();
  else updateNewsDot();
}

// Número de la publicación que hay ahora mismo en internet.
export async function publishedSequence(): Promise<number> {
  const known = state.network?.sequence ?? 0;
  try { return Math.max(known, (await invoke<NetworkOverview>("network_overview")).sequence ?? 0); } catch { return known; }
}

// Tras publicar, espera a que la red nueva esté disponible y la muestra en
// Inicio sin reiniciar. Devuelve null si no llegó a tiempo.
export async function showPublishedNetwork(previous: number): Promise<NetworkOverview | null> {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 5000));
    try {
      const overview = await invoke<NetworkOverview>("network_overview");
      if (overview.error || overview.fromCache || (overview.sequence ?? 0) <= previous) continue;
      await refreshNetwork(overview);
      return overview;
    } catch { /* se vuelve a intentar */ }
  }
  return null;
}

export async function refreshNetwork(loaded?: NetworkOverview) {
  try {
    state.network = loaded ?? await invoke<NetworkOverview>("network_overview");
    renderNetwork(state.network);
    if (state.network.configured && !state.network.error) applyNetworkBranding(state.network);
  } catch (error) {
    console.warn("No se pudo cargar la red de servidores", error);
  }
  applyNetworkMode();
  updateNetworkStage();
  if (state.network?.configured && !state.network.error) {
    checkPrimaryServer();
    prefetchNetworkServer();
  }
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
    else showNotice(`${result.name} está al día${changes.length ? `: ${changes.join(", ")}` : ""}. Memoria: ${formatMemory(result.memoryMb)}.`, "success");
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
    if (state.networkPrefetch && prefetchServerId) setInstallNote(`preparando · ${event.payload.percent}%`);
  }).catch(error => console.warn("No se pudo escuchar la preparación en segundo plano", error));
  el("#open-news").addEventListener("click", showNews);
  // Mapa en vivo (squaremap, BlueMap…) del servidor principal.
  el("#open-server-map").addEventListener("click", () => {
    const server = preferredNetworkServer();
    if (!server?.mapUrl) return;
    void invoke("open_server_map", { url: server.mapUrl, title: server.name }).catch(error => showNotice(`No se pudo abrir el mapa: ${String(error)}`, "error"));
  });
}
