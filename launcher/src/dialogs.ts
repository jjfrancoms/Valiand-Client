// Cuadros de diálogo propios. Los de window.prompt/confirm salen con el título
// «tauri.localhost dice» y el estilo del sistema; estos usan el del launcher.
// Para elegir archivos se usa el selector nativo del sistema.
import { open, save } from "@tauri-apps/plugin-dialog";

function buildDialog(title: string, message: string | null, field: HTMLInputElement | null, okLabel: string, danger: boolean) {
  const dialog = document.createElement("dialog");
  dialog.className = "launch-confirmation owner-dialog app-dialog";
  const form = document.createElement("form");
  form.method = "dialog";
  const heading = Object.assign(document.createElement("h2"), { textContent: title });
  form.append(heading);
  if (message) form.append(Object.assign(document.createElement("p"), { textContent: message }));
  if (field) form.append(field);
  const actions = Object.assign(document.createElement("div"), { className: "confirmation-actions" });
  const cancel = Object.assign(document.createElement("button"), { type: "button", className: "secondary", textContent: "Cancelar" });
  const ok = Object.assign(document.createElement("button"), { type: "submit", value: "ok", className: danger ? "secondary danger-action" : "primary", textContent: okLabel });
  actions.append(cancel, ok);
  form.append(actions);
  dialog.append(form);
  cancel.addEventListener("click", () => dialog.close(""));
  return dialog;
}

function run<T>(dialog: HTMLDialogElement, result: () => T, focus: HTMLElement): Promise<T | null> {
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      const value = dialog.returnValue === "ok" ? result() : null;
      dialog.remove();
      resolve(value);
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    focus.focus();
    if (focus instanceof HTMLInputElement) focus.select();
  });
}

/** Pide confirmación. Devuelve true solo si se pulsa el botón principal. */
export async function confirmAction(message: string, okLabel = "Continuar", danger = false): Promise<boolean> {
  const dialog = buildDialog("¿Seguro?", message, null, okLabel, danger);
  const ok = dialog.querySelector<HTMLButtonElement>("button[type=submit]")!;
  return (await run(dialog, () => true, ok)) ?? false;
}

/** Pide un texto corto. Devuelve null si se cancela o queda vacío. */
export async function askText(title: string, initial = ""): Promise<string | null> {
  const input = Object.assign(document.createElement("input"), { value: initial, maxLength: 64, spellcheck: false });
  const dialog = buildDialog(title, null, input, "Aceptar", false);
  const value = await run(dialog, () => input.value.trim(), input);
  return value || null;
}

/** Abre el selector de archivos del sistema filtrado por extensión. */
export async function pickFile(label: string, extension: string): Promise<string | null> {
  const picked = await open({ multiple: false, directory: false, filters: [{ name: label, extensions: [extension] }] });
  return typeof picked === "string" ? picked : null;
}

/** Pide dónde guardar un archivo con el selector del sistema. */
export async function saveFile(label: string, extension: string, defaultPath: string): Promise<string | null> {
  const picked = await save({ defaultPath, filters: [{ name: label, extensions: [extension] }] });
  return picked ?? null;
}
