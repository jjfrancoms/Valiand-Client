// Piezas de interfaz del panel Owner: nodos sin innerHTML, filas, grupos, tarjetas y selector de color.

import { createElement, AlignLeft, Blocks, Box, ExternalLink, GitBranch, History, Image, Languages, Layers, Map as MapIcon, MemoryStick, MessageCircle, Network, Palette, Paintbrush, SquareDashed, Subtitles, Tag, Trash2, Type, type IconNode } from "lucide";
import { S } from "./state";

export const el = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

// Nombre e icono de cada mod de Modrinth, para no mostrar solo su identificador.
export const modInfo = new Map<string, { title: string; iconUrl: string | null }>();

// Selector de color propio: el <input type="color"> nativo no siempre avisa
// el color elegido dentro del WebView de macOS. Paleta y código hex.
export const COLOR_PRESETS = [
  "#f5b942", "#eab308", "#f97316", "#ef4444", "#e11d48", "#ec4899", "#d946ef", "#a855f7",
  "#8b5cf6", "#6366f1", "#3b82f6", "#0ea5e9", "#06b6d4", "#14b8a6", "#3fb68b", "#22c55e",
  "#84cc16", "#f4f4f2", "#9ca3af", "#78716c",
];

export const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function colorPicker(current: string | null | undefined, fallback: string, onpick: (value: string | null) => void): HTMLElement {
  const shown = (value: string | null | undefined) => value && HEX_COLOR.test(value) ? value : fallback;
  const swatch = h("button", { type: "button", class: "owner-color-swatch", "aria-haspopup": "true", "aria-expanded": "false", title: "Elegir color" }) as HTMLButtonElement;
  swatch.style.setProperty("--swatch", shown(current));
  const hex = h("input", { type: "text", class: "owner-color-hex", value: current ?? "", placeholder: "#rrggbb", maxLength: 7, "aria-label": "Código de color" }) as HTMLInputElement;
  hex.spellcheck = false;
  const pop = h("div", { class: "owner-color-pop", role: "dialog", "aria-label": "Elegir color", hidden: true });
  const pick = (value: string | null) => {
    swatch.style.setProperty("--swatch", shown(value));
    hex.value = value ?? "";
    close();
    onpick(value);
  };
  const close = () => {
    if (pop.hidden) return;
    pop.hidden = true;
    swatch.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (S.closeOpenColorPicker === close) S.closeOpenColorPicker = null;
  };
  const outside = (event: Event) => { if (!wrap.contains(event.target as Node)) close(); };
  const grid = h("div", { class: "owner-color-grid" }, ...COLOR_PRESETS.map(value => {
    const option = h("button", { type: "button", class: "owner-color-option", title: value, "aria-label": value }) as HTMLButtonElement;
    option.style.setProperty("--swatch", value);
    option.addEventListener("click", () => pick(value));
    return option;
  }));
  hex.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); if (HEX_COLOR.test(hex.value.trim())) pick(hex.value.trim().toLowerCase()); }
    if (event.key === "Escape") { close(); swatch.focus(); }
  });
  pop.append(grid, hex);
  swatch.addEventListener("click", () => {
    if (!pop.hidden) { close(); return; }
    S.closeOpenColorPicker?.();
    pop.hidden = false;
    swatch.setAttribute("aria-expanded", "true");
    S.closeOpenColorPicker = close;
    document.addEventListener("pointerdown", outside, true);
  });
  pop.addEventListener("keydown", event => { if (event.key === "Escape") { close(); swatch.focus(); } });
  const wrap = h("div", { class: "owner-color-picker" }, swatch, pop);
  return wrap;
}

/** Dos columnas: a la izquierda lo que se edita, a la derecha la información. */
export const split = (main: Node[], side: Node[]) => h("div", { class: "owner-split" },
  h("div", { class: "owner-main" }, ...main), h("aside", { class: "owner-side", "aria-label": "Información" }, ...side));

/** Icono de un mod de Modrinth; si no tiene, la inicial de su nombre. */
export function modIcon(title: string, iconUrl: string | null): HTMLElement {
  const initial = (title || "?").slice(0, 1).toUpperCase();
  const icon = h("div", { class: "owner-mod-icon" });
  if (!iconUrl) { icon.textContent = initial; return icon; }
  const img = h("img", { src: iconUrl, alt: "", loading: "lazy" }) as HTMLImageElement;
  img.addEventListener("error", () => { icon.textContent = initial; }, { once: true });
  icon.append(img);
  return icon;
}

export const modInfoAsked = new Set<string>();

