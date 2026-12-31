// Logo y fondo: nombres de archivo y vista previa con el borrador.

import { S } from "./state";
import type { ServerConfig } from "./types";


export const isBranding = (path: string) => path.startsWith("branding/") || /^servers\/[^/]+\/branding\//.test(path);

// Logo y fondo se guardan como logo.png o fondo.webp, sin importar cómo se
// llamaba el archivo en el equipo del owner.
export function brandingName(key: "logo" | "background", original: string) {
  const ext = (original.split(".").pop() ?? "png").toLowerCase().replace("jpeg", "jpg");
  return `${key === "logo" ? "logo" : "fondo"}.${ext}`;
}

export function safeFileName(name: string) {
  return name.replace(/[\\/]/g, "_").replace(/^\.+/, "").trim().slice(0, 120);
}

export const MEDIA_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", webm: "video/webm" };

// Lo que se ve en «Vista previa»: el archivo recién elegido o, si no cambió,
// el que ya está publicado.
export function brandingPreview(key: "logo" | "background"): string | null {
  const path = S.network?.branding?.[key];
  if (!path) return null;
  const upload = S.uploads.get(path);
  if (upload) {
    const type = MEDIA_TYPES[path.split(".").pop()?.toLowerCase() ?? ""];
    return type ? `data:${type};base64,${upload.contentBase64}` : null;
  }
  if (path !== S.original?.network.branding?.[key]) return null;
  return S.hooks.publishedBranding()[key];
}

// Igual que brandingPreview, para el logo o el fondo de un servidor.
export function serverBrandingPreview(id: string, config: ServerConfig, key: "logo" | "background"): string | null {
  const ref = config.branding?.[key];
  if (!ref) return null;
  const upload = S.uploads.get(`servers/${id}/${ref}`);
  if (upload) {
    const type = MEDIA_TYPES[String(ref).split(".").pop()?.toLowerCase() ?? ""];
    return type ? `data:${type};base64,${upload.contentBase64}` : null;
  }
  if (ref !== S.original?.servers.find(item => item.id === id)?.config.branding?.[key]) return null;
  return S.hooks.publishedServer(id)[key];
}

// El título ya hecho (Blockbench o una imagen propia) de un servidor.
export function serverTitlePreview(id: string, config: ServerConfig): string | null {
  const ref = config.title?.image;
  if (!ref) return null;
  const upload = S.uploads.get(`servers/${id}/${ref}`);
  if (upload) return `data:${MEDIA_TYPES[ref.split(".").pop()!.toLowerCase()] ?? "image/png"};base64,${upload.contentBase64}`;
  if (ref !== S.original?.servers.find(item => item.id === id)?.config.title?.image) return null;
  return S.hooks.publishedServer(id).title;
}

// Abre el Inicio tal como lo verán los jugadores con el borrador actual:
// nombre, color, logo y fondo juntos.
export function previewHome(focus: "logo" | "background") {
  if (!S.network) return;
  S.hooks.previewHome({
    name: S.network.name ?? "",
    accent: S.network.branding?.accent ?? null,
    logo: brandingPreview("logo"),
    background: brandingPreview("background"),
  }, focus);
}
