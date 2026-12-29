// Herramientas de Biblioteca: contenido, copias, verificación, cierres, diagnóstico y registros.

import { confirmAction, saveFile } from "./dialogs";
import { invoke } from "@tauri-apps/api/core";
import type { Diagnostics, RuntimeStatus, ContentEntry, CrashAnalysis, ModrinthHit, BackupEntry, IntegrityReport, LogFile, LogContent } from "./types";
import { state } from "./state";
import { all, copyText, el } from "./dom";
import { repairNetworkInstance } from "./network-ui";
import { showNotice, showToast, toolAction } from "./notice";
import { openSubview } from "./views";

// Mensaje simple dentro del cuerpo de una vista (cargando, vacío o error).
function message(text: string, kind: "muted" | "error" = "muted") {
  return Object.assign(document.createElement("p"), { textContent: text, className: kind === "error" ? "error-copy" : "muted-copy" });
}

function heading(text: string, detail: string) {
  const title = document.createElement("h3"); title.textContent = text;
  const body = document.createElement("p"); body.textContent = detail;
  return [title, body];
}

export async function showInstanceContent() {
  const list = el("#content-list");
  list.replaceChildren(message("Revisando contenido…"));
  try {
    const entries = await invoke<ContentEntry[]>("list_instance_content", { instanceId: state.selectedInstanceId });
    if (!entries.length) {
      list.replaceChildren(Object.assign(document.createElement("p"), { textContent: "Esta instancia todavía no contiene mods, paquetes, shaders ni datapacks.", className: "muted-copy" }));
      return;
    }
    list.replaceChildren(...entries.map(entry => {
      const row = document.createElement("div"); row.className = "content-entry";
      const name = document.createElement("strong"); name.textContent = entry.name;
      const kindLabel: Record<string, string> = { mod: "Mod", resourcepack: "Resource pack", shader: "Shader", datapack: "Datapack" };
      // En los servidores de la red solo los packs y shaders son del jugador.
      const serverManaged = state.selectedInstanceId.startsWith("server-") && entry.kind !== "resourcepack" && entry.kind !== "shader";
      const meta = document.createElement("small"); meta.textContent = `${kindLabel[entry.kind] ?? entry.kind} · ${entry.enabled ? "activo" : "inactivo"} · ${(entry.size / 1048576).toFixed(1)} MB${serverManaged ? " · lo administra el servidor" : ""}`;
      if (serverManaged) { row.append(name, meta); return row; }
      const toggle = document.createElement("button"); toggle.className = entry.enabled ? "secondary" : "primary"; toggle.textContent = entry.enabled ? "Desactivar" : entry.kind === "shader" ? "Usar este shader" : "Activar";
      toggle.addEventListener("click", async () => {
        const runtime = await invoke<RuntimeStatus>("runtime_status").catch(() => null);
        if (runtime?.running) return showToast("Cierra Minecraft antes de cambiar mods, packs o shaders.", "error");
        toggle.disabled = true;
        try {
          await invoke("toggle_instance_content", { instanceId: state.selectedInstanceId, kind: entry.kind, name: entry.name, enabled: !entry.enabled });
          await showInstanceContent();
        } catch (error) { showNotice(`No se pudo cambiar ${entry.name}: ${String(error)}`, "error"); toggle.disabled = false; }
      });
      row.append(name, meta, toggle); return row;
    }));
  } catch (error) { list.replaceChildren(message(`No se pudo leer el contenido: ${String(error)}`, "error")); }
}

export const logKindLabel: Record<string, string> = { launcher: "Launcher", game: "Juego", crash: "Cierre", "jvm-crash": "Cierre de Java" };

export let currentLogText = "";

