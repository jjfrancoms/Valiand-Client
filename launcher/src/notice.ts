// Avisos generales, avisos dentro de cada tarjeta y toasts.

import { el } from "./dom";

export let toastTimer: number | undefined;

export type NoticeAction = { label: string; run: () => unknown };

// Los avisos se cierran con la ×. Además se ocultan solos según lo importantes
// que sean: los de éxito enseguida, los informativos un poco después. Los
// errores y los que piden una acción se quedan hasta que se cierran.
export const NOTICE_TIMEOUT_MS = { success: 4000, neutral: 9000 } as const;

export let noticeTimer = 0;

export function hideNotice() {
  window.clearTimeout(noticeTimer);
  el("#notice").hidden = true;
}

// Herramientas de una sola acción: mientras una se ejecuta, su resultado (o el
// error) se escribe en su propia tarjeta en lugar del aviso general.
export let activeTool: HTMLElement | null = null;

export function tileStatus(button: HTMLElement, text: string, kind: "busy" | "ok" | "error" | "") {
  const status = button.closest(".action-tile")?.querySelector<HTMLElement>(".tile-status");
  if (!status) return;
  status.textContent = text;
  status.dataset.kind = kind;
}

export function toolAction(selector: string, run: () => unknown) {
  const button = el<HTMLButtonElement>(selector);
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    const previous = activeTool;
    activeTool = button;
    button.disabled = true;
    tileStatus(button, "Trabajando…", "busy");
    try { await run(); }
    catch (error) { tileStatus(button, `No funcionó: ${String(error)}`, "error"); }
    finally {
      const status = button.closest(".action-tile")?.querySelector<HTMLElement>(".tile-status");
      if (status?.dataset.kind === "busy") tileStatus(button, "", "");
      button.disabled = false;
      activeTool = previous;
    }
  });
}

export function showNotice(message: string, tone: "neutral" | "success" | "error" = "neutral", action?: NoticeAction) {
  if (activeTool && !action) {
    tileStatus(activeTool, tone === "error" && !/^No (se pudo|funcionó)/.test(message) ? `No funcionó: ${message}` : message, tone === "error" ? "error" : tone === "success" ? "ok" : "busy");
    return;
  }
  const notice = el("#notice");
  window.clearTimeout(noticeTimer);
  notice.hidden = false;
  if (tone !== "error" && !action) noticeTimer = window.setTimeout(hideNotice, NOTICE_TIMEOUT_MS[tone]);
  const button = el<HTMLButtonElement>("#notice-action");
  el("#notice-text").textContent = message;
  notice.dataset.tone = tone;
  button.hidden = !action;
  button.disabled = false;
  button.textContent = action?.label ?? "";
  button.onclick = action ? () => { button.disabled = true; void action.run(); } : null;
}

export function showToast(message: string, tone: "success" | "error" = "success") {
  const toast = el("#toast");
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.dataset.tone = tone;
  toast.hidden = false;
  requestAnimationFrame(() => toast.classList.add("visible"));
  toastTimer = window.setTimeout(() => {
    toast.classList.remove("visible");
    window.setTimeout(() => { toast.hidden = true; }, 180);
  }, 3200);
}

export function setupNotice() {
  el("#notice-close").addEventListener("click", hideNotice);
}
