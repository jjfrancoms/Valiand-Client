// Skins: vista previa 3D, cabezas y cuerpos en caché.

import { invoke } from "@tauri-apps/api/core";
import { paintAvatar, renderSkinBody, renderSkinHead, SkinViewer } from "./skin-head";
import type { MinecraftSession } from "./types";
import { state } from "./state";
import { el } from "./dom";
import { saveAsset } from "./home-media";
import { showNotice } from "./notice";

// Skin importada en este equipo; se usa en la vista previa cuando no hay cuenta activa.
export function displaySkin(blob: Blob | null, name = "Skin importada", slim?: boolean) {
  if (!blob) return;
  el("#skin-name").textContent = name;
  if (state.previewOwner !== "local") resetSkinModel();
  state.previewOwner = "local";
  void showSkinModel(blob, slim, () => !state.minecraftSession);
}

// Vista previa que se gira con el puntero. La imagen fija guardada se muestra
// mientras llega la skin, y el visor la reemplaza en cuanto puede dibujarla.
export let skinViewerInstance: SkinViewer | null = null;

export const skinViewer = () => (skinViewerInstance ??= new SkinViewer(el(".skin-canvas")));

export let previewSkin: Blob | null = null;


export function resetSkinModel() {
  void skinViewerInstance?.setSkin(null);
  previewSkin = null;
}

export async function showSkinModel(png: Blob, slim: boolean | undefined, stillWanted: () => boolean) {
  const viewer = skinViewer();
  const shown = await viewer.setSkin(png, slim);
  if (!stillWanted()) return;
  if (!shown) return;
  previewSkin = png;
  const canvas = el(".skin-canvas");
  canvas.style.removeProperty("background-image");
  canvas.classList.add("has-skin");
  el<HTMLInputElement>("#skin-slim").checked = viewer.isSlim;
}

// Cabeza y cuerpo 3D de la skin que cada cuenta tiene puesta en Minecraft. Se
// guardan en localStorage para mostrarlos al instante (también sin internet) y
// la skin se vuelve a pedir una vez por arranque por si cambió.
export type SkinView = "head" | "body";

export const skinRenderers: Record<SkinView, (png: Blob) => Promise<string>> = { head: renderSkinHead, body: png => renderSkinBody(png) };

export const skinViewKey = (view: SkinView, uuid: string) => `valiand.${view}.${uuid.replace(/-/g, "")}`;

export const skinTextureRequests = new Map<string, Promise<Blob | null>>();

export const skinViewRequests = new Map<string, Promise<string | null>>();

export const cachedSkinView = (view: SkinView, uuid: string) => localStorage.getItem(skinViewKey(view, uuid));

export function storeSkinView(view: SkinView, uuid: string, image: string | null) {
  try {
    if (image) localStorage.setItem(skinViewKey(view, uuid), image);
    else localStorage.removeItem(skinViewKey(view, uuid));
  } catch { /* sin espacio: se queda la inicial o el marcador */ }
}

// Skin de la cuenta en Mojang; null si usa la skin por defecto.
export function accountSkinTexture(uuid: string): Promise<Blob | null> {
  let request = skinTextureRequests.get(uuid);
  if (!request) {
    request = invoke<number[]>("minecraft_skin_texture", { uuid })
      .then(bytes => new Blob([new Uint8Array(bytes)], { type: "image/png" }))
      .catch(error => { if (String(error).includes("por defecto")) return null; throw error; });
    skinTextureRequests.set(uuid, request);
  }
  return request;
}

export function accountSkinView(view: SkinView, uuid: string): Promise<string | null> {
  const key = `${view}:${uuid}`;
  let request = skinViewRequests.get(key);
  if (!request) {
    request = accountSkinTexture(uuid)
      .then(skin => (skin ? skinRenderers[view](skin) : null))
      .then(image => { storeSkinView(view, uuid, image); return image; })
      // Si falló la red o la imagen, se queda lo último que se guardó.
      .catch(() => cachedSkinView(view, uuid));
    skinViewRequests.set(key, request);
  }
  return request;
}

// Tras subir una skin, Mojang tarda en publicarla: se usa lo dibujado con el archivo subido.
export function setAccountSkinView(view: SkinView, uuid: string, image: string) {
  storeSkinView(view, uuid, image);
  skinViewRequests.set(`${view}:${uuid}`, Promise.resolve(image));
}

