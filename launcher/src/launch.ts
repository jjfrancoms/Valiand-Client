// PLAY: confirmación, progreso, cancelación y estado del juego.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { MinecraftSession, LaunchProgress, RuntimeStatus, SelectedVersionStatus } from "./types";
import { state } from "./state";
import { applyMinecraftSession } from "./accounts";
import { all, el } from "./dom";
import { syncBackgroundPlayback } from "./home-media";
import { installMod } from "./instances";
import { refreshLogList } from "./library-tools";
import { formatMemory } from "./performance";
import { networkModeActive, playNetworkServer, preferredNetworkServer } from "./network-ui";
import { showNotice, showToast } from "./notice";

import { openSubview, switchView } from "./views";

export let launchRequestInProgress = false;

export let gameLaunchInProgress = false;

// Cada intento de inicio recibe un número; cancelar lo invalida, así una
// respuesta que llega tarde no reabre el diálogo ni deja Minecraft abierto.
export let launchSession = 0;

export let launchLocked = false;

// Mientras Minecraft se inicia, las demás pestañas se ven pero no se pueden
// tocar: cambiar versión, memoria o servidor a mitad del inicio dejaría el
// juego con una mezcla de ajustes viejos y nuevos.
export function lockLaunch(): number {
  launchSession += 1;
  if (!launchLocked) {
    launchLocked = true;
    document.documentElement.classList.add("launch-locked");
    all('.view:not([data-view-panel="home"])').forEach(view => { view.inert = true; });
  }
  return launchSession;
}

export function unlockLaunch() {
  if (!launchLocked) return;
  launchLocked = false;
  document.documentElement.classList.remove("launch-locked");
  all('.view:not([data-view-panel="home"])').forEach(view => { view.inert = false; });
}

export function launchStillWanted(session: number) {
  return session === launchSession;
}

export function showLaunchProgress() {
  el("#launch-progress").hidden = false;
  el<HTMLButtonElement>("#cancel-launch").hidden = false;
}

// Devuelve el botón PLAY a su estado normal y libera los ajustes.
export function resetLaunchProgress() {
  el("#launch-progress").hidden = true;
  el("#launch-progress-bar").style.width = "0%";
  el("#launch-percent").textContent = "0%";
  el("#launch-stage").textContent = "Preparando";
  el("#launch-detail").textContent = "Comprobando componentes…";
  el<HTMLButtonElement>("#cancel-launch").hidden = true;
  all<HTMLButtonElement>(".play-action").forEach(button => { button.hidden = false; button.disabled = false; });
  unlockLaunch();
}

// Un error deja el mensaje a la vista un momento y luego devuelve PLAY, para
// que el botón no quede tapado por un progreso que ya no avanza.
export function failLaunch(session: number, stage: string, detail: string) {
  el("#launch-stage").textContent = stage;
  el("#launch-detail").textContent = detail;
  el<HTMLButtonElement>("#cancel-launch").hidden = true;
  unlockLaunch();
  window.setTimeout(() => { if (launchStillWanted(session)) resetLaunchProgress(); }, 2500);
}

export async function playFromHome() {
  const server = networkModeActive() ? preferredNetworkServer() : null;
  if (server) await playNetworkServer(server);
  else await requestMinecraftLaunch();
}

