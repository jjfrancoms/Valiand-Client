import { createElement, type IconNode } from "lucide";
// Atajos de DOM compartidos.



export const el = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

export const all = <T extends HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = Object.assign(document.createElement("textarea"), { value: text });
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  }
}

// Cambia el texto de un botón sin borrar su icono.
export function setButtonLabel(button: HTMLElement, text: string) {
  (button.querySelector<HTMLElement>(".btn-label") ?? button).textContent = text;
}

/** Fila como las de Ajustes: icono, nombre, estado debajo y controles. Con
 *  `on` en true, el icono y el estado van en verde. */
export function settingRow(icon: IconNode, title: string, detail: string, on: boolean, ...controls: Node[]): HTMLElement {
  const row = document.createElement("div");
  row.className = on ? "setting-row is-on" : "setting-row";
  const main = document.createElement("div"); main.className = "setting-main";
  main.append(
    Object.assign(document.createElement("strong"), { textContent: title }),
    Object.assign(document.createElement("small"), { className: "setting-state", textContent: detail }));
  row.append(createElement(icon, { class: "icon", width: "20", height: "20", "stroke-width": "1.75", "aria-hidden": "true" }), main, ...controls);
  return row;
}
