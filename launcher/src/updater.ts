// Actualizaciones del launcher.

import { openUrl } from "@tauri-apps/plugin-opener";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { el } from "./dom";
import { showNotice } from "./notice";
import { GITHUB_REPOSITORY_URL } from "./views";

export let updateInProgress = false;

export let pendingUpdate: NonNullable<Awaited<ReturnType<typeof check>>> | null = null;

// La bienvenida tapa la barra lateral, así que tiene su propio botón: se puede
// buscar e instalar una versión nueva sin haber iniciado sesión.
function setWelcomeUpdate(label: string, options: { busy?: boolean; available?: boolean; status?: string } = {}) {
  const button = el<HTMLButtonElement>("#welcome-update");
  button.disabled = options.busy ?? false;
  button.classList.toggle("available", options.available ?? false);
  el("#welcome-update-label").textContent = label;
  el("#welcome-update-status").textContent = options.status ?? "";
}

export async function installPendingUpdate() {
  if (!pendingUpdate || updateInProgress) return;
  const title = el<HTMLElement>("#updater-title");
  const status = el<HTMLElement>("#updater-status");
  const progress = el<HTMLElement>("#update-progress");
  const bar = el<HTMLElement>("#update-progress-bar");
  const button = el<HTMLButtonElement>("#check-update-now");
  updateInProgress = true;
  button.disabled = true;
  const version = pendingUpdate.version;
  const globalButton = el<HTMLButtonElement>("#global-update");
  const globalLabel = el<HTMLElement>("#global-update-label");
  globalButton.disabled = true;
  setUpdateArrow(`Descargando Valiand ${version}…`);
  globalLabel.textContent = "0%";
  title.textContent = `Instalando Valiand ${version}`;
  status.textContent = "Descargando y verificando la firma…";
  progress.hidden = false;
  setWelcomeUpdate("Descargando…", { busy: true });
  try {
    let downloaded = 0;
    let total = 0;
    await pendingUpdate.downloadAndInstall(event => {
      if (event.event === "Started") total = event.data.contentLength ?? 0;
      if (event.event === "Progress") downloaded += event.data.chunkLength;
      if (event.event === "Finished") downloaded = total || downloaded;
      const percent = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
      bar.style.width = `${percent}%`;
      status.textContent = total > 0 ? `Descargando y verificando… ${percent}%` : "Instalando actualización verificada…";
      globalLabel.textContent = total > 0 ? `${percent}%` : "…";
      el("#welcome-update-label").textContent = total > 0 ? `Descargando ${percent}%` : "Descargando…";
    });
    title.textContent = "Actualización instalada";
    status.textContent = "Reiniciando Valiand…";
    bar.style.width = "100%";
    setWelcomeUpdate("Reiniciando…", { busy: true });
    pendingUpdate = null;
    await relaunch();
  } catch (error) {
    title.textContent = "No se pudo actualizar";
    status.textContent = String(error);
    progress.hidden = true;
    globalLabel.textContent = "";
    setUpdateArrow(`Reintentar la actualización a Valiand ${version}`);
    setWelcomeUpdate("Reintentar", { available: true, status: `No se pudo actualizar: ${String(error)}` });
    showNotice(`Actualización no completada: ${String(error)}`, "error");
  } finally {
    updateInProgress = false;
    button.disabled = false;
    globalButton.disabled = false;
  }
}

export async function checkForValiandUpdate(manual = false) {
  if (updateInProgress) return;
  const title = el<HTMLElement>("#updater-title");
  const status = el<HTMLElement>("#updater-status");
  const button = el<HTMLButtonElement>("#check-update-now");
  const globalButton = el<HTMLButtonElement>("#global-update");
  const globalLabel = el<HTMLElement>("#global-update-label");
  updateInProgress = true;
  button.disabled = true;
  button.textContent = "Buscando…";
  title.textContent = "Buscando actualización…";
  status.textContent = "";
  setWelcomeUpdate("Buscando…", { busy: true });
  try {
    pendingUpdate = await check();
    if (!pendingUpdate) {
      title.textContent = "Valiand está actualizado";
      status.textContent = "";
      button.textContent = "Buscar ahora";
      globalButton.hidden = true;
      globalLabel.textContent = "";
      setWelcomeUpdate("Buscar actualización", { status: "Valiand está actualizado" });
      if (manual) showNotice("No hay actualizaciones disponibles.", "success");
      return;
    }
    title.textContent = `Valiand ${pendingUpdate.version} está disponible`;
    // La descripción de la release está pensada para la página de descargas;
    // aquí basta un resumen y un enlace a las novedades de esa versión.
    const notesUrl = `${GITHUB_REPOSITORY_URL}/releases/tag/v${encodeURIComponent(pendingUpdate.version)}`;
    const notesLink = Object.assign(document.createElement("button"), { type: "button", className: "text-link", textContent: "Ver novedades" });
    notesLink.addEventListener("click", () => void openUrl(notesUrl).catch(error => showNotice(`No se pudo abrir el enlace: ${String(error)}`, "error")));
    status.replaceChildren("Trae mejoras y correcciones. · ", notesLink);
    button.textContent = "Descargar actualización";
    globalButton.hidden = false;
    globalButton.disabled = false;
    globalLabel.textContent = "";
    setUpdateArrow(`Actualizar Valiand a ${pendingUpdate.version}. Se descarga, se verifica y Valiand se reinicia.`);
    setWelcomeUpdate(`Actualizar a ${pendingUpdate.version}`, { available: true });
    showNotice(`Nueva versión ${pendingUpdate.version} disponible.`, "neutral");
  } catch (error) {
    const message = String(error);
    const platformPending = message.includes("fallback platforms") || message.includes("platforms` object");
    title.textContent = platformPending ? "Actualización de Windows en preparación" : "No se pudo comprobar";
    status.textContent = platformPending ? "macOS terminó primero. Valiand volverá a comprobar cuando el instalador de Windows esté publicado." : message;
    button.textContent = "Reintentar";
    // La flecha solo aparece cuando hay una versión nueva publicada; los
    // errores de comprobación se muestran en Ajustes › Actualizaciones.
    globalButton.hidden = !pendingUpdate;
    setWelcomeUpdate("Reintentar", { available: Boolean(pendingUpdate), status: platformPending ? "La versión de Windows todavía se está preparando." : "No se pudo buscar actualizaciones. Revisa tu conexión." });
    globalButton.disabled = false;
    if (manual) showNotice(platformPending ? "La versión de Windows todavía se está generando. Intenta nuevamente en unos minutos." : `No se pudo buscar actualizaciones: ${message}`, platformPending ? "neutral" : "error");
  } finally {
    updateInProgress = false;
    button.disabled = false;
  }
}

export function setUpdateArrow(description: string) {
  const button = el<HTMLButtonElement>("#global-update");
  button.title = description;
  button.setAttribute("aria-label", description);
}

export function setupUpdater() {
  const updateCheck = el<HTMLInputElement>("#update-check");
  updateCheck.checked = localStorage.getItem("valiand.updateCheck") !== "false";
  updateCheck.addEventListener("change", () => localStorage.setItem("valiand.updateCheck", String(updateCheck.checked)));
  const checkOrInstall = () => {
    if (pendingUpdate) void installPendingUpdate();
    else void checkForValiandUpdate(true);
  };
  el("#check-update-now").addEventListener("click", checkOrInstall);
  el("#welcome-update").addEventListener("click", checkOrInstall);
  el("#global-update").addEventListener("click", () => { if (pendingUpdate) void installPendingUpdate(); });
}
