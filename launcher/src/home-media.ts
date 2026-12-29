// Portada de Inicio: fondo propio o de la red, y vista previa del Owner.

import { type HomeBranding } from "./owner";
import { state } from "./state";
import { el } from "./dom";
import { SAFE_COLOR } from "./network-ui";
import { showNotice } from "./notice";
import { switchView } from "./views";

export let backgroundObjectUrl: string | null = null;

export const mediaDatabase = () => new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open("valiand-media", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("assets");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export async function saveAsset(key: string, file: Blob) {
  const database = await mediaDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction("assets", "readwrite");
    transaction.objectStore("assets").put(file, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}

export async function loadAsset(key: string): Promise<Blob | null> {
  const database = await mediaDatabase();
  const value = await new Promise<Blob | null>((resolve, reject) => {
    const request = database.transaction("assets").objectStore("assets").get(key);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
  database.close();
  return value;
}

export async function removeAsset(key: string) {
  const database = await mediaDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction("assets", "readwrite");
    transaction.objectStore("assets").delete(key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}

// Fondo de Inicio: la portada propia del jugador manda; si no tiene, se usa
// la de la red. Puede ser imagen, GIF, WebP animado o video en bucle.
export let localCover = false;


export function setStageMedia(src: string | null, video: boolean) {
  const image = el<HTMLImageElement>("#custom-background");
  const player = el<HTMLVideoElement>("#custom-background-video");
  image.hidden = true;
  image.removeAttribute("src");
  player.pause();
  player.hidden = true;
  player.removeAttribute("src");
  player.load();
  const stage = el(".launcher-stage");
  stage.classList.toggle("has-media", Boolean(src));
  // La imagen se ve entera; el hueco que sobra lo rellena una copia difuminada.
  if (src && !video) stage.style.setProperty("--stage-backdrop", `url("${src.replace(/"/g, "%22")}")`);
  else stage.style.removeProperty("--stage-backdrop");
  if (!src) return;
  if (video) {
    player.src = src;
    player.hidden = false;
    syncBackgroundPlayback();
  } else {
    image.src = src;
    image.hidden = false;
  }
}

// El video solo se reproduce en Inicio, con la ventana visible, sin Minecraft
// abierto y si el jugador no pidió reducir animaciones.
export function syncBackgroundPlayback() {
  const player = el<HTMLVideoElement>("#custom-background-video");
  if (player.hidden) return;
  const paused = state.gameRunning || document.hidden || !document.body.classList.contains("home-active")
    || document.documentElement.classList.contains("reduce-motion");
  if (paused) player.pause();
  else void player.play().catch(() => undefined);
}

// ── Vista previa del Inicio desde Owner ────────────────────────────────────
// Guarda cómo estaba la marca y el fondo, aplica la apariencia del borrador y
// lo restaura todo al salir. No cambia nada guardado.
export type HomeSnapshot = { mark: Node[]; hasLogo: boolean; name: string; title: string; accent: string; media: string | null; video: boolean };

export let homePreview: HomeSnapshot | null = null;

// focus "logo" resalta dónde aparece el logo; "background" muestra el fondo.
export function startHomePreview(branding: HomeBranding, focus: "logo" | "background") {
  const mark = el(".brand-mark");
  const image = el<HTMLImageElement>("#custom-background");
  const player = el<HTMLVideoElement>("#custom-background-video");
  homePreview ??= {
    mark: [...mark.childNodes].map(node => node.cloneNode(true)),
    hasLogo: mark.classList.contains("has-logo"),
    name: el(".brand-name").textContent ?? "",
    title: document.title,
    accent: document.documentElement.style.getPropertyValue("--network-accent"),
    media: !player.hidden ? player.getAttribute("src") : !image.hidden ? image.getAttribute("src") : null,
    video: !player.hidden,
  };
  const root = document.documentElement;
  if (branding.accent && SAFE_COLOR.test(branding.accent)) root.style.setProperty("--network-accent", branding.accent);
  else root.style.removeProperty("--network-accent");
  if (branding.name) el(".brand-name").textContent = branding.name.toUpperCase();
  if (branding.logo) {
    mark.replaceChildren(Object.assign(document.createElement("img"), { src: branding.logo, alt: "" }));
    mark.classList.add("has-logo");
  }
  setStageMedia(branding.background, branding.background?.startsWith("data:video/") ?? false);
  root.classList.add("home-preview");
  root.classList.toggle("home-preview-logo", focus === "logo");
  el("#home-preview-text").textContent = focus === "logo"
    ? (branding.logo ? "Tu logo va en el círculo de arriba a la izquierda; se recorta al centro." : "Todavía no elegiste un logo: se ve el ícono de Valiand.")
    : "Así verán el Inicio tus jugadores con los cambios sin publicar.";
  switchView("home");
}

export function endHomePreview() {
  const saved = homePreview;
  if (!saved) return;
  homePreview = null;
  const root = document.documentElement;
  root.classList.remove("home-preview", "home-preview-logo");
  const mark = el(".brand-mark");
  mark.replaceChildren(...saved.mark);
  mark.classList.toggle("has-logo", saved.hasLogo);
  el(".brand-name").textContent = saved.name;
  document.title = saved.title;
  if (saved.accent) root.style.setProperty("--network-accent", saved.accent);
  else root.style.removeProperty("--network-accent");
  setStageMedia(saved.media, saved.video);
}

export function displayBackground(blob: Blob | null) {
  if (backgroundObjectUrl) {
    URL.revokeObjectURL(backgroundObjectUrl);
    backgroundObjectUrl = null;
  }
  el("#remove-background").hidden = !blob;
  localCover = Boolean(blob);
  if (!blob) {
    // Sin portada propia vuelve el fondo de la red, si hay.
    setStageMedia(state.networkBackground, state.networkBackground?.startsWith("data:video/") ?? false);
    return;
  }
  backgroundObjectUrl = URL.createObjectURL(blob);
  setStageMedia(backgroundObjectUrl, blob.type.startsWith("video/"));
}

export function setupHomeMedia() {
  document.addEventListener("visibilitychange", syncBackgroundPlayback);
  el("#home-preview-exit").addEventListener("click", () => switchView("owner"));
  el<HTMLInputElement>("#background-file").addEventListener("change", async event => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const video = file.type === "video/mp4" || file.type === "video/webm";
    if (!file.type.startsWith("image/") && !video) return showNotice("Selecciona una imagen, GIF o video MP4/WebM.", "error");
    const limit = video ? 50 : 20;
    if (file.size > limit * 1024 * 1024) return showNotice(`El archivo no puede superar ${limit} MB.`, "error");
    try {
      await saveAsset("home-background", file);
      displayBackground(file);
      showNotice("Portada personalizada guardada.", "success");
    } catch (error) {
      showNotice(`No se pudo guardar la portada: ${String(error)}`, "error");
    }
  });
  el("#remove-background").addEventListener("click", async () => {
    try {
      await removeAsset("home-background");
      displayBackground(null);
      showNotice("Portada personalizada eliminada.", "success");
    } catch (error) {
      showNotice(`No se pudo quitar la portada: ${String(error)}`, "error");
    }
  });
}
