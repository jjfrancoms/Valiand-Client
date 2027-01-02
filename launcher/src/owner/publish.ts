// Publicar: un commit con los cambios y seguimiento de la Action que firma la red.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { S } from "./state";
import { isBranding } from "./branding";
import { changes, loadOwnerPanel, paintProgress, render, showPublishing } from "./panel";
import type { OwnerRun } from "./types";
import { el, h } from "./ui";

// ── Publicar ───────────────────────────────────────────────────────────────
export function openPublishDialog() {
  const list = changes();
  if (!list.length) return;
  el("#owner-publish-summary").replaceChildren(...list.map(item => h("div", {}, h("b", { text: item }))));
  el("#owner-publish-body").hidden = false;
  el("#owner-publish-progress").hidden = true;
  el<HTMLButtonElement>("#owner-publish-confirm").hidden = false;
  el<HTMLButtonElement>("#owner-publish-confirm").disabled = false;
  el<HTMLButtonElement>("#owner-publish-cancel").textContent = "Cancelar";
  el<HTMLDialogElement>("#owner-publish-dialog").showModal();
}

export function setStep(index: number, state: "done" | "run" | "todo" | "fail") {
  const step = document.querySelectorAll<HTMLElement>("#owner-publish-progress li")[index];
  if (step) step.dataset.state = state;
}

// Cuenta la acción en curso en la ventana y en el panel, aunque se cierre una.
// El porcentaje solo sube con avances reales: guardar llega al 25, los pasos de
// GitHub al 85 y el 100 es cuando Inicio ya recibe los cambios.
function tell(step: number, action: string, percent: number) {
  S.progress.step = step;
  S.progress.action = action;
  S.progress.percent = Math.max(S.progress.percent, Math.round(percent));
  if (S.publishing) showPublishing(); else paintProgress();
}

let clock: number | undefined;
function startClock() {
  S.progress.startedAt = Date.now();
  S.progress.seconds = 0;
  window.clearInterval(clock);
  clock = window.setInterval(() => {
    S.progress.seconds = Math.floor((Date.now() - S.progress.startedAt) / 1000);
    paintProgress();
  }, 1000);
}

function finish(action: string) {
  window.clearInterval(clock);
  S.publishing = false;
  S.progress.action = action;
  paintProgress();
}

let listening: Promise<unknown> | null = null;
const listenForSaving = () => listening ??= listen<{ done: number; total: number }>("owner-publish-progress", ({ payload }) => {
  if (S.publishing && S.progress.step === 1) tell(1, "Guardando tus cambios en GitHub…", 25 * payload.done / payload.total);
});

// Nombres de los pasos de .github/workflows/network.yml.
function runAction(step: string | null | undefined): string {
  if (!step) return "Terminando…";
  if (step.startsWith("Generate")) return "Firmando tu red…";
  if (step.startsWith("Check")) return "Comprobando la firma…";
  if (step.startsWith("Publish")) return "Subiendo los archivos para tus jugadores…";
  return step.startsWith("Post") || step.startsWith("Complete") ? "Terminando…" : "Preparando la publicación…";
}

