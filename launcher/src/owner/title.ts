// Editor del título 3D de un servidor: estilos listos, letras, textura y colores.

import { DEFAULT_TITLE, DEPTHS, LETTERS, TEXTURES, TITLE_PRESETS, fullTitleStyle, showTitle, type FullTitleStyle } from "../title3d";
import type { ServerConfig } from "./types";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { serverTitlePreview } from "./branding";
import { render } from "./panel";
import { S } from "./state";
import { button, colorPicker, filePicker, group, h, input, readBase64, row, rowIcon, switchRow } from "./ui";
import { Box, Sparkles, SquareDashed } from "lucide";

// Un título ya hecho se guarda junto al logo y al fondo del servidor.
function storeImage(config: ServerConfig, contentBase64: string, ext: "png" | "webp") {
  const id = [...S.servers].find(([, server]) => server.config === config)?.[0];
  if (id === undefined) return false;
  const image = `branding/titulo.${ext}`;
  const path = `servers/${id}/${image}`;
  S.uploads.set(path, { path, contentBase64, size: Math.floor(contentBase64.length * 3 / 4) });
  config.title = { ...fullTitleStyle(config.title), enabled: true, image };
  return true;
}

// El servidor que pidió el título y el editor que está abierto ahora: la
// ventana de Blockbench puede contestar cuando el owner ya pasó a otra cosa.
let waiting: ServerConfig | null = null;
let current: { config: ServerConfig; node: HTMLElement; update: () => void } | null = null;
let listening: Promise<unknown> | null = null;
const listenForTitle = () => listening ??= listen<string>("owner-title-ready", ({ payload }) => {
  if (!waiting || !storeImage(waiting, payload, "png")) return S.hooks.notice("El servidor de ese título ya no está abierto. Entra a editarlo y vuelve a crear el título.", "error");
  if (current?.config === waiting && current.node.isConnected) current.update(); else if (!S.editing) render();
  S.hooks.notice(`Título de ${waiting.name || "tu servidor"} recibido. Guarda y publica para que lo vean tus jugadores.`, "success");
  // Solo al llegar bien: si falla, la ventana sigue abierta con el diseño.
  void invoke("close_title_maker").catch(error => console.error("title-maker", error));
});

export function titleEditor(id: string, config: ServerConfig, onchange: () => void) {
  const body = h("div", { class: "owner-rows" });
  const canvas = h("div", {});
  const empty = h("p", {});
  const preview = h("div", { class: "title-preview" }, canvas, empty);
  const style = () => fullTitleStyle(config.title);

  const refresh = () => {
    const shown = showTitle(canvas, config.name, config.title, serverTitlePreview(id, config));
    empty.hidden = shown;
    empty.textContent = !style().enabled ? "El nombre se verá como texto normal." : config.name.trim() ? "Este nombre no tiene letras que se puedan dibujar: se verá como texto normal." : "Escribe el nombre del servidor para ver su título.";
  };
  const change = (patch: Partial<FullTitleStyle>, redraw = false) => {
    config.title = { ...style(), ...(config.title?.image ? { image: config.title.image } : {}), ...patch };
    refresh();
    if (redraw) draw(); else markPresets();
    onchange();
  };

  const select = (label: string, key: "letters" | "texture" | "depth", options: Record<string, string>) => {
    const node = h("select", { class: "setting-input", "aria-label": label }, ...Object.entries(options).map(([value, text]) => h("option", { value, text }))) as HTMLSelectElement;
    node.value = style()[key];
    node.addEventListener("change", () => change({ [key]: node.value }));
    return row(label, node);
  };
  const color = (label: string, key: "top" | "bottom" | "border") => row(label, colorPicker(style()[key], DEFAULT_TITLE[key], value => change({ [key]: value ?? DEFAULT_TITLE[key] })));

  const presets = Object.entries(TITLE_PRESETS).map(([id, preset]) => ({ preset, node: button(preset.label, "secondary", () => change({ ...preset.style, enabled: true } as Partial<FullTitleStyle>, true), { "data-title-preset": id }) }));
  const markPresets = () => {
    const now = style();
    for (const { preset, node } of presets) node.setAttribute("aria-pressed", String(Object.entries(preset.style).every(([key, value]) => now[key as keyof FullTitleStyle] === value)));
  };
  const any = <T,>(items: T[]) => items[Math.floor(Math.random() * items.length)];
  const random = button("Al azar", "secondary", () => {
    const palette = any(Object.values(TITLE_PRESETS)).style;
    change({ top: palette.top, bottom: palette.bottom, border: palette.border, outline: palette.outline ?? null, letters: any(Object.keys(LETTERS)), texture: any(Object.keys(TEXTURES)), depth: any(Object.keys(DEPTHS)) }, true);
  });

  const blockbench = button("Crear en Blockbench", "primary", async () => {
    try {
      await listenForTitle();
      waiting = config;
      await invoke("open_title_maker", { name: config.name });
    } catch (error) { S.hooks.notice(`No se pudo abrir Blockbench: ${String(error)}`, "error"); }
  }, { title: "Abre Minecraft Title Generator con el nombre del servidor y trae aquí el título" });
  const upload = filePicker("image/png,image/webp", false, async picked => {
    const file = picked[0]; if (!file) return;
    const ext = file.name.split(".").pop()?.toLowerCase();
    if (ext !== "png" && ext !== "webp") return S.hooks.notice("Usa una imagen PNG o WebP sin fondo.", "error");
    if (file.size > 2 * 1024 * 1024) return S.hooks.notice("La imagen supera 2 MB.", "error");
    if (storeImage(config, await readBase64(file), ext)) { update(); S.hooks.toast("Título cambiado. Guarda y publica."); }
  }, "Subir imagen");
  const removeImage = button("Quitar", "danger", () => {
    S.uploads.delete(`servers/${id}/${config.title?.image}`);
    delete config.title?.image;
    update();
    S.hooks.toast("Imagen del título quitada. Guarda y publica.");
  });
  const update = () => { refresh(); draw(); onchange(); };

  const draw = () => {
    const custom = Boolean(config.title?.image);
    removeImage.hidden = !custom;
    const now = style();
    body.replaceChildren(switchRow(Box, "Mostrar el nombre como título 3D", now.enabled, enabled => change({ enabled }, true)), ...(!now.enabled ? [] : [row("Minecraft Title Generator", blockbench, upload, removeImage)]), ...(!now.enabled || custom ? [] : [
      h("div", { class: "setting-row" }, rowIcon(Sparkles), h("div", { class: "setting-main" }, h("strong", { text: "O un estilo rápido" }), h("div", { class: "title-presets" }, ...presets.map(item => item.node), random))),
      row("Segunda línea", input(now.subtitle, value => change({ subtitle: value }), { class: "setting-input", maxLength: 24, placeholder: "Opcional: Survival, Temporada 2…", "aria-label": "Segunda línea del título" })),
      select("Letras", "letters", LETTERS),
      select("Textura", "texture", TEXTURES),
      select("Profundidad", "depth", DEPTHS),
      color("Color de arriba", "top"),
      color("Color de abajo", "bottom"),
      color("Borde", "border"),
      switchRow(SquareDashed, "Contorno exterior", now.outline !== null, on => change({ outline: on ? "#ffffff" : null }, true), now.outline === null ? null : colorPicker(now.outline, "#ffffff", value => change({ outline: value ?? "#ffffff" }))),
    ]));
    markPresets();
  };
  draw();
  refresh();
  const node = group("Título en Inicio", null, preview, body);
  current = { config, node, update };
  return { node, refresh };
}
