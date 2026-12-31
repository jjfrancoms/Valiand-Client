// Publicar: un commit con los cambios y seguimiento de la Action que firma la red.

import { invoke } from "@tauri-apps/api/core";
import { S } from "./state";
import { isBranding } from "./branding";
import { openGitHub } from "./connection";
import { changes, loadOwnerPanel } from "./panel";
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
  el<HTMLButtonElement>("#owner-publish-github").hidden = true;
  el<HTMLDialogElement>("#owner-publish-dialog").showModal();
}

export function setStep(index: number, state: "done" | "run" | "todo" | "fail") {
  const step = document.querySelectorAll<HTMLElement>("#owner-publish-progress li")[index];
  if (step) step.dataset.state = state;
}

export async function publish() {
  if (!S.original || !S.network) return;
  const list = changes();
  const confirm = el<HTMLButtonElement>("#owner-publish-confirm");
  confirm.disabled = true;
  el("#owner-publish-body").hidden = true;
  el("#owner-publish-progress").hidden = false;
  el("#owner-publish-message").textContent = "Guardando tus cambios en GitHub…";
  setStep(0, "run"); setStep(1, "todo"); setStep(2, "todo");
  const referenced = new Set<string>();
  if (S.network.branding?.logo) referenced.add(String(S.network.branding.logo));
  if (S.network.branding?.background) referenced.add(String(S.network.branding.background));
  for (const [id, server] of S.servers) for (const key of ["logo", "background"] as const) if (server.config.branding?.[key]) referenced.add(`servers/${id}/${server.config.branding[key]}`);
  for (const [id, server] of S.servers) if (server.config.title?.image) referenced.add(`servers/${id}/${server.config.title.image}`);
  const finalUploads = [...S.uploads.values()].filter(upload => !isBranding(upload.path) || referenced.has(upload.path));
  try {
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
    el("#owner-publish-message").textContent = "La Action está firmando y subiendo los archivos. Puedes seguir usando el launcher.";
    confirm.hidden = true;
    el<HTMLButtonElement>("#owner-publish-cancel").textContent = "Cerrar";
    S.original = null;
    void followRun(result.commitSha);
  } catch (error) {
    setStep(0, "fail");
    el("#owner-publish-message").textContent = String(error);
    confirm.hidden = true;
    el<HTMLButtonElement>("#owner-publish-cancel").textContent = "Cerrar";
  }
}

export async function followRun(sha: string) {
  const github = el<HTMLButtonElement>("#owner-publish-github");
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    let run: OwnerRun | null = null;
    try { run = await invoke<OwnerRun | null>("owner_publish_status", { commitSha: sha }); } catch { continue; }
    if (!run) continue;
    github.hidden = !run.url;
    github.onclick = () => openGitHub(run!.url);
    if (run.status !== "completed") continue;
    if (run.conclusion === "success") {
      setStep(1, "done"); setStep(2, "done");
      el("#owner-publish-message").textContent = "Listo. Tus jugadores reciben los cambios la próxima vez que pulsen Jugar.";
      S.hooks.toast("Tu red quedó publicada.");
    } else {
      setStep(1, "fail");
      el("#owner-publish-message").textContent = "La Action falló y no publicó nada: tus jugadores siguen con la versión anterior. Revisa el detalle en GitHub.";
      S.hooks.notice("La publicación de tu red falló. Abre el detalle en GitHub desde el panel de owner.", "error");
    }
    void loadOwnerPanel(true);
    return;
  }
  el("#owner-publish-message").textContent = "La Action sigue en curso. Revisa su estado en GitHub.";
  void loadOwnerPanel(true);
}
