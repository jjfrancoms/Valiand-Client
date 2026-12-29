// Herramientas de Biblioteca: contenido, copias, verificación, cierres, diagnóstico y registros.

import { confirmAction, saveFile } from "./dialogs";
import { invoke } from "@tauri-apps/api/core";
import type { Diagnostics, RuntimeStatus, ContentEntry, CrashAnalysis, ModrinthHit, BackupEntry, IntegrityReport, LogFile, LogContent } from "./types";
import { state } from "./state";
import { all, copyText, el } from "./dom";
import { repairNetworkInstance } from "./network-ui";
import { showNotice, showToast, toolAction } from "./notice";

// Texto del contenido preparado ("Fabric · 12 mods"); vacío si falta preparar.

export async function showInstanceContent() {
  const manager = el("#content-manager");
  const list = el("#content-list");
  manager.hidden = false;
  list.replaceChildren(Object.assign(document.createElement("p"), { textContent: "Revisando contenido…", className: "muted-copy" }));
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
  } catch (error) { showNotice(`No se pudo leer el contenido: ${String(error)}`, "error"); }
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
  const panel = el("#recovery-result");
  panel.hidden = false;
  panel.replaceChildren();
  const heading = document.createElement("div");
  heading.className = "panel-title";
  heading.innerHTML = "<div><span class=\"panel-kicker\">RECUPERACIÓN</span><h3>Respaldos de la instancia</h3></div>";
  panel.append(heading);
  try {
    const backups = await invoke<BackupEntry[]>("list_instance_backups", { instanceId: state.selectedInstanceId });
    if (!backups.length) {
      const empty = document.createElement("p"); empty.className = "muted-copy"; empty.textContent = "Todavía no existen respaldos para esta instancia."; panel.append(empty); return;
    }
    const list = document.createElement("div"); list.className = "content-list";
    backups.forEach((backup, index) => {
      const row = document.createElement("div"); row.className = "content-entry";
      const copy = document.createElement("div");
      const title = document.createElement("strong"); title.textContent = index === 0 ? "Respaldo más reciente" : `Respaldo ${index + 1}`;
      const detail = document.createElement("small"); detail.textContent = `${new Date(backup.createdAt * 1000).toLocaleString()} · ${(backup.size / 1048576).toFixed(1)} MB`;
      copy.append(title, detail);
      const restore = document.createElement("button"); restore.className = "secondary"; restore.textContent = "Restaurar";
      restore.addEventListener("click", async () => {
        if (!(await confirmAction("Valiand respaldará el estado actual y restaurará esta copia. ¿Continuar?"))) return;
        restore.disabled = true;
        try { showNotice(await invoke<string>("restore_instance_backup", { instanceId: state.selectedInstanceId, backupPath: backup.path }), "success"); }
        catch (error) { showNotice(`No se pudo restaurar: ${String(error)}`, "error"); }
        finally { restore.disabled = false; }
      });
      row.append(copy, restore); list.append(row);
    });
    panel.append(list);
  } catch (error) { panel.textContent = `No se pudieron leer los respaldos: ${String(error)}`; }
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
  el("#open-content").addEventListener("click", async () => { await showInstanceContent(); el("#content-manager").scrollIntoView({ behavior: "smooth", block: "start" }); });
  el("#close-content").addEventListener("click", () => el("#content-manager").hidden = true);
  el("#search-mods").addEventListener("click", searchMods);
  toolAction("#backup-instance", async () => {
    try { await invoke<string>("create_instance_backup", { instanceId: state.selectedInstanceId }); showNotice("Respaldo creado correctamente.", "success"); await showBackups(); }
    catch (error) { showNotice(`No se pudo respaldar: ${String(error)}`, "error"); }
  });
  toolAction("#restore-instance", showBackups);
  toolAction("#export-instance", async () => { try { showNotice(`Paquete exportado: ${await invoke<string>("export_instance", { instanceId: state.selectedInstanceId })}`, "success"); } catch (error) { showNotice(`No se pudo exportar: ${String(error)}`, "error"); } });
  toolAction("#analyze-crash", async () => {
    const panel = el("#recovery-result"); panel.hidden = false;
    try {
      const report = await invoke<CrashAnalysis>("analyze_latest_crash", { instanceId: state.selectedInstanceId });
      const title = document.createElement("h3"); title.textContent = report.summary;
      const detail = document.createElement("p"); detail.textContent = report.detected ? (report.suspectedMods.join(" · ") || "No se identificó un mod concreto; usa Reparar para verificar archivos.") : "Juega normalmente; no hay ningún cierre que recuperar.";
      panel.replaceChildren(title, detail);
      if (report.detected) {
        const actions = document.createElement("div"); actions.className = "actions";
        const safe = document.createElement("button"); safe.className = "secondary"; safe.textContent = "Activar modo seguro";
        safe.addEventListener("click", async () => { showNotice(await invoke<string>("enable_safe_mode", { instanceId: state.selectedInstanceId }), "success"); });
        const rollback = document.createElement("button"); rollback.className = "secondary"; rollback.textContent = "Volver al último respaldo";
        rollback.addEventListener("click", async () => {
          const backups = await invoke<BackupEntry[]>("list_instance_backups", { instanceId: state.selectedInstanceId });
          if (!backups[0]) return showNotice("No existe un respaldo anterior.", "neutral");
          if (!(await confirmAction("Se restaurará el respaldo más reciente y se conservará el estado actual. ¿Continuar?"))) return;
          showNotice(await invoke<string>("restore_instance_backup", { instanceId: state.selectedInstanceId, backupPath: backups[0].path }), "success");
        });
        actions.append(safe, rollback); panel.append(actions);
      }
    } catch (error) { panel.textContent = String(error); }
  });
  toolAction("#refresh-logs", () => refreshLogList(el<HTMLSelectElement>("#log-file").value));
  el<HTMLSelectElement>("#log-file").addEventListener("change", event => void showLog((event.target as HTMLSelectElement).value));
  toolAction("#copy-log", async () => {
    if (!currentLogText) return;
    if (!(await copyText(currentLogText))) throw new Error("el sistema no permitió copiar");
    showNotice("Copiado al portapapeles.", "success");
  });
  toolAction("#verify-integrity", async () => {
    const panel = el("#recovery-result"); panel.hidden = false;
    try {
      const report = await invoke<IntegrityReport>("verify_instance_integrity", { instanceId: state.selectedInstanceId });
      const serverInstance = state.selectedInstanceId.startsWith("server-");
      const title = document.createElement("h3"); title.textContent = !report.valid ? "La instancia necesita reparación" : report.verifiedFiles ? "Integridad verificada" : "Nada que verificar todavía";
      const detail = document.createElement("p");
      const extras = report.unmanagedFiles.length
        ? serverInstance ? ` · ${report.unmanagedFiles.length} mods tuyos se apartarán al jugar` : ` · ${report.unmanagedFiles.length} mods personales preservados`
        : "";
      detail.textContent = `${report.summary}${extras}`;
      panel.replaceChildren(title, detail);
      if (!report.valid) {
        const repair = document.createElement("button"); repair.className = "primary"; repair.textContent = "Reparar archivos"; panel.append(repair);
        // Un servidor de la red se repara sincronizándolo otra vez; el resto, preparando la versión.
        repair.addEventListener("click", () => serverInstance ? void repairNetworkInstance(repair) : all<HTMLButtonElement>(".install-action")[0]?.click());
      }
    } catch (error) { panel.textContent = `No se pudo verificar: ${String(error)}`; }
  });
  // Diagnóstico: «Ejecutar» lo muestra y «Guardar» lo genera y lo guarda en
  // .txt por su cuenta, sin necesitar que antes se haya ejecutado.
  const collectDiagnosticsText = async () => {
    const report = await invoke<Diagnostics>("collect_diagnostics");
    return [
      `${report.operatingSystem} · ${report.architecture}`,
      report.javaVersion,
      `Fabric: ${report.fabricInstalled ? "OK" : "FALTA"} · API: ${report.fabricApiInstalled ? "OK" : "FALTA"} · Valiand: ${report.valiandInstalled ? "OK" : "FALTA"}`,
      `Directorio: ${report.minecraftDirectory}`,
      "", "Último registro:", report.latestLogTail,
    ].join("\n");
  };
  el("#clear-diagnostics").addEventListener("click", () => {
    el<HTMLPreElement>("#diagnostics-output").textContent = "";
    el("#diagnostics-panel").hidden = true;
  });
  toolAction("#run-diagnostics", async () => {
    el<HTMLPreElement>("#diagnostics-output").textContent = await collectDiagnosticsText();
    el("#diagnostics-panel").hidden = false;
    showNotice("Listo. El resultado está debajo.", "success");
  });
  toolAction("#export-diagnostics", async () => {
    const text = await collectDiagnosticsText();
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const path = await saveFile("Texto", "txt", `diagnostico-valiand-${stamp}.txt`);
    if (!path) return;
    await invoke("write_text_export", { path, contents: text });
    showNotice(`Guardado en ${path}`, "success");
  });
}
