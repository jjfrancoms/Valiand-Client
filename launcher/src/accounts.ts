// Cuentas: Microsoft, sin conexión, bienvenida y cuentas guardadas.

import { confirmAction } from "./dialogs";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { paintAvatar } from "./skin-head";
import type { LoginStart, MinecraftSession, OfflineAvailability, StoredAccount } from "./types";
import { state } from "./state";
import { all, el, setButtonLabel } from "./dom";
import { loadAsset } from "./home-media";
import { showNotice, showToast } from "./notice";
import { accountAvatarNodes, accountSkinView, cachedSkinView, displaySkin, paintSkinPreview, resetSkinModel, showAccountHead } from "./skin-ui";
import { switchView } from "./views";

export function applyMinecraftSession(session: MinecraftSession) {
  state.minecraftSession = session;
  // Con la sesión al día no hace falta ningún botón aquí: «Reconectar» solo
  // aparece si la sesión caduca (lo decide refreshAccounts).
  setAccountAction(null);
  el(".account strong").textContent = session.username;
  const kind = session.offline ? "Offline" : "Minecraft Java";
  el(".account small").textContent = kind;
  showAccountHead(session);
  el("#menu-account-name").textContent = session.username;
  el("#menu-account-sub").textContent = kind;
  el("#menu-logout").hidden = false;
  el("#menu-login-label").textContent = "Añadir cuenta";
  el("#account-name").textContent = session.username;
  setAccountStatus(session.offline ? "Jugando offline · solo un jugador y servidores en modo offline" : "Microsoft conectado · Minecraft Java verificado");
  hideWelcome();
}

// ── Bienvenida ──────────────────────────────────────────────────────────────
export function hideWelcome() {
  el("#welcome").hidden = true;
  document.body.classList.remove("welcome-active");
}

export async function showWelcome() {
  el("#welcome-error").textContent = "";
  el("#welcome").hidden = false;
  document.body.classList.add("welcome-active");
  let availability: OfflineAvailability = { available: false, accounts: [] };
  try { availability = await invoke<OfflineAvailability>("offline_availability"); } catch { /* se queda sin offline */ }
  // El invitado se ve siempre, pero solo se puede usar si este equipo ya
  // verificó una cuenta con Minecraft Java.
  el<HTMLInputElement>("#welcome-offline-name").disabled = !availability.available;
  el("#welcome-guest-help").hidden = !availability.available;
  el("#welcome-offline-locked").hidden = availability.available;
  const accounts = el("#welcome-offline-accounts");
  accounts.replaceChildren(...availability.accounts.map(account => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.textContent = `Continuar como ${account.username} sin internet`;
    button.addEventListener("click", () => void startOffline({ uuid: account.uuid }));
    return button;
  }));
  const name = el<HTMLInputElement>("#welcome-offline-name");
  name.value = localStorage.getItem("valiand.offlineName") ?? "";
  updateGuestButton();
}

// Mismas reglas que Minecraft (y que el launcher al crear la sesión).
const GUEST_NAME = /^[A-Za-z0-9_]{3,16}$/;

export function updateGuestButton() {
  const name = el<HTMLInputElement>("#welcome-offline-name");
  el<HTMLButtonElement>("#welcome-guest").disabled = name.disabled || !GUEST_NAME.test(name.value.trim());
}

export async function startOffline(choice: { uuid?: string; username?: string }) {
  el("#welcome-error").textContent = "";
  try {
    const session = await invoke<MinecraftSession>("start_offline_session", { uuid: choice.uuid ?? null, username: choice.username ?? null });
    if (choice.username) localStorage.setItem("valiand.offlineName", session.username);
    applyMinecraftSession(session);
    showToast(choice.username ? `Jugando como invitado: ${session.username}.` : `Jugando offline como ${session.username}.`);
  } catch (error) {
    el("#welcome-error").textContent = String(error);
  }
}

// Botón de la tarjeta de cuenta: «Iniciar con Microsoft» sin sesión,
// «Reconectar» si caducó y nada cuando todo está bien.
export function setAccountAction(label: string | null) {
  all<HTMLButtonElement>(".login-action").forEach(button => {
    button.hidden = !label;
    if (label) setButtonLabel(button, label);
  });
}

export function setAccountStatus(text: string, warning = false) {
  const copy = el("#account-status-copy");
  copy.textContent = text;
  copy.classList.toggle("account-warning", warning);
}

export function clearMinecraftSession() {
  state.minecraftSession = null;
  setAccountAction("Iniciar con Microsoft");
  el(".account strong").textContent = "Sin sesión";
  el(".account small").textContent = "Cuenta Microsoft";
  accountAvatarNodes().forEach(node => paintAvatar(node, "?", null));
  // Sin cuenta, la vista previa vuelve a la skin importada en este equipo, si hay.
  resetSkinModel();
  state.previewOwner = null;
  paintSkinPreview(null);
  void loadAsset("local-skin").then(skin => displaySkin(skin, localStorage.getItem("valiand.skinName") ?? "Skin importada")).catch(() => undefined);
  el("#menu-account-name").textContent = "Sin sesión";
  el("#menu-account-sub").textContent = "Cuenta Microsoft";
  el("#menu-logout").hidden = true;
  el("#menu-login-label").textContent = "Iniciar sesión";
  el("#account-name").textContent = "Sin sesión iniciada";
  setAccountStatus("Conecta la cuenta que compró Minecraft Java. Valiand nunca recibe ni guarda tu contraseña.");
}

