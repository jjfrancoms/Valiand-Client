// Servidores guardados por el jugador.

import { confirmAction } from "./dialogs";
import { invoke } from "@tauri-apps/api/core";
import type { SavedServer, ServerStatus } from "./types";
import { state } from "./state";
import { el } from "./dom";
import { requestMinecraftLaunch } from "./launch";
import { showNotice, showToast } from "./notice";


export let savedServerCount = 0;

export async function pingServerRow(server: SavedServer, row: HTMLElement) {
  const label = row.querySelector<HTMLElement>(".server-state")!;
  const motd = row.querySelector<HTMLElement>(".server-motd")!;
  const icon = row.querySelector<HTMLElement>(".server-icon")!;
  label.textContent = "Comprobando…";
  delete row.dataset.online;
  try {
    const status = await invoke<ServerStatus>("ping_server", { address: server.address });
    row.dataset.online = String(status.online);
    if (!status.online) {
      label.textContent = status.error ?? "Sin respuesta";
      motd.textContent = "";
      return;
    }
    label.textContent = `${status.latencyMs ?? "?"} ms · ${status.playersOnline}/${status.playersMax} jugadores · ${status.version}`;
    motd.textContent = status.motd;
    if (status.favicon?.startsWith("data:image/png;base64,")) {
      const image = Object.assign(document.createElement("img"), { src: status.favicon, alt: "" });
      image.className = "server-icon";
      icon.replaceWith(image);
    }
  } catch (error) {
    row.dataset.online = "false";
    label.textContent = String(error);
  }
}

export async function refreshServers(ping = true) {
  const list = el("#server-list");
  try {
    const servers = await invoke<SavedServer[]>("list_servers");
    savedServerCount = servers.length;
    updatePingAllButton();
    if (!servers.length) {
      list.replaceChildren(Object.assign(document.createElement("p"), { className: "muted-copy", textContent: "Todavía no añadiste servidores. Pulsa Añadir servidor para guardar uno." }));
      return;
    }
    list.replaceChildren(...servers.map(server => {
      const row = document.createElement("div"); row.className = "server-entry";
      const icon = Object.assign(document.createElement("div"), { className: "server-icon", textContent: server.name.slice(0, 1).toUpperCase() });
      const copy = document.createElement("div");
      const name = Object.assign(document.createElement("strong"), { textContent: server.name });
      const address = Object.assign(document.createElement("small"), { textContent: server.address });
      const motd = Object.assign(document.createElement("small"), { className: "server-motd" });
      const label = Object.assign(document.createElement("small"), { className: "server-state", textContent: "Sin comprobar" });
      copy.append(name, address, motd, label);
      const actions = document.createElement("div"); actions.className = "actions";
      const refreshButton = Object.assign(document.createElement("button"), { className: "secondary", textContent: "Ping" });
      refreshButton.addEventListener("click", () => void pingServerRow(server, row));
      const join = Object.assign(document.createElement("button"), { className: "primary", textContent: "Jugar" });
      join.addEventListener("click", () => { state.pendingServer = server; void requestMinecraftLaunch(); });
      const remove = Object.assign(document.createElement("button"), { className: "secondary danger-action", textContent: "Quitar" });
      remove.addEventListener("click", async () => {
        if (!(await confirmAction(`¿Quitar ${server.name} de la lista?`, "Quitar", true))) return;
        try { await invoke("remove_server", { id: server.id }); await refreshServers(false); }
        catch (error) { showNotice(String(error), "error"); }
      });
      actions.append(refreshButton, join, remove);
      row.append(icon, copy, actions);
      if (ping) void pingServerRow(server, row);
      return row;
    }));
  } catch (error) {
    list.textContent = `No se pudo leer la lista: ${String(error)}`;
  }
}

// "Actualizar todos" solo aparece si hay algo que comprobar: servidores propios
// visibles o servidores de la red oficial.
export function updatePingAllButton() {
  // La red tiene su propio «Comprobar estado» en el encabezado de la lista.
  const personal = savedServerCount > 0 && !document.body.classList.contains("network-mode");
  el<HTMLButtonElement>("#ping-all-servers").hidden = !personal;
}

export function showServerForm(visible: boolean) {
  el("#server-form-panel").hidden = !visible;
  el<HTMLButtonElement>("#show-server-form").hidden = visible;
  el("#server-feedback").textContent = "";
  if (visible) el<HTMLInputElement>("#server-name").focus();
}

export function setupServers() {
  el<HTMLFormElement>("#server-form").addEventListener("submit", async event => {
    event.preventDefault();
    const name = el<HTMLInputElement>("#server-name");
    const address = el<HTMLInputElement>("#server-address");
    try {
      const saved = await invoke<SavedServer>("save_server", { name: name.value, address: address.value });
      name.value = ""; address.value = "";
      showServerForm(false);
      showToast(`${saved.name} añadido.`, "success");
      await refreshServers();
    } catch (error) {
      el("#server-feedback").textContent = String(error);
    }
  });
  el("#show-server-form").addEventListener("click", () => showServerForm(true));
  el("#cancel-server-form").addEventListener("click", () => showServerForm(false));
  el("#ping-all-servers").addEventListener("click", () => void refreshServers());
}
