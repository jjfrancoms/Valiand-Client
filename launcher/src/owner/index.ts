// Panel de owner: edita la carpeta network/ del repositorio y la publica con
// un solo commit. La Action "Publish server network" firma y publica; aquí
// nunca se maneja la clave privada.

import { openUrl } from "@tauri-apps/plugin-opener";
import { S } from "./state";
import { GITHUB_TOKEN_PAGE, connect, openTokenDialog, refreshStatus } from "./connection";
import { loadOwnerPanel } from "./panel";
import { publish } from "./publish";
import type { Hooks } from "./types";
import { el } from "./ui";

// Lo que usa el resto del launcher.
export { loadOwnerPanel } from "./panel";
export type { HomeBranding } from "./types";

export async function setupOwner(options: Hooks) {
  S.hooks = options;
  el("#owner-connect").addEventListener("click", () => S.status.connected ? S.hooks.openView("owner") : openTokenDialog());
  el("#owner-token-open").addEventListener("click", () => void openUrl(GITHUB_TOKEN_PAGE));
  el("#owner-token-submit").addEventListener("click", () => void connect());
  el("#owner-token-cancel").addEventListener("click", () => el<HTMLDialogElement>("#owner-token-dialog").close());
  el("#owner-publish-confirm").addEventListener("click", () => void publish());
  el("#owner-publish-cancel").addEventListener("click", () => el<HTMLDialogElement>("#owner-publish-dialog").close());
  await refreshStatus();
  if (document.querySelector(".view.active")?.getAttribute("data-view-panel") === "owner") void loadOwnerPanel();
}
