// Tipos del panel Owner (lo que devuelve owner.rs y el borrador de network/).

import type { TitleStyle } from "../title3d";

export type OwnerStatus = { connected: boolean; login: string | null; repository: string | null; error: string | null };

export type OwnerFile = { path: string; size: number };

export type OwnerRun = { status: string; conclusion: string | null; createdAt: string | null; url: string | null; headSha: string | null; progress?: { done: number; total: number; step: string | null } | null };

export type OwnerServerData = { id: string; config: ServerConfig; files: OwnerFile[] };

export type OwnerNetwork = { branch: string; baseSha: string; network: NetworkConfig; servers: OwnerServerData[]; brandingFiles: OwnerFile[]; lastRun: OwnerRun | null };

export type News = { title: string; body: string; date: string };

export type Branding = { accent?: string | null; logo?: string | null; background?: string | null };

export type ModEntry = { project: string; version: string };

export type PresenceButton = { label: string; url: string };

export type DiscordConfig = { invite?: string; buttons?: PresenceButton[] };

export type NetworkConfig = { name: string; branding?: Branding; news?: News[]; discord?: DiscordConfig; primaryServer?: string; [key: string]: unknown };

export type ServerConfig = {
  name: string; description?: string; address: string; minecraft: string;
  loader: { type: string; version: string };
  memory?: { recommendedMb: number; minimumMb: number };
  includeAureusMod?: boolean; exclusiveMods?: boolean;
  modrinth?: ModEntry[]; branding?: Branding; news?: News[]; mapUrl?: string; title?: TitleStyle & { image?: string | null };
  [key: string]: unknown;
};

export type ModVersion = { id: string; versionNumber: string; versionType: string; datePublished: string };

export type ModrinthHit = { project_id: string; slug: string; title: string; description: string; downloads: number; icon_url?: string | null };

export type LoaderVersion = { version: string; stable: boolean };

export type ModProject = { slug: string; title: string; iconUrl: string | null };

export type GameVersion = { id: string; versionType: string };

export type Upload = { path: string; contentBase64: string; size: number };

export type PingStatus = { online: boolean; latencyMs: number | null; version: string; playersOnline: number; playersMax: number; error: string | null };

export type Hooks = {
  notice: (message: string, tone?: "neutral" | "success" | "error") => void;
  toast: (message: string, tone?: "success" | "error") => void;
  openView: (view: "owner" | "settings") => void;
  // Logo y fondo que ya ven los jugadores (data: URL), para la vista previa.
  publishedBranding: () => { logo: string | null; background: string | null };
  publishedServer: (id: string) => { logo: string | null; background: string | null; title: string | null };
  // Tras publicar: espera la red nueva, la muestra en Inicio y dice cuál es el
  // servidor principal que reciben los jugadores; null si aún no llegó.
  livePrimary: () => string | null;
  publishedSequence: () => Promise<number>;
  showPublished: (previous: number) => Promise<{ primary: string | null } | null>;
  // Muestra el Inicio con la apariencia del borrador hasta que se sale.
  previewHome: (branding: HomeBranding, focus: "logo" | "background") => void;
};

export type HomeBranding = { name: string; accent: string | null; logo: string | null; background: string | null };
