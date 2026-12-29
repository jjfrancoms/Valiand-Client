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