export async function publish() {
  if (!S.original || !S.network) return;
  const list = changes();
  const confirm = el<HTMLButtonElement>("#owner-publish-confirm");
  confirm.disabled = true;
  el("#owner-publish-body").hidden = true;
  el("#owner-publish-progress").hidden = false;
  S.progress.changes = list;
  S.publishing = true;
  S.progress.percent = 0;
  startClock();
  tell(1, "Guardando tus cambios en GitHub…", 0);
  setStep(0, "run"); setStep(1, "todo"); setStep(2, "todo");
  const referenced = new Set<string>();
  if (S.network.branding?.logo) referenced.add(String(S.network.branding.logo));
  if (S.network.branding?.background) referenced.add(String(S.network.branding.background));
  for (const [id, server] of S.servers) for (const key of ["logo", "background"] as const) if (server.config.branding?.[key]) referenced.add(`servers/${id}/${server.config.branding[key]}`);
  for (const [id, server] of S.servers) if (server.config.title?.image) referenced.add(`servers/${id}/${server.config.title.image}`);
  const finalUploads = [...S.uploads.values()].filter(upload => !isBranding(upload.path) || referenced.has(upload.path));
  const previous = S.hooks.publishedSequence();
  try {
    await Promise.all([previous, listenForSaving()]);
    const result = await invoke<{ commitSha: string; commitUrl: string | null }>("owner_publish", {
      request: {
        baseSha: S.original.baseSha,
        network: S.network,
        servers: [...S.servers.values()].map(server => ({ id: server.id, config: server.config })),
        deletedServers: [...S.deleted],
        uploads: finalUploads.map(upload => ({ path: upload.path, contentBase64: upload.contentBase64 })),
        removedFiles: [...S.removed],
        message: list.slice(0, 3).join("; ").slice(0, 190) || "Cambios desde el panel de owner",
      },
    });
    setStep(0, "done"); setStep(1, "run");
    confirm.hidden = true;
    el<HTMLButtonElement>("#owner-publish-cancel").textContent = "Cerrar";
    S.original = null;
    S.editing = null;
    tell(2, "Esperando turno en GitHub…", 25);
    void followRun(result.commitSha, await previous);
  } catch (error) {
    // No se guardó nada: el borrador sigue intacto para reintentar.
    finish(String(error));
    render();
    S.hooks.notice(`No se pudo guardar en GitHub: ${String(error)}`, "error");
    setStep(0, "fail");
    confirm.hidden = true;
    el<HTMLButtonElement>("#owner-publish-cancel").textContent = "Cerrar";
  }
}

export async function followRun(sha: string, previous: number) {
  const started = Date.now();
  while (Date.now() - started < 300_000) {
    // Suele tardar unos 20 s; pasado un minuto se pregunta con menos frecuencia.
    await new Promise(resolve => setTimeout(resolve, Date.now() - started < 60_000 ? 2000 : 5000));
    let run: OwnerRun | null = null;
    try { run = await invoke<OwnerRun | null>("owner_publish_status", { commitSha: sha }); } catch { continue; }
    if (!run) continue;
    const { progress } = run;
    if (run.status !== "completed") {
      if (progress) tell(2, runAction(progress.step), 25 + 60 * progress.done / progress.total);
      continue;
    }
    if (run.conclusion === "success") {
      setStep(1, "done"); setStep(2, "run");
      tell(3, "Comprobando que los cambios ya llegan a tu Inicio…", 85);
      const shown = await S.hooks.showPublished(previous);
      if (shown) {
        setStep(2, "done");
        S.progress.percent = 100;
        finish(`Listo: tu Inicio ya muestra los cambios.${shown.primary ? ` Servidor principal: ${shown.primary}.` : ""} Tus jugadores los ven al abrir Valiand.`);
        S.hooks.toast(shown.primary ? `Publicado. Servidor principal: ${shown.primary}.` : "Tu red quedó publicada.");
      } else {
        setStep(2, "fail");
        finish("Los cambios se publicaron, pero este launcher todavía no los recibe. Vuelve a abrirlo en unos minutos para comprobarlo.");
        S.hooks.notice("Tu red se publicó, pero este launcher todavía no recibe los cambios. Vuelve a abrirlo en unos minutos.", "neutral");
      }
    } else {
      const where = progress?.step ? ` Falló en: ${runAction(progress.step).replace("…", "").toLowerCase()}.` : "";
      setStep(1, "fail");
      finish(`No se publicó nada: tus jugadores siguen con la versión anterior.${where}`);
      S.hooks.notice(`La publicación de tu red falló y tus jugadores siguen con la versión anterior.${where}`, "error");
    }
    void loadOwnerPanel(true);
    return;
  }
  setStep(1, "fail");
  finish("GitHub está tardando más de lo normal. Vuelve a abrir Owner en unos minutos para ver si terminó.");
  S.hooks.notice("La publicación está tardando más de lo normal. Vuelve a abrir Owner en unos minutos para ver si terminó.", "neutral");
  void loadOwnerPanel(true);
}
