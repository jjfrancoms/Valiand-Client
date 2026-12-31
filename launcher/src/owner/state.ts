// Estado del panel Owner: conexión, red cargada y borrador sin publicar.

import type { Hooks, OwnerStatus, OwnerServerData, OwnerNetwork, NetworkConfig, GameVersion, Upload } from "./types";

export const S = {
  /** Funciones del launcher (avisos, vistas, vista previa) que recibe setupOwner. */
  hooks: undefined as unknown as Hooks,
  /** Cierra el selector de color que esté abierto, si hay uno. */
  closeOpenColorPicker: null as (() => void) | null,
  /** «Personalizar portada» (vive en index.html); se mueve según la vista. */
  coverCard: null as HTMLElement | null,
  gameVersions: null as GameVersion[] | null,
  status: { connected: false, login: null, repository: null, error: null } as OwnerStatus,
  original: null as OwnerNetwork | null,
  network: null as NetworkConfig | null,
  servers: new Map<string, OwnerServerData & { isNew?: boolean }>(),
  deleted: new Set<string>(),
  uploads: new Map<string, Upload>(),
  removed: new Set<string>(),
  editing: null as { id: string; snapshot: string; isNew: boolean; uploads: Map<string, Upload>; removed: Set<string>; baseline?: string } | null,
  loading: false,
  // Entre el commit y el final de la publicación.
  publishing: false,
  /** Lo que se está publicando y la acción en curso, para contarlo en el panel. */
  progress: { changes: [] as string[], step: 1, action: "" },
};