export async function refreshLogList(preferred?: string) {
  const selector = el<HTMLSelectElement>("#log-file");
  try {
    const files = await invoke<LogFile[]>("list_game_logs", { instanceId: state.selectedInstanceId });
    if (!files.length) {
      selector.replaceChildren(Object.assign(document.createElement("option"), { value: "", textContent: "Sin registros todavía" }));
      el("#log-output").textContent = "";
      el("#log-meta").textContent = "Esta instancia aún no tiene registros. Aparecerán después de abrir Minecraft.";
      el("#copy-log").closest<HTMLElement>(".action-tile")!.hidden = true;
      currentLogText = "";
      return;
    }
    selector.replaceChildren(...files.map(file => Object.assign(document.createElement("option"), {
      value: file.id,
      textContent: `${logKindLabel[file.kind] ?? file.kind} · ${file.label} · ${new Date(file.modified * 1000).toLocaleString()}`,
    })));
    selector.value = files.some(file => file.id === preferred) ? preferred! : files[0].id;
    await showLog(selector.value);
  } catch (error) {
    el("#log-meta").textContent = `No se pudieron listar los registros: ${String(error)}`;
  }
}

export async function showLog(logId: string) {
  if (!logId) return;
  try {
    const content = await invoke<LogContent>("read_game_log", { instanceId: state.selectedInstanceId, logId });
    currentLogText = content.text;
    const output = el("#log-output");
    output.textContent = content.text;
    output.scrollTop = output.scrollHeight;
    el("#log-meta").textContent = `${content.label} · ${(content.size / 1024).toFixed(0)} KB${content.truncated ? " · se muestran los últimos 512 KB" : ""} · tokens y carpeta personal ocultos`;
    el("#copy-log").closest<HTMLElement>(".action-tile")!.hidden = !content.text;
  } catch (error) {
    el("#log-meta").textContent = `No se pudo leer el registro: ${String(error)}`;
  }
}

export async function showBackups() {
  const panel = el("#backups-result");
  panel.replaceChildren(message("Buscando copias…"));
  try {
    const backups = await invoke<BackupEntry[]>("list_instance_backups", { instanceId: state.selectedInstanceId });
    if (!backups.length) {
      panel.replaceChildren(message("Todavía no hay copias de esta instancia. Crea una desde Biblioteca → Crear copia de seguridad."));
      return;
    }
    const list = document.createElement("div"); list.className = "content-list";
    backups.forEach((backup, index) => {
      const row = document.createElement("div"); row.className = "content-entry";
      const copy = document.createElement("div");
      const title = document.createElement("strong"); title.textContent = index === 0 ? "Copia más reciente" : `Copia ${index + 1}`;
      const detail = document.createElement("small"); detail.textContent = `${new Date(backup.createdAt * 1000).toLocaleString()} · ${(backup.size / 1048576).toFixed(1)} MB`;
      copy.append(title, detail);
      const restore = document.createElement("button"); restore.className = "secondary"; restore.textContent = "Restaurar";
      const status = document.createElement("small"); status.className = "row-status"; status.setAttribute("role", "status");
      restore.addEventListener("click", async () => {
        if (!(await confirmAction("Valiand guardará el estado actual y restaurará esta copia. ¿Continuar?"))) return;
        restore.disabled = true;
        status.dataset.kind = "busy"; status.textContent = "Restaurando…";
        try { status.dataset.kind = "ok"; status.textContent = await invoke<string>("restore_instance_backup", { instanceId: state.selectedInstanceId, backupPath: backup.path }); }
        catch (error) { status.dataset.kind = "error"; status.textContent = `No funcionó: ${String(error)}`; }
        finally { restore.disabled = false; }
      });
      row.append(copy, restore, status); list.append(row);
    });
    panel.replaceChildren(list);
  } catch (error) { panel.replaceChildren(message(`No se pudieron leer las copias: ${String(error)}`, "error")); }
}

