// Versión e instancia activas, catálogo de versiones e instancias guardadas.

import { askText, confirmAction, pickFile } from "./dialogs";
import { invoke } from "@tauri-apps/api/core";
import type { Status, MinecraftVersionEntry, SelectedVersionStatus, DownloadMetrics, ManagedInstance } from "./types";
import { state } from "./state";
import { all, el } from "./dom";
import { refreshLogList } from "./library-tools";
import { rememberPersonalMode } from "./network-ui";
import { showNotice, showToast, toolAction } from "./notice";
import { formatMemory, refreshGameModes, showJavaSettings } from "./performance";

export function applyStatus(status: Status) {
  el("#java-status").textContent = status.javaAvailable ? "Listo" : "No detectado";
  el("#mc-status").textContent = status.minecraftDirectory ? status.minecraftVersion : "No detectado";
  el("#mod-status").textContent = status.modInstalled ? "Instalado" : "Pendiente";
  el("#minecraft-path").textContent = status.minecraftDirectory ?? "No se encontró la carpeta de Minecraft";
  el("#minecraft-path").title = status.minecraftDirectory ?? "";
  el("#client-id").textContent = status.clientId;
}

export async function refresh() {
  try {
    const [status, selected] = await Promise.all([
      invoke<Status>("launcher_status"), invoke<SelectedVersionStatus>("selected_version_status")
    ]);
    applyStatus(status);
    all<HTMLButtonElement>(".play-action").forEach(button => button.disabled = false);
    showVersionStatus(selected);
    all<HTMLButtonElement>(".install-action").forEach(button => button.textContent = selected.prepared ? "Reparar" : "Preparar");
    const ready = selected.prepared && status.javaAvailable;
    el("#health-label").textContent = ready ? "LISTO" : "ACCIÓN NECESARIA";
    el("#health-detail").textContent = ready ? `Minecraft ${selected.version} está preparado` : selected.prepared ? "Java necesita reparación" : `Prepara Minecraft ${selected.version}`;
    if (selected.prepared) showNotice(`Minecraft ${selected.version} está preparado.`, "success");
    else showNotice(`Minecraft ${selected.version} aún no está preparado. Jugar lo prepara la primera vez, o puedes hacerlo ahora.`, "neutral", { label: "Preparar ahora", run: installMod });
  } catch (error) {
    showNotice(`No se pudo revisar el sistema: ${String(error)}`, "error");
  }
}

// El aviso superior y el botón Preparar ya dicen si falta preparar; aquí solo se
// muestra qué contiene la versión cuando ya está lista.
export function showVersionStatus(status: SelectedVersionStatus) {
  state.selectedContentCopy = !status.prepared ? "" : status.mode === "valiand" ? "Valiand completo" : status.mode === "fabric" ? `Fabric · ${status.modCount} mods` : status.mode === "vanilla" ? "Vanilla preparado" : "";
  el("#version-compatibility").textContent = state.selectedContentCopy;
}

export async function installMod() {
  if (state.installInProgress) {
    showToast("La preparación ya está en curso.", "error");
    return false;
  }
  state.installInProgress = true;
  showNotice(`Preparando Minecraft ${state.selectedMinecraftVersion}…`);
  all<HTMLButtonElement>(".install-action").forEach(button => button.disabled = true);
  const metricsTimer = window.setInterval(async () => {
    try {
      const metrics = await invoke<DownloadMetrics>("download_metrics");
      if (!metrics.totalBytes) return;
      const downloaded = (metrics.downloadedBytes / 1048576).toFixed(1);
      const total = (metrics.totalBytes / 1048576).toFixed(1);
      const speed = (metrics.bytesPerSecond / 1048576).toFixed(1);
      el("#launch-detail").textContent = `${downloaded} / ${total} MB · ${speed} MB/s`;
    } catch { /* The native core may still be starting. */ }
  }, 400);
  try {
    const path = await invoke<string>("install_selected_version");
    state.selectedInstanceId = state.selectedMinecraftVersion;
    await refreshManagedInstances(state.selectedInstanceId);
    await refresh();
    showNotice(`Instalación completada: ${path}`, "success");
    all<HTMLButtonElement>(".play-action").forEach(button => button.disabled = false);
    return true;
  } catch (error) {
    showNotice(`No se pudo instalar: ${String(error)}`, "error");
    return false;
  } finally {
    state.installInProgress = false;
    window.clearInterval(metricsTimer);
    all<HTMLButtonElement>(".install-action").forEach(button => button.disabled = false);
  }
}