export async function requestMinecraftLaunch(existingSession?: number) {
  if (launchRequestInProgress || state.installInProgress || (existingSession === undefined && launchLocked)) {
    showToast("Valiand ya está procesando esta acción.", "error");
    return;
  }
  const session = existingSession ?? lockLaunch();
  launchRequestInProgress = true;
  all<HTMLButtonElement>(".play-action").forEach(button => button.disabled = true);
  let dialogOpened = false;
  try {
    try {
      state.minecraftSession = await invoke<MinecraftSession | null>("ensure_active_session");
      if (state.minecraftSession) applyMinecraftSession(state.minecraftSession);
    } catch (error) {
      state.minecraftSession = null;
      showNotice(String(error), "error");
    }
    if (!launchStillWanted(session)) return;
    if (!state.minecraftSession) {
      showToast("Inicia sesión con Microsoft para poder jugar.", "error");
      switchView("account");
      return;
    }
    const runtime = await invoke<RuntimeStatus>("runtime_status");
    if (runtime.running) {
      showToast("Minecraft ya está ejecutándose.", "error");
      return;
    }
    const selected = await invoke<SelectedVersionStatus>("selected_version_status");
    if (!selected.prepared) {
      showToast(`Preparando Minecraft ${selected.version} por primera vez…`, "success");
      showLaunchProgress();
      if (!await installMod()) return;
      const prepared = await invoke<SelectedVersionStatus>("selected_version_status");
      if (!prepared.prepared) return;
    }
    if (!launchStillWanted(session)) return;
    const dialog = el<HTMLDialogElement>("#launch-confirmation");
    el("#confirm-version").textContent = state.selectedMinecraftVersion;
    el("#confirm-instance").textContent = state.activeInstance?.name ?? state.selectedInstanceId;
    el("#confirm-memory").textContent = formatMemory(state.activeInstance?.memoryMb ?? Number(localStorage.getItem("valiand.memory") ?? "5") * 1024);
    el("#confirm-profile").textContent = state.activeInstance?.profile ?? localStorage.getItem("valiand.profile") ?? "Personalizado";
    el("#confirm-content").textContent = state.selectedContentCopy || "Se prepara al iniciar";
    el("#confirm-server-row").hidden = !state.pendingServer;
    el("#confirm-server").textContent = state.pendingServer ? `${state.pendingServer.name} · ${state.pendingServer.address}` : "—";
    // Cualquier cierre (Cancelar, Escape, Configurar o Iniciar) consume el
    // servidor pendiente; playMinecraft lo lee antes de cerrar el diálogo.
    // Si no fue «Iniciar», el inicio termina aquí y PLAY vuelve a su sitio.
    dialog.addEventListener("close", () => {
      state.pendingServer = null;
      if (!gameLaunchInProgress && launchStillWanted(session)) {
        launchSession += 1;
        resetLaunchProgress();
      }
    }, { once: true });
    dialog.showModal();
    dialogOpened = true;
  } catch (error) {
    if (launchStillWanted(session)) {
      showNotice(`No se pudo preparar el inicio: ${String(error)}`, "error");
      showToast("No se pudo iniciar Minecraft.", "error");
    }
  } finally {
    if (!dialogOpened) {
      state.pendingServer = null;
      if (launchStillWanted(session)) resetLaunchProgress();
    }
    launchRequestInProgress = false;
    all<HTMLButtonElement>(".play-action").forEach(button => button.disabled = false);
    void refreshRuntime();
  }
}

export async function playMinecraft() {
  if (gameLaunchInProgress) return;
  gameLaunchInProgress = true;
  const session = launchSession;
  const confirmButton = el<HTMLButtonElement>("#confirm-launch");
  confirmButton.disabled = true;
  const server = state.pendingServer?.address ?? null;
  state.pendingServer = null;
  el<HTMLDialogElement>("#launch-confirmation").close();
  showNotice("Iniciando Minecraft directamente con Fabric…");
  showLaunchProgress();
  all<HTMLButtonElement>(".play-action").forEach(button => button.disabled = true);
  try {
    const result = await invoke<string>("launch_selected_minecraft", { server, keepOpen: localStorage.getItem("valiand.keepOpen") !== "false" });
    if (!launchStillWanted(session)) {
      // Se canceló justo cuando el proceso ya arrancaba: se cierra para
      // respetar la cancelación.
      await invoke("kill_minecraft").catch(() => undefined);
      return;
    }
    state.gameRunning = true;
    syncBackgroundPlayback();
    showNotice(result, "success");
  } catch (error) {
    if (!launchStillWanted(session)) return;
    showNotice(String(error), "error");
    failLaunch(session, "No se pudo iniciar", String(error));
    if (String(error).includes("Inicia sesión")) switchView("account");
  } finally {
    gameLaunchInProgress = false;
    confirmButton.disabled = false;
  }
}