export async function showCrashAnalysis() {
  const panel = el("#crash-result");
  panel.replaceChildren(message("Buscando el último cierre…"));
  try {
    const report = await invoke<CrashAnalysis>("analyze_latest_crash", { instanceId: state.selectedInstanceId });
    panel.replaceChildren(...heading(report.summary, report.detected
      ? (report.suspectedMods.join(" · ") || "No se identificó un mod concreto; verifica los archivos para repararlos.")
      : "Juega normalmente; no hay ningún cierre que recuperar."));
    if (!report.detected) return;
    const status = document.createElement("small"); status.className = "row-status"; status.setAttribute("role", "status");
    const run = (button: HTMLButtonElement, action: () => Promise<string | void>) => button.addEventListener("click", async () => {
      button.disabled = true; status.dataset.kind = "busy"; status.textContent = "Trabajando…";
      try { const result = await action(); status.dataset.kind = "ok"; status.textContent = result || "Listo."; }
      catch (error) { status.dataset.kind = "error"; status.textContent = `No funcionó: ${String(error)}`; }
      finally { button.disabled = false; }
    });
    const actions = document.createElement("div"); actions.className = "actions";
    const safe = Object.assign(document.createElement("button"), { className: "secondary", textContent: "Activar modo seguro" });
    run(safe, () => invoke<string>("enable_safe_mode", { instanceId: state.selectedInstanceId }));
    const rollback = Object.assign(document.createElement("button"), { className: "secondary", textContent: "Volver a la última copia" });
    run(rollback, async () => {
      const backups = await invoke<BackupEntry[]>("list_instance_backups", { instanceId: state.selectedInstanceId });
      if (!backups[0]) throw new Error("no hay ninguna copia anterior");
      if (!(await confirmAction("Se restaurará la copia más reciente y se guardará el estado actual. ¿Continuar?"))) return "Cancelado.";
      return invoke<string>("restore_instance_backup", { instanceId: state.selectedInstanceId, backupPath: backups[0].path });
    });
    actions.append(safe, rollback);
    panel.append(actions, status);
  } catch (error) { panel.replaceChildren(message(`No se pudo analizar: ${String(error)}`, "error")); }
}

export async function showIntegrity() {
  const panel = el("#verify-result");
  panel.replaceChildren(message("Comprobando archivos…"));
  try {
    const report = await invoke<IntegrityReport>("verify_instance_integrity", { instanceId: state.selectedInstanceId });
    const serverInstance = state.selectedInstanceId.startsWith("server-");
    const extras = report.unmanagedFiles.length
      ? serverInstance ? ` · ${report.unmanagedFiles.length} mods tuyos se apartarán al jugar` : ` · ${report.unmanagedFiles.length} mods personales preservados`
      : "";
    const title = !report.valid ? "La instancia necesita reparación" : report.verifiedFiles ? "Integridad verificada" : "Nada que verificar todavía";
    panel.replaceChildren(...heading(title, `${report.summary}${extras}`));
    if (!report.valid) {
      const repair = Object.assign(document.createElement("button"), { className: "primary", textContent: "Reparar archivos" });
      panel.append(repair);
      // Un servidor de la red se repara sincronizándolo otra vez; el resto, preparando la versión.
      repair.addEventListener("click", () => serverInstance ? void repairNetworkInstance(repair) : all<HTMLButtonElement>(".install-action")[0]?.click());
    }
  } catch (error) { panel.replaceChildren(message(`No se pudo verificar: ${String(error)}`, "error")); }
}

// Diagnóstico: «Ejecutar» lo muestra en su vista y «Guardar» lo genera y lo
// guarda en .txt por su cuenta, sin necesitar que antes se haya ejecutado.
async function collectDiagnosticsText() {
  const report = await invoke<Diagnostics>("collect_diagnostics");
  return [
    `${report.operatingSystem} · ${report.architecture}`,
    report.javaVersion,
    `Fabric: ${report.fabricInstalled ? "OK" : "FALTA"} · API: ${report.fabricApiInstalled ? "OK" : "FALTA"} · Valiand: ${report.valiandInstalled ? "OK" : "FALTA"}`,
    `Directorio: ${report.minecraftDirectory}`,
    "", "Último registro:", report.latestLogTail,
  ].join("\n");
}