// Deja la cuenta guardada pero sin usar; está en el menú del avatar.
export async function logoutAccount() {
  try {
    showNotice(await invoke<string>("logout_minecraft_account"), "success");
    clearMinecraftSession();
    void showWelcome();
    await refreshAccounts();
  } catch (error) {
    showNotice(String(error), "error");
  }
}

export async function useAccount(account: StoredAccount) {
  try {
    applyMinecraftSession(await invoke<MinecraftSession>("switch_minecraft_account", { uuid: account.uuid }));
    showToast(`Ahora juegas como ${account.username}.`);
  } catch (error) {
    showNotice(`No se pudo cambiar a ${account.username}: ${String(error)}`, "error");
    switchView("account");
  }
  await refreshAccounts();
}

export async function refreshAccounts() {
  const list = el("#account-list");
  const quick = el("#quick-accounts");
  try {
    const accounts = await invoke<StoredAccount[]>("list_minecraft_accounts");
    const others = accounts.filter(account => !account.active);
    const active = accounts.find(account => account.active);
    if (active && !active.ready) {
      setAccountAction("Reconectar");
      setAccountStatus("La sesión caducó: reconéctate para poder jugar.", true);
    } else if (active && state.minecraftSession) {
      setAccountAction(null);
      setAccountStatus("Microsoft conectado · Minecraft Java verificado");
    }
    quick.hidden = others.length === 0;
    quick.replaceChildren(...others.slice(0, 4).map(account => {
      const button = document.createElement("button");
      button.title = account.ready ? `Cambiar a ${account.username}` : `${account.username}: necesita iniciar sesión otra vez`;
      const initial = document.createElement("span");
      const letter = account.username.slice(0, 1).toUpperCase();
      paintAvatar(initial, letter, cachedSkinView("head", account.uuid));
      void accountSkinView("head", account.uuid).then(head => paintAvatar(initial, letter, head));
      button.append(initial, document.createTextNode(account.username));
      button.addEventListener("click", async () => { button.disabled = true; await useAccount(account); });
      return button;
    }));
    if (!accounts.length) { list.innerHTML = '<p class="muted-copy">No hay cuentas guardadas.</p>'; return; }
    list.replaceChildren(...accounts.map(account => {
      const row = document.createElement("div"); row.className = "content-entry";
      const name = document.createElement("strong"); name.textContent = account.username;
      const badge = document.createElement("small");
      badge.textContent = account.active ? "EN USO" : account.ready ? "LISTA" : "INICIA SESIÓN";
      if (account.active) badge.className = "account-in-use";
      const actions = document.createElement("div"); actions.className = "account-actions";
      // La cuenta en uso solo lleva la etiqueta; «Usar» es para las demás.
      if (!account.active) {
        const use = document.createElement("button"); use.className = "secondary"; use.textContent = "Usar";
        use.addEventListener("click", async () => { use.disabled = true; await useAccount(account); });
        actions.append(use);
      }
      const remove = document.createElement("button"); remove.className = "secondary danger-action"; remove.textContent = "Quitar";
      remove.addEventListener("click", async () => {
        if (!(await confirmAction(`¿Quitar ${account.username} de este equipo? Se borrarán sus credenciales guardadas.`, "Quitar", true))) return;
        try {
          showNotice(await invoke<string>("remove_minecraft_account", { uuid: account.uuid }), "success");
          if (account.active) clearMinecraftSession();
        } catch (error) { showNotice(String(error), "error"); }
        await refreshAccounts();
      });
      actions.append(remove);
      row.append(name, badge, actions); return row;
    }));
  } catch (error) { console.warn("No se pudieron leer las cuentas", error); }
}

export async function login() {
  showNotice("Abriendo el inicio de sesión seguro de Microsoft…");
  all<HTMLButtonElement>(".login-action, #welcome-login").forEach(button => button.disabled = true);
  try {
    const start = await invoke<LoginStart>("begin_microsoft_login");
    await openUrl(start.authorizationUrl);
    await invoke("complete_microsoft_login");
    showNotice("Conectando Xbox y Minecraft…");
    const session = await invoke<MinecraftSession>("connect_minecraft");
    showNotice(`Minecraft conectado como ${session.username}.`, "success");
    applyMinecraftSession(session);
    await refreshAccounts();
  } catch (error) {
    showNotice(`No se pudo iniciar sesión: ${String(error)}`, "error");
    if (!el("#welcome").hidden) el("#welcome-error").textContent = `No se pudo iniciar sesión: ${String(error)}`;
  } finally {
    all<HTMLButtonElement>(".login-action, #welcome-login").forEach(button => button.disabled = false);
  }
}

export function setupAccounts() {
  // Restaurar la sesión puede renovar el token por internet: no se espera, para
  // que ningún botón quede bloqueado mientras tanto.
  void (async () => {
    try {
      const restored = await invoke<MinecraftSession | null>("current_minecraft_session")
        ?? await invoke<MinecraftSession | null>("ensure_active_session").catch(() => null);
      if (restored) applyMinecraftSession(restored);
      else void showWelcome();
    } catch (error) {
      console.warn("No se pudo restaurar la sesión", error);
      void showWelcome();
    }
  })();
  el("#welcome-login").addEventListener("click", () => void login());
  el("#welcome-offline-name").addEventListener("input", updateGuestButton);
  el<HTMLFormElement>("#welcome-offline-form").addEventListener("submit", event => {
    event.preventDefault();
    void startOffline({ username: el<HTMLInputElement>("#welcome-offline-name").value.trim() });
  });
  all(".login-action, .login-action-add").forEach(button => button.addEventListener("click", login));
}