export async function cancelLaunch() {
  // Se invalida primero: cualquier paso que termine después ya no sigue.
  launchSession += 1;
  const session = launchSession;
  el<HTMLButtonElement>("#cancel-launch").hidden = true;
  const dialog = el<HTMLDialogElement>("#launch-confirmation");
  if (dialog.open) dialog.close();
  try {
    await invoke("cancel_launch");
  } catch (error) {
    showNotice(`No se pudo cancelar: ${String(error)}`, "error");
  }
  el("#launch-progress").hidden = false;
  el("#launch-stage").textContent = "Cancelado";
  el("#launch-detail").textContent = "El inicio fue cancelado";
  showNotice("Inicio cancelado. Puedes cambiar los ajustes y volver a jugar.");
  window.setTimeout(() => { if (launchStillWanted(session)) resetLaunchProgress(); }, 650);
}

export async function killMinecraft() {
  const button = el<HTMLButtonElement>("#kill-game");
  button.disabled = true;
  try {
    showNotice(await invoke<string>("kill_minecraft"));
  } catch (error) {
    showNotice(String(error), "error");
    button.disabled = false;
  }
}

export async function refreshRuntime() {
  try {
    const runtime = await invoke<RuntimeStatus>("runtime_status");
    el<HTMLButtonElement>("#kill-game").hidden = !runtime.running;
    all<HTMLButtonElement>(".play-action").forEach(button => button.hidden = runtime.running);
  } catch (error) {
    console.warn("No se pudo consultar la instancia", error);
  }
}

export async function gameIsRunning() {
  const runtime = await invoke<RuntimeStatus>("runtime_status").catch(() => null);
  if (runtime?.running) showToast("Cierra Minecraft antes de cambiar el modo de juego.", "error");
  return Boolean(runtime?.running);
}

export function setupLaunch() {
  all(".play-action").forEach(button => button.addEventListener("click", () => void playFromHome()));
  void listen<LaunchProgress>("launch-progress", event => {
    // Un aviso tardío de un inicio ya cancelado no debe volver a tapar PLAY.
    if (!launchLocked && !state.installInProgress && !state.networkSyncInProgress) return;
    const progress = event.payload;
    el("#launch-progress").hidden = false;
    el("#launch-stage").textContent = progress.stage;
    el("#launch-percent").textContent = `${progress.percent}%`;
    el("#launch-detail").textContent = progress.detail;
    el("#launch-progress-bar").style.width = `${progress.percent}%`;
    if (progress.percent === 100) {
      // Minecraft ya abrió: el botón vuelve a su sitio y deja paso a "Cerrar Minecraft".
      window.setTimeout(() => { el("#launch-progress").hidden = true; }, 1500);
      el<HTMLButtonElement>("#kill-game").hidden = false;
      el<HTMLButtonElement>("#cancel-launch").hidden = true;
      all<HTMLButtonElement>(".play-action").forEach(button => button.hidden = true);
      unlockLaunch();
    }
  }).catch(error => console.warn("No se pudo escuchar el progreso de inicio", error));
  void listen<string>("game-state", event => {
    state.gameRunning = false;
    syncBackgroundPlayback();
    const successful = event.payload.includes("correctamente");
    showToast(event.payload, successful ? "success" : "error");
    if (!successful) {
      showNotice(`${event.payload}.`, "error", {
        label: "Ver registros",
        run: () => openSubview("logs", () => refreshLogList()),
      });
    }
    el<HTMLButtonElement>("#kill-game").hidden = true;
    el<HTMLButtonElement>("#kill-game").disabled = false;
    resetLaunchProgress();
    void refreshRuntime();
  }).catch(error => console.warn("No se pudo escuchar el estado del juego", error));
  el("#confirm-launch").addEventListener("click", playMinecraft);
  el("#configure-before-launch").addEventListener("click", () => {
    el<HTMLDialogElement>("#launch-confirmation").close();
    switchView("performance");
  });
  el("#cancel-launch").addEventListener("click", cancelLaunch);
  el("#launch-lock-cancel").addEventListener("click", cancelLaunch);
  el("#kill-game").addEventListener("click", killMinecraft);
}
