// Conexión con GitHub: estado, token y desconexión.

import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { S } from "./state";
import { resetDraft } from "./panel";
import type { OwnerStatus } from "./types";
import { el } from "./ui";

export const GITHUB_TOKEN_PAGE = "https://github.com/settings/personal-access-tokens/new";

export function openGitHub(url: string | null | undefined) {
  if (url && url.startsWith("https://github.com/")) void openUrl(url);
}

// ── Estado de conexión ─────────────────────────────────────────────────────
export function applyStatus() {
  const nav = el<HTMLButtonElement>("#owner-nav");
  nav.hidden = !S.status.connected;
  const card = el("#owner-connect-card");
  card.classList.toggle("advanced-only", !S.status.connected);
  // Ya conectado, el panel está en la pestaña Owner; aquí solo se ofrece conectar.
  card.hidden = S.status.connected;
  el("#owner-connect-title").textContent = S.status.connected ? `Conectado como ${S.status.login}` : "Administra tu red desde aquí";
  // Solo se muestra texto debajo si hubo un error al conectar.
  el("#owner-connect-copy").textContent = S.status.connected ? "" : S.status.error ?? "";
  el("#owner-connect").textContent = S.status.connected ? "Abrir panel" : "Conectar GitHub";
}

export async function refreshStatus() {
  try { S.status = await invoke<OwnerStatus>("owner_status"); } catch (error) { S.status = { connected: false, login: null, repository: null, error: String(error) }; }
  applyStatus();
}

export function openTokenDialog() {
  const dialog = el<HTMLDialogElement>("#owner-token-dialog");
  el<HTMLInputElement>("#owner-token").value = "";
  el("#owner-token-error").textContent = "";
  el("#owner-token-repo").textContent = S.status.repository ?? "el repositorio de tu red";
  dialog.showModal();
}

export async function connect() {
  const tokenInput = el<HTMLInputElement>("#owner-token");
  const submit = el<HTMLButtonElement>("#owner-token-submit");
  submit.disabled = true;
  el("#owner-token-error").textContent = "Comprobando el acceso…";
  try {
    S.status = await invoke<OwnerStatus>("owner_connect", { token: tokenInput.value });
    tokenInput.value = "";
    el<HTMLDialogElement>("#owner-token-dialog").close();
    applyStatus();
    S.hooks.toast(`Conectado como ${S.status.login}.`);
    S.hooks.openView("owner");
  } catch (error) {
    el("#owner-token-error").textContent = String(error);
  } finally {
    submit.disabled = false;
  }
}

export async function disconnect() {
  try { await invoke("owner_disconnect"); } catch (error) { S.hooks.notice(String(error), "error"); return; }
  S.status = { connected: false, login: null, repository: S.status.repository, error: null };
  S.original = null; S.network = null; S.servers.clear(); resetDraft();
  applyStatus();
  S.hooks.openView("settings");
  S.hooks.toast("Se borró el acceso de GitHub de este equipo.");
}
