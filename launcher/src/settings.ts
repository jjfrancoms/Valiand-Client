// Preferencias del launcher y enlaces.

import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { getVersion } from "@tauri-apps/api/app";
import { state } from "./state";
import { el } from "./dom";
import { syncBackgroundPlayback } from "./home-media";
import { applyNetworkMode } from "./network-ui";
import { showNotice } from "./notice";
import { DISCORD_INVITE_URL, GITHUB_REPOSITORY_URL, isDiscordInvite } from "./views";



export function setupSettings() {
  el("#clean-caches").addEventListener("click", async () => {
    try { showNotice(await invoke<string>("clean_safe_caches", { instanceId: state.selectedInstanceId }), "success"); }
    catch (error) { showNotice(`No se pudo limpiar: ${String(error)}`, "error"); }
  });
  // Preferencias del launcher: se guardan en este equipo.
  const bindPreference = (selector: string, key: string, fallback: boolean, apply?: (on: boolean) => void) => {
    const input = el<HTMLInputElement>(selector);
    const stored = localStorage.getItem(key);
    input.checked = stored === null ? fallback : stored === "true";
    apply?.(input.checked);
    input.addEventListener("change", () => {
      localStorage.setItem(key, String(input.checked));
      apply?.(input.checked);
    });
  };
  bindPreference("#keep-open", "valiand.keepOpen", true);
  bindPreference("#large-text", "valiand.largeText", false, on => document.documentElement.classList.toggle("large-text", on));
  bindPreference("#reduce-motion", "valiand.reduceMotion", false, on => {
    document.documentElement.classList.toggle("reduce-motion", on);
    syncBackgroundPlayback();
  });

  // La etiqueta de versión toma la del launcher instalado, no un texto fijo.
  void getVersion().then(version => {
    el("#launcher-version").textContent = `v${version}`;
    el("#launcher-about-version").textContent = `Valiand Client ${version}`;
  }).catch(() => undefined);
  const openLink = (url: string) => openUrl(url).catch(error => showNotice(`No se pudo abrir el enlace: ${String(error)}`, "error"));
  const discord = el<HTMLButtonElement>("#open-discord");
  // La invitación que publicó la red (Owner › Tu red › Discord) manda; si no
  // hay, se usa la del launcher.
  const discordInvite = () => state.network?.discordInvite ?? DISCORD_INVITE_URL;
  discord.hidden = !isDiscordInvite(discordInvite());
  discord.addEventListener("click", () => void openLink(discordInvite()));
  el("#open-github").addEventListener("click", () => void openLink(GITHUB_REPOSITORY_URL));
  localStorage.removeItem("valiand.compact");

  const prefetchToggle = el<HTMLInputElement>("#network-prefetch");
  prefetchToggle.checked = localStorage.getItem("valiand.networkPrefetch") !== "false";
  prefetchToggle.addEventListener("change", () => localStorage.setItem("valiand.networkPrefetch", String(prefetchToggle.checked)));
  const advancedToggle = el<HTMLInputElement>("#advanced-tools");
  advancedToggle.checked = localStorage.getItem("valiand.advancedTools") === "true";
  advancedToggle.addEventListener("change", () => {
    localStorage.setItem("valiand.advancedTools", String(advancedToggle.checked));
    applyNetworkMode();
  });
}