// Solo lee la selección guardada en este equipo: no depende de internet, así
// que el resto de controles se activan de inmediato.
export async function loadSelectedVersion() {
  const selector = el<HTMLSelectElement>("#minecraft-version");
  try {
    const selected = await invoke<string>("selected_version");
    if (![...selector.options].some(option => option.value === selected)) {
      selector.append(Object.assign(document.createElement("option"), { value: selected, textContent: selected }));
    }
    selector.value = selected;
    state.selectedMinecraftVersion = selected;
    state.selectedInstanceId = selected;
    all(".selected-version-label").forEach(label => label.textContent = selected);
    const initialStatus = await invoke<SelectedVersionStatus>("selected_version_status");
    all<HTMLButtonElement>(".play-action").forEach(button => button.disabled = false);
    showVersionStatus(initialStatus);
  } catch (error) {
    showNotice(`No se pudo leer la versión seleccionada: ${String(error)}`, "error");
  }
  bindVersionSelector(selector);
}

// Descarga el catálogo oficial de Mojang en segundo plano para llenar el selector.
export async function loadVersionCatalog() {
  try {
    state.versionCatalog = await invoke<MinecraftVersionEntry[]>("version_catalog");
    renderVersionOptions();
  } catch (error) {
    // En modo red el selector de versiones está oculto: no se avisa al jugador.
    if (document.body.classList.contains("network-mode")) console.warn("No se pudo cargar el catálogo oficial", error);
    else showNotice(`No se pudo cargar el catálogo oficial de versiones: ${String(error)}`, "error");
  }
}

// Por defecto solo se listan las versiones estables (las más nuevas primero).
// Snapshots, betas y alphas aparecen con "Mostrar snapshots y versiones antiguas".
export function renderVersionOptions() {
  const selector = el<HTMLSelectElement>("#minecraft-version");
  // El jugador pudo cambiar de versión mientras se descargaba el catálogo.
  if (selector.disabled || !state.versionCatalog.length) return;
  const showAll = el<HTMLInputElement>("#show-snapshots").checked;
  const option = (version: MinecraftVersionEntry) => Object.assign(document.createElement("option"), {
    value: version.id,
    textContent: `${version.id}${version.id === "1.21.11" ? " · Predeterminada" : ""}${version.installed ? " · Descargada" : ""}`,
  });
  const releases = state.versionCatalog.filter(version => version.versionType === "release");
  let children: HTMLElement[];
  if (!showAll) {
    children = releases.map(option);
  } else {
    const groupNames: Record<string, string> = { release: "Versiones estables", snapshot: "Snapshots", old_beta: "Beta históricas", old_alpha: "Alpha históricas" };
    const order = ["release", "snapshot", "old_beta", "old_alpha"];
    const types = [...new Set(state.versionCatalog.map(version => version.versionType))]
      .sort((a, b) => (order.indexOf(a) + 1 || order.length + 1) - (order.indexOf(b) + 1 || order.length + 1));
    children = types.map(type => {
      const group = document.createElement("optgroup");
      group.label = groupNames[type] ?? type;
      group.append(...state.versionCatalog.filter(version => version.versionType === type).map(option));
      return group;
    });
  }
  const current = state.selectedMinecraftVersion;
  selector.replaceChildren(...children);
  // La versión elegida sigue visible aunque sea un snapshot y estén ocultos.
  if (![...selector.options].some(item => item.value === current)) {
    const entry = state.versionCatalog.find(version => version.id === current);
    selector.prepend(entry ? option(entry) : Object.assign(document.createElement("option"), { value: current, textContent: current }));
  }
  selector.value = current;
}

export function bindVersionSelector(selector: HTMLSelectElement) {
  selector.addEventListener("change", async () => {
    const previous = state.selectedMinecraftVersion;
    selector.disabled = true;
    try {
      const version = await invoke<string>("select_version", { version: selector.value });
      rememberPersonalMode();
      state.selectedMinecraftVersion = version;
      state.selectedInstanceId = version;
      await refreshManagedInstances(version);
      all(".selected-version-label").forEach(label => label.textContent = version);
      const status = await invoke<SelectedVersionStatus>("selected_version_status");
      showVersionStatus(status);
      all<HTMLButtonElement>(".play-action").forEach(button => button.disabled = false);
      showNotice(`Versión ${version} seleccionada. Prepara la instancia antes de jugar.`);
    } catch (error) {
      selector.value = previous;
      showNotice(`No se pudo cambiar de versión: ${String(error)}`, "error");
    } finally {
      selector.disabled = false;
    }
  });
}

