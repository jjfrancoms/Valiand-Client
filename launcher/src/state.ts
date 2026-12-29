// Estado compartido entre secciones. Cada módulo lee y cambia estos valores
// por medio de `state`, así no hay variables sueltas repartidas.

import type { MinecraftSession, MinecraftVersionEntry, ManagedInstance, NetworkOverview, PendingServer } from "./types";

export const state = {
  activeInstance: null as ManagedInstance | null,
  selectedMinecraftVersion: "1.21.11",
  selectedInstanceId: "1.21.11",
  minecraftSession: null as MinecraftSession | null,
  installInProgress: false,
  network: null as NetworkOverview | null,
  versionCatalog: [] as MinecraftVersionEntry[],
  networkSyncInProgress: false,
  networkPrefetch: null as Promise<unknown> | null,
  gameRunning: false,
  /** Fondo publicado por la red, si lo hay. */
  networkBackground: null as string | null,
  /** Servidor guardado que se abrirá al pulsar PLAY. */
  pendingServer: null as PendingServer | null,
  /** De quién es la skin de la vista previa: uuid de la cuenta o "local". */
  previewOwner: null as string | null,
  /** Texto para copiar del contenido instalado. */
  selectedContentCopy: "",
};