export async function showDiagnostics() {
  const meta = el("#diagnostics-meta");
  const output = el<HTMLPreElement>("#diagnostics-output");
  meta.dataset.kind = ""; meta.textContent = "Revisando el equipo…"; output.textContent = "";
  try {
    output.textContent = await collectDiagnosticsText();
    meta.textContent = `Generado ${new Date().toLocaleString()}. Guárdalo en .txt desde Biblioteca para compartirlo.`;
  } catch (error) { meta.dataset.kind = "error"; meta.textContent = `No se pudo generar: ${String(error)}`; }
}

export async function searchMods() {
  const query = el<HTMLInputElement>("#mod-search").value.trim(); if (!query) return;
  const results = el("#mod-search-results"); results.hidden = false; results.textContent = "Buscando…";
  try {
    const hits = await invoke<ModrinthHit[]>("search_modrinth", { query, version: state.selectedMinecraftVersion });
    if (!hits.length) {
      results.textContent = "No se encontraron mods Fabric compatibles con esta versión.";
      return;
    }
    results.replaceChildren(...hits.map(hit => {
      const row = document.createElement("div"); row.className = "content-entry";
      const title = document.createElement("strong"); title.textContent = hit.title;
      const detail = document.createElement("small"); detail.textContent = `${hit.downloads.toLocaleString()} descargas`;
      const install = document.createElement("button"); install.className = "secondary"; install.textContent = "Instalar";
      install.addEventListener("click", async () => { install.disabled = true; try { showNotice(await invoke<string>("install_modrinth", { instanceId: state.selectedInstanceId, version: state.selectedMinecraftVersion, projectId: hit.project_id }), "success"); await showInstanceContent(); } catch (error) { showNotice(String(error), "error"); } finally { install.disabled = false; } });
      row.append(title, detail, install); return row;
    }));
  } catch (error) { results.textContent = `No se pudo buscar: ${String(error)}`; }
}

export function setupLibraryTools() {
  // Acciones que abren su propia vista.
  el("#open-content").addEventListener("click", () => void openSubview("content", showInstanceContent));
  el("#verify-integrity").addEventListener("click", () => void openSubview("verify", showIntegrity));
  el("#restore-instance").addEventListener("click", () => void openSubview("backups", showBackups));
  el("#analyze-crash").addEventListener("click", () => void openSubview("crash", showCrashAnalysis));
  el("#run-diagnostics").addEventListener("click", () => void openSubview("diagnostics", showDiagnostics));
  el("#open-logs").addEventListener("click", () => void openSubview("logs", () => refreshLogList(el<HTMLSelectElement>("#log-file").value)));
  el("#search-mods").addEventListener("click", searchMods);

  // Acciones de un solo paso: el resultado se ve en su propia tarjeta.
  toolAction("#backup-instance", async () => {
    try { await invoke<string>("create_instance_backup", { instanceId: state.selectedInstanceId }); showNotice("Copia creada. La ves en «Ver copias».", "success"); }
    catch (error) { showNotice(`No se pudo crear la copia: ${String(error)}`, "error"); }
  });
  toolAction("#export-instance", async () => { try { showNotice(`Paquete exportado: ${await invoke<string>("export_instance", { instanceId: state.selectedInstanceId })}`, "success"); } catch (error) { showNotice(`No se pudo exportar: ${String(error)}`, "error"); } });
  toolAction("#export-diagnostics", async () => {
    const text = await collectDiagnosticsText();
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const path = await saveFile("Texto", "txt", `diagnostico-valiand-${stamp}.txt`);
    if (!path) return;
    await invoke("write_text_export", { path, contents: text });
    showNotice(`Guardado en ${path}`, "success");
  });

  // Vista de registros.
  toolAction("#refresh-logs", () => refreshLogList(el<HTMLSelectElement>("#log-file").value));
  el<HTMLSelectElement>("#log-file").addEventListener("change", event => void showLog((event.target as HTMLSelectElement).value));
  toolAction("#copy-log", async () => {
    if (!currentLogText) return;
    if (!(await copyText(currentLogText))) throw new Error("el sistema no permitió copiar");
    showNotice("Copiado al portapapeles.", "success");
  });
}