export function paintSkinPreview(body: string | null) {
  const canvas = el(".skin-canvas");
  // Si el visor ya dibuja la skin, la imagen fija no hace falta.
  if (skinViewerInstance?.hasSkin) return;
  if (body) {
    canvas.style.backgroundImage = `url("${body}")`;
    canvas.classList.add("has-skin");
  } else {
    canvas.style.removeProperty("background-image");
    canvas.classList.remove("has-skin");
  }
}

export function accountAvatarNodes() {
  return [el(".avatar"), el("#menu-account-avatar"), el(".large-avatar")];
}

export function showAccountHead(session: MinecraftSession) {
  const letter = session.username.slice(0, 1).toUpperCase();
  const paint = (head: string | null) => accountAvatarNodes().forEach(node => paintAvatar(node, letter, head));
  const current = () => state.minecraftSession?.uuid === session.uuid;
  paint(cachedSkinView("head", session.uuid));
  void accountSkinView("head", session.uuid).then(head => { if (current()) paint(head); });
  // La vista previa de la cuenta muestra el cuerpo completo de la skin que tiene puesta.
  if (state.previewOwner !== session.uuid) resetSkinModel();
  state.previewOwner = session.uuid;
  paintSkinPreview(cachedSkinView("body", session.uuid));
  void accountSkinView("body", session.uuid).then(body => { if (current()) paintSkinPreview(body); });
  void accountSkinTexture(session.uuid).then(png => { if (png && current()) void showSkinModel(png, undefined, current); }).catch(() => undefined);
}

export function setupSkin() {
  // Brazos delgados: cambia la vista previa al momento y, con una cuenta
  // activa, vuelve a subir la misma skin a Mojang con el otro modelo.
  const slimToggle = el<HTMLInputElement>("#skin-slim");
  slimToggle.addEventListener("change", async () => {
    const slim = slimToggle.checked;
    skinViewer().setSlim(slim);
    const session = state.minecraftSession;
    const skin = previewSkin;
    if (!session || !skin) return;
    slimToggle.disabled = true;
    showNotice(slim ? "Cambiando a brazos delgados…" : "Cambiando a brazos normales…");
    try {
      const png = Array.from(new Uint8Array(await skin.arrayBuffer()));
      await invoke<string>("upload_minecraft_skin", { png, slim });
      const [head, body] = await Promise.all([renderSkinHead(skin), renderSkinBody(skin, slim)]);
      setAccountSkinView("head", session.uuid, head);
      setAccountSkinView("body", session.uuid, body);
      showNotice(`Modelo de brazos ${slim ? "delgados" : "normales"} guardado en tu cuenta. Se verá al entrar al juego.`, "success");
    } catch (error) {
      slimToggle.checked = !slim;
      skinViewer().setSlim(!slim);
      showNotice(`No se pudo cambiar el modelo: ${String(error)}`, "error");
    } finally {
      slimToggle.disabled = false;
    }
  });
  el<HTMLInputElement>("#skin-file").addEventListener("change", async event => {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const input = event.target as HTMLInputElement;
    input.value = "";
    if (file.type !== "image/png") return showNotice("Las skins deben estar en formato PNG.", "error");
    // El backend usa la cuenta activa y avisa si no hay sesión iniciada.
    const slim = el<HTMLInputElement>("#skin-slim").checked;
    showNotice("Subiendo la skin a tu cuenta de Minecraft…");
    try {
      const png = Array.from(new Uint8Array(await file.arrayBuffer()));
      const message = await invoke<string>("upload_minecraft_skin", { png, slim });
      await saveAsset("local-skin", file);
      localStorage.setItem("valiand.skinName", file.name);
      el("#skin-name").textContent = file.name;
      // Mojang tarda en publicar la skin nueva, así que cabeza y cuerpo se arman con el archivo subido.
      const session = state.minecraftSession;
      if (session) {
        skinTextureRequests.set(session.uuid, Promise.resolve(file));
        void Promise.all([renderSkinHead(file), renderSkinBody(file, slim)]).then(([head, body]) => {
          setAccountSkinView("head", session.uuid, head);
          setAccountSkinView("body", session.uuid, body);
          if (state.minecraftSession?.uuid === session.uuid) showAccountHead(session);
        }).catch(() => undefined);
        void showSkinModel(file, slim, () => state.minecraftSession?.uuid === session.uuid);
      } else {
        displaySkin(file, file.name, slim);
      }
      showNotice(`${message}. Se verá al entrar al juego.`, "success");
    } catch (error) {
      showNotice(`No se pudo subir la skin: ${String(error)}`, "error");
    }
  });
}
