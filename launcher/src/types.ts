// Tipos que devuelve el núcleo en Rust (comandos de Tauri).

import type { TitleStyle } from "./title3d";

export type Status = { clientId: string; minecraftVersion: string; minecraftDirectory: string | null; modInstalled: boolean; javaAvailable: boolean; fabricInstalled: boolean; fabricApiInstalled: boolean };
export type LoginStart = { authorizationUrl: string };
export type MinecraftSession = { username: string; uuid: string; offline?: boolean };
export type OfflineAvailability = { available: boolean; accounts: { username: string; uuid: string; active: boolean }[] };
export type Diagnostics = { operatingSystem: string; architecture: string; javaVersion: string; minecraftDirectory: string; fabricInstalled: boolean; fabricApiInstalled: boolean; valiandInstalled: boolean; latestLogTail: string };
export type LaunchProgress = { percent: number; stage: string; detail: string };
export type RuntimeStatus = { running: boolean; pid: number | null; startedAt: number | null };
export type MinecraftVersionEntry = { id: string; versionType: string; releaseTime: string; installed: boolean };
export type SelectedVersionStatus = { version: string; prepared: boolean; mode: string; modCount: number };
export type ContentEntry = { name: string; kind: string; enabled: boolean; size: number; sha256: string };
export type HardwareProfile = { memoryMb: number; cpuThreads: number; recommendedMemoryMb: number; profile: string; renderDistance: number; simulationDistance: number; gpuName: string; onBattery: boolean; operatingSystem: string };
export type CrashAnalysis = { detected: boolean; summary: string; suspectedMods: string[]; actions: string[] };
export type StoredAccount = { username: string; uuid: string; active: boolean; ready: boolean };
export type ModrinthHit = { project_id: string; slug: string; title: string; description: string; downloads: number; icon_url?: string };
export type BenchmarkReport = { available: boolean; averageFps: number; onePercentLow: number; memoryUsedMb: number; samples: number; recommendation: string };
export type BackupEntry = { path: string; createdAt: number; size: number };
export type IntegrityReport = { valid: boolean; verifiedFiles: number; missingFiles: string[]; modifiedFiles: string[]; unmanagedFiles: string[]; summary: string };
export type DownloadMetrics = { downloadedBytes: number; totalBytes: number; bytesPerSecond: number };
export type SystemTelemetry = { processCpuPercent: number; processMemoryMb: number; gpuName: string; onBattery: boolean; thermalState: string };
export type ModImpactReport = { modCount: number; totalSizeMb: number; likelyVisualCost: string[]; largeFiles: string[]; recommendation: string };
export type ManagedInstance = { id: string; name: string; minecraftVersion: string; memoryMb: number; resolutionWidth: number; resolutionHeight: number; javaPath: string | null; jvmArgs: string[]; profile: string; createdAt: number };
// Servidor al que se entra al abrir Minecraft (el principal de la red).
export type PendingServer = { id: string; name: string; address: string };
export type ServerStatus = { online: boolean; latencyMs: number | null; version: string; playersOnline: number; playersMax: number; motd: string; favicon: string | null; error: string | null };
export type GameMode = { id: string; label: string; description: string; customized: boolean; keybindCount: number; active: boolean };
export type JavaPreset = { id: string; label: string; memoryMb: number; jvmArgs: string[]; description: string };
export type LogFile = { id: string; label: string; kind: string; modified: number; size: number };
export type LogContent = { id: string; label: string; text: string; truncated: boolean; size: number };
export type NewsItem = { title: string; body: string; date: string };
export type NetworkServer = { id: string; instanceId: string; name: string; description: string; address: string; minecraft: string; accent: string | null; logo: string | null; background: string | null; news: NewsItem[]; fileCount: number; synced: boolean; mapUrl?: string | null; title?: TitleStyle | null; titleImage?: string | null };
export type NetworkOverview = { sequence?: number; configured: boolean; fromCache: boolean; error: string | null; name: string; accent: string | null; logo: string | null; background: string | null; news: NewsItem[]; servers: NetworkServer[]; discordInvite?: string | null; primaryServer?: string | null };
export type NetworkSyncResult = { instanceId: string; name: string; address: string; minecraft: string; downloaded: number; unchanged: number; removed: number; disabled: string[]; memoryMb: number; memoryWarning: string | null };
export type SectionName = "home" | "news" | "instances" | "performance" | "account" | "settings" | "owner";
/** Vistas propias de una acción (se abren desde una sección y vuelven a ella). */
export type SubviewName = "content" | "verify" | "backups" | "crash" | "diagnostics" | "logs";
export type ViewName = SectionName | SubviewName;