export async function refreshManagedInstances(preferred?: string) {
  const selector = el<HTMLSelectElement>("#managed-instance");
  const instances = await invoke<ManagedInstance[]>("managed_instances");
  selector.replaceChildren(...instances.map(instance => Object.assign(document.createElement("option"), { value:instance.id, textContent:`${instance.name} · ${instance.minecraftVersion}` })));
  if (!instances.length) selector.append(Object.assign(document.createElement("option"), { value: "", textContent: "Aún no hay instancias" }));
  selector.disabled = !instances.length;
  const desired = preferred ?? state.selectedInstanceId;
  if (instances.some(instance => instance.id === desired)) selector.value = desired;
  else if (instances.some(instance => instance.id === state.selectedMinecraftVersion)) selector.value = state.selectedMinecraftVersion;
  state.selectedInstanceId = selector.value || state.selectedMinecraftVersion;
  state.activeInstance = instances.find(instance => instance.id === state.selectedInstanceId) ?? null;
  el("#instance-mode").textContent = state.activeInstance
    ? "Cada instancia guarda sus propios mods y ajustes."
    : `Se crea al preparar Minecraft ${state.selectedMinecraftVersion}.`;
  showJavaSettings();
  void refreshGameModes();
  void refreshLogList();
  if (state.activeInstance) {
    el("#instance-name").textContent = state.activeInstance.name;
    el<HTMLInputElement>("#memory").value = String(Math.round(state.activeInstance.memoryMb / 1024));
    el<HTMLOutputElement>("#memory-value").value = formatMemory(state.activeInstance.memoryMb);
  } else {
    el("#instance-name").textContent = `Minecraft ${state.selectedMinecraftVersion}`;
  }
}

export function setupInstances() {
  all(".install-action").forEach(button => button.addEventListener("click", installMod));
  el<HTMLSelectElement>("#managed-instance").addEventListener("change", async event => {
    const selector = event.target as HTMLSelectElement;
    const id = selector.value;
    if (!id) return;
    const previousId = state.selectedInstanceId;
    selector.disabled = true;
    try {
      const version = await invoke<string>("select_managed_instance", { id });
      state.selectedInstanceId = id;
      if (!id.startsWith("server-")) rememberPersonalMode();
      state.selectedMinecraftVersion = version;
      await refreshManagedInstances(id);
      el<HTMLSelectElement>("#minecraft-version").value = version;
      all(".selected-version-label").forEach(label => label.textContent = version);
      await refresh();
    } catch (error) {
      selector.value = previousId;
      showNotice(`No se pudo seleccionar la instancia: ${String(error)}`, "error");
    } finally {
      selector.disabled = false;
    }
  });
  toolAction("#duplicate-instance", async () => { const name = await askText("Nombre de la copia", `Copia de ${state.selectedInstanceId}`); if (!name) return; const id = `${state.selectedMinecraftVersion}-${Date.now()}`; try { await invoke("duplicate_managed_instance", { sourceId:state.selectedInstanceId, newId:id, newName:name }); await refreshManagedInstances(id); state.selectedInstanceId = id; await invoke("select_managed_instance", { id }); showNotice("Instancia duplicada y seleccionada.", "success"); } catch (error) { showNotice(String(error), "error"); } });
  toolAction("#import-instance", async () => { const archivePath = await pickFile("Instancia de Valiand", "valiandpack"); if (!archivePath) return; const id = `${state.selectedMinecraftVersion}-import-${Date.now()}`; try { await invoke("import_instance", { archivePath, newId:id, version:state.selectedMinecraftVersion }); await refreshManagedInstances(id); state.selectedInstanceId = id; await invoke("select_managed_instance", { id }); showNotice("Paquete importado y aislado correctamente.", "success"); } catch (error) { showNotice(String(error), "error"); } });
  toolAction("#delete-instance", async () => { if (!state.selectedInstanceId || !(await confirmAction(`¿Eliminar ${state.selectedInstanceId} y sus archivos?`, "Eliminar", true))) return; try { await invoke("delete_managed_instance", { id:state.selectedInstanceId, deleteFiles:true }); await invoke("select_version", { version:state.selectedMinecraftVersion }); state.selectedInstanceId = state.selectedMinecraftVersion; await refreshManagedInstances(); showNotice("Instancia eliminada.", "success"); } catch (error) { showNotice(String(error), "error"); } });
  const showSnapshots = el<HTMLInputElement>("#show-snapshots");
  showSnapshots.checked = localStorage.getItem("valiand.showSnapshots") === "true";
  showSnapshots.addEventListener("change", () => {
    localStorage.setItem("valiand.showSnapshots", String(showSnapshots.checked));
    renderVersionOptions();
  });
}