// Pequeño ayudante para crear nodos sin innerHTML: todo texto entra como texto.
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string | null | false | undefined)[]) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = String(value);
    else if (key === "text") node.textContent = String(value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value as EventListener);
    else if (key in node) (node as unknown as Record<string, unknown>)[key] = value;
    else node.setAttribute(key, String(value));
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

export const kicker = (text: string) => h("span", { class: "panel-kicker", text });

export const titleBlock = (k: string, title: string) => h("div", {}, kicker(k), h("h3", { text: title }));

export const button = (label: string, kind: "primary" | "secondary" | "danger", onclick: () => void, extra: Record<string, unknown> = {}) =>
  h("button", { class: kind === "danger" ? "secondary danger-action" : kind, text: label, type: "button", onclick, ...extra });

export const field = (label: string, input: HTMLElement, hint?: string) => h("div", { class: "library-select" }, h("label", { text: label, title: hint ?? "" }), input);

export const rowIcon = (icon: IconNode) => createElement(icon, { class: "icon", width: "20", height: "20", "stroke-width": "1.75", "aria-hidden": "true" });

// Icono de cada fila según cómo empieza su nombre.
const ROW_ICONS: [string, IconNode][] = [
  ["Nombre", Type], ["Identificador", Tag], ["Dirección", Network], ["Versión de Minecraft", Box], ["Fabric", Layers],
  ["Descripción", AlignLeft], ["Mapa", MapIcon], ["Recomendada", MemoryStick], ["Mínima", MemoryStick], ["Eliminar", Trash2],
  ["Color", Palette], ["Logo", Image], ["Fondo", Image], ["Invitación", MessageCircle], ["Botón", ExternalLink],
  ["GitHub", GitBranch], ["Última", History], ["Todavía", History], ["Minecraft Title", Blocks], ["Segunda", Subtitles],
  ["Letras", Languages], ["Textura", Paintbrush], ["Profundidad", Layers], ["Borde", SquareDashed], ["Contorno", SquareDashed],
];

// Grupos y filas con el mismo estilo que Ajustes: cada fila es un nombre (con
// una línea de estado opcional debajo) y sus controles a la derecha.
export const statusRow = (label: string, status: Node | null, ...controls: (Node | null)[]) =>
  h("div", { class: "setting-row" }, rowIcon(ROW_ICONS.find(([start]) => label.startsWith(start))?.[1] ?? Tag), h("div", { class: "setting-main" }, h("strong", { text: label }), status), h("div", { class: "setting-actions" }, ...controls));

export const row = (label: string, ...controls: (Node | null)[]) => statusRow(label, null, ...controls);

export const group = (title: string | HTMLElement, action: Node | null, ...rows: Node[]) =>
  h("section", { class: "settings-group" },
    h("div", { class: "settings-group-head" }, typeof title === "string" ? h("h4", { class: "settings-group-title", text: title }) : title, action),
    h("div", { class: "settings-group-body" }, ...rows));

// Opción de activar/desactivar (igual que en Ajustes): el estado lo escribe el CSS.
export const switchRow = (icon: IconNode, label: string, checked: boolean, onchange: (value: boolean) => void, ...controls: (Node | null)[]) => {
  const box = checkbox(checked, onchange);
  box.setAttribute("role", "switch");
  box.setAttribute("aria-label", label);
  return h(controls.length ? "div" : "label", { class: "setting-row" }, rowIcon(icon),
    h("div", { class: "setting-main" }, h("strong", { text: label }), h("small", { class: "setting-state", "aria-hidden": "true" })),
    ...controls, box);
};

export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const sizeLabel = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export function input(value: string, oninput: (value: string) => void, props: Record<string, unknown> = {}) {
  const node = h("input", { value, ...props }) as HTMLInputElement;
  node.addEventListener("input", () => oninput(node.value));
  return node;
}

export function checkbox(checked: boolean, onchange: (value: boolean) => void) {
  const node = h("input", { type: "checkbox", checked }) as HTMLInputElement;
  node.addEventListener("change", () => onchange(node.checked));
  return node;
}

export function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function filePicker(accept: string, multiple: boolean, onfiles: (files: File[]) => void, label: string, kind: "primary" | "secondary" = "secondary") {
  const picker = h("input", { type: "file", accept, multiple, hidden: true }) as HTMLInputElement;
  picker.addEventListener("change", () => { onfiles([...(picker.files ?? [])]); picker.value = ""; });
  return h("span", {}, picker, button(label, kind, () => picker.click()));
}
