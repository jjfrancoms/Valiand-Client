// Rendimiento: perfil, memoria, Java, modos de juego y herramientas avanzadas.

import { confirmAction, pickFile } from "./dialogs";
import { invoke } from "@tauri-apps/api/core";
import type { RuntimeStatus, HardwareProfile, BenchmarkReport, SystemTelemetry, ModImpactReport, ManagedInstance, GameMode, JavaPreset } from "./types";
import { state } from "./state";
import { el } from "./dom";
import { refresh } from "./instances";
import { gameIsRunning } from "./launch";
import { showInstanceContent } from "./library-tools";
import { showNotice, toolAction } from "./notice";

export let hardwareRecommendation: HardwareProfile | null = null;

export let hardwareDetection: Promise<void> | null = null;

// «4 GB», «3,9 GB»: como mucho un decimal, aunque la instancia guarde una
// cantidad que no es un número exacto de GB (por ejemplo, la que recomienda un
// servidor de la red).
export const formatMemory = (memoryMb: number) =>
  `${(memoryMb / 1024).toLocaleString("es", { maximumFractionDigits: 1 })} GB`;

export function setMemorySlider(memoryMb: number) {
  const gigabytes = Math.max(2, Math.min(16, Math.round(memoryMb / 1024)));
  el<HTMLInputElement>("#memory").value = String(gigabytes);
  el<HTMLOutputElement>("#memory-value").value = `${gigabytes} GB`;
  localStorage.setItem("valiand.memory", String(gigabytes));
}

export function javaFeedback(message: string, tone: "neutral" | "error" = "neutral") {
  const feedback = el("#java-feedback");
  feedback.textContent = message;
  feedback.dataset.tone = tone;
}

export function showJavaSettings() {
  el<HTMLTextAreaElement>("#jvm-args").value = state.activeInstance?.jvmArgs.join("\n") ?? "";
  el<HTMLTextAreaElement>("#jvm-args").disabled = !state.activeInstance;
  if (!state.activeInstance) javaFeedback("Prepara la instancia en Biblioteca para ajustar su Java.");
}

export async function loadJavaPresets() {
  const container = el("#java-presets");
  try {
    const presets = await invoke<JavaPreset[]>("java_presets");
    container.replaceChildren(...presets.map(preset => {
      // Los presets solo cambian los argumentos: la RAM tiene un único control,
      // el deslizador de Memoria asignada.
      const button = Object.assign(document.createElement("button"), { className: "secondary", textContent: preset.label, title: preset.description });
      button.addEventListener("click", async () => {
        if (!state.activeInstance) return javaFeedback("Prepara la instancia en Biblioteca para ajustar su Java.", "error");
        button.disabled = true;
        try {
          state.activeInstance = await invoke<ManagedInstance>("save_java_settings", { instanceId: state.activeInstance.id, memoryMb: state.activeInstance.memoryMb, jvmArgs: preset.jvmArgs });
          showJavaSettings();
          el("#java-preset-info").textContent = `${preset.label}: ${preset.description} La memoria no cambia.`;
          javaFeedback(`Preset ${preset.label} guardado: ${preset.jvmArgs.length} argumentos.`);
        } catch (error) { javaFeedback(String(error), "error"); }
        finally { button.disabled = false; }
      });
      return button;
    }));
  } catch (error) { console.warn("No se pudieron calcular los presets de Java", error); }
}

export async function saveJavaSettings() {
  if (!state.activeInstance) return javaFeedback("Prepara la instancia en Biblioteca para ajustar su Java.", "error");
  const jvmArgs = el<HTMLTextAreaElement>("#jvm-args").value.split("\n").map(line => line.trim()).filter(Boolean);
  const memoryMb = Number(el<HTMLInputElement>("#memory").value) * 1024;
  try {
    state.activeInstance = await invoke<ManagedInstance>("save_java_settings", { instanceId: state.activeInstance.id, memoryMb, jvmArgs });
    showJavaSettings();
    javaFeedback(`Argumentos guardados: ${state.activeInstance.jvmArgs.length}.`);
  } catch (error) { javaFeedback(String(error), "error"); }
}

export async function refreshGameModes() {
  const list = el("#game-mode-list");
  try {
    const modes = await invoke<GameMode[]>("list_game_modes", { instanceId: state.selectedInstanceId });
    list.replaceChildren(...modes.map(mode => {
      const row = document.createElement("div"); row.className = "content-entry";
      const copy = document.createElement("div");
      const title = Object.assign(document.createElement("strong"), { textContent: mode.active ? `${mode.label} · activo` : mode.label });
      const detail = Object.assign(document.createElement("small"), { textContent: mode.customized ? `Personalizado · ${mode.keybindCount} keybinds` : mode.description });
      copy.append(title, detail);
      const actions = document.createElement("div"); actions.className = "account-actions";
      const use = Object.assign(document.createElement("button"), { className: mode.active ? "secondary" : "primary", textContent: "Usar" });
      use.addEventListener("click", async () => {
        if (await gameIsRunning()) return;
        try { showNotice(await invoke<string>("apply_game_mode", { instanceId: state.selectedInstanceId, mode: mode.id }), "success"); await refreshGameModes(); }
        catch (error) { showNotice(String(error), "error"); }
      });
      const save = Object.assign(document.createElement("button"), { className: "secondary", textContent: "Guardar actual" });
      save.addEventListener("click", async () => {
        if (await gameIsRunning()) return;
        if (mode.customized && !(await confirmAction(`¿Reemplazar lo guardado en ${mode.label} con el HUD y keybinds actuales?`))) return;
        try { showNotice(await invoke<string>("save_game_mode", { instanceId: state.selectedInstanceId, mode: mode.id }), "success"); await refreshGameModes(); }
        catch (error) { showNotice(String(error), "error"); }
      });
      actions.append(use, save);
      row.append(copy, actions); return row;
    }));
  } catch (error) {
    list.textContent = `No se pudieron leer los modos: ${String(error)}`;
  }
}

export const recommendedProfileOption: Record<string, string> = { BATERIA: "battery", RAM_MINIMA: "memory_saver", EQUILIBRADO: "balanced", COMPETITIVO: "competitive" };

// Detecta el equipo una vez, al abrir Rendimiento. "Aplicar" queda desactivado
// hasta que se sabe qué perfil recomendar.
export function detectHardware() {
  if (hardwareDetection) return hardwareDetection;
  const button = el<HTMLButtonElement>("#recommend-profile");
  button.disabled = true;
  el("#hardware-summary").textContent = "Detectando memoria y procesador…";
  hardwareDetection = invoke<HardwareProfile>("recommend_hardware_profile").then(recommendation => {
    hardwareRecommendation = recommendation;
    const value = recommendedProfileOption[recommendation.profile];
    const name = el<HTMLSelectElement>("#profile").querySelector<HTMLOptionElement>(`option[value="${value}"]`)?.textContent ?? recommendation.profile;
    el("#hardware-summary").textContent = `${name} con ${Math.round(recommendation.recommendedMemoryMb / 1024)} GB · tu equipo: ${Math.round(recommendation.memoryMb / 1024)} GB RAM, ${recommendation.cpuThreads} hilos${recommendation.onBattery ? ", con batería" : ""}`;
  }).catch(error => {
    el("#hardware-summary").textContent = `No se pudo detectar tu equipo: ${String(error)}`;
    hardwareDetection = null;
  }).finally(() => {
    button.disabled = !hardwareRecommendation;
  });
  return hardwareDetection;
}

export async function recommendProfile() {
  const recommendation = hardwareRecommendation;
  if (!recommendation) return;
  try {
    // Se aplica como si el jugador eligiera ese perfil, así el selector, la
    // descripción y la configuración del mod coinciden con lo aplicado.
    const value = recommendedProfileOption[recommendation.profile] ?? "balanced";
    el<HTMLSelectElement>("#profile").value = value;
    updateProfile(value, true);
    setMemorySlider(recommendation.recommendedMemoryMb);
    if (state.activeInstance) {
      state.activeInstance.memoryMb = Number(el<HTMLInputElement>("#memory").value) * 1024;
      await invoke("upsert_managed_instance", { instance: state.activeInstance });
    }
    showNotice("Perfil recomendado aplicado.", "success");
  } catch (error) { showNotice(`No se pudo aplicar la recomendación: ${String(error)}`, "error"); }
}

// Muestra el perfil elegido. Solo con apply (el jugador lo cambió) se escribe
// en la configuración del mod: al abrir el launcher no se toca nada, así lo
// que se ajustó dentro del juego no se pierde.
export function updateProfile(profile: string, apply = false) {
  const copy: Record<string, string> = {
    custom: "12 chunks visibles y 8 de simulación, conservando partículas y efectos reducidos.",
    competitive: "Prioriza latencia, 1% low y claridad PvP: partículas mínimas, sombras fuera y distancia estable.",
    memory_saver: "Baja la distancia y los efectos al mínimo seguro y deja la memoria en 3 GB para que el sistema tenga más RAM libre.",
    battery: "Limita FPS en segundo plano, distancia y efectos para reducir consumo, temperatura y ruido del portátil.",
    max: "Reduce efectos y carga visual para priorizar la menor latencia y el máximo número de FPS.",
    balanced: "Mantiene buena visibilidad y estabilidad sin sacrificar demasiado rendimiento.",
    quality: "Más distancia, sombras de entidades, más partículas y texturas suavizadas, para equipos con margen.",
  };
  el("#profile-info").textContent = copy[profile] ?? copy.balanced;
  localStorage.setItem("valiand.profile", profile);
  if (!apply) return;
  // Los valores de cada perfil viven en el launcher (profile_settings) y en el
  // mod (OptimizationProfile); aquí solo se manda cuál se eligió.
  void invoke("sync_client_config", { instanceId: state.selectedInstanceId, profile }).catch(error =>
    showNotice(`No se pudo aplicar el perfil: ${String(error)}`, "error"));
  if (profile === "memory_saver") setMemorySlider(3072);
  if (!state.selectedInstanceId.startsWith("server-")) void invoke("apply_profile_content_policy", { instanceId: state.selectedInstanceId, profile }).catch(error =>
    showNotice(`No se pudo ajustar el contenido del perfil: ${String(error)}`, "error"));
  if (state.activeInstance) {
    state.activeInstance.profile = profile.toUpperCase();
    if (profile === "memory_saver") state.activeInstance.memoryMb = 3072;
    void invoke("upsert_managed_instance", { instance: state.activeInstance }).catch(error =>
      showNotice(`No se pudo guardar el perfil de la instancia: ${String(error)}`, "error"));
  }
}

export function setupPerformance() {
  el("#jvm-args").addEventListener("change", () => void saveJavaSettings());
  el("#recommend-profile").addEventListener("click", () => void recommendProfile());
  toolAction("#read-benchmark", async () => { try { const report = await invoke<BenchmarkReport>("read_benchmark", { instanceId: state.selectedInstanceId }); showNotice(report.available ? `${report.averageFps} FPS · 1% low ${report.onePercentLow} · ${report.memoryUsedMb} MB — ${report.recommendation}` : report.recommendation, "success"); } catch (error) { showNotice(String(error), "error"); } });
  toolAction("#analyze-mod-impact", async () => {
    try { const report = await invoke<ModImpactReport>("analyze_mod_impact", { instanceId: state.selectedInstanceId });
      showNotice(`${report.modCount} mods · ${report.totalSizeMb.toFixed(1)} MB · ${report.recommendation}`, "success"); }
    catch (error) { showNotice(`No se pudo analizar: ${String(error)}`, "error"); }
  });
  // Cada optimización experimental se instala con su propio botón, con una
  // copia de seguridad antes por si algo sale mal.
  const installExperimental = async (projectId: string, label: string) => {
    await invoke("create_instance_backup", { instanceId: state.selectedInstanceId });
    await invoke("install_modrinth", { instanceId: state.selectedInstanceId, version: state.selectedMinecraftVersion, projectId });
    showNotice(`${label} instalado. Se guardó una copia antes por si quieres volver atrás.`, "success");
    await showInstanceContent();
  };
  toolAction("#install-bura", () => installExperimental("bura", "Bura"));
  toolAction("#install-rhenium", () => installExperimental("rhenium-mod", "Rhenium"));
  toolAction("#export-profile", async () => {
    try { showNotice(`Perfil exportado: ${await invoke<string>("export_profile", { instanceId: state.selectedInstanceId })}`, "success"); }
    catch (error) { showNotice(`No se pudo exportar el perfil: ${String(error)}`, "error"); }
  });
  toolAction("#import-profile", async () => {
    const profilePath = await pickFile("Perfil de Valiand", "valiandprofile"); if (!profilePath) return;
    try { await invoke<ManagedInstance>("import_profile", { instanceId: state.selectedInstanceId, profilePath }); showNotice("Perfil importado. El estado anterior quedó respaldado.", "success"); await refresh(); }
    catch (error) { showNotice(`No se pudo importar el perfil: ${String(error)}`, "error"); }
  });
  // La lectura lanza procesos del sistema (PowerShell en Windows), así que solo
  // corre mientras "Avanzado" de Rendimiento está abierto y visible.
  window.setInterval(async () => {
    const visible = !document.hidden
      && el('[data-view-panel="performance"]').classList.contains("active")
      && el<HTMLDetailsElement>("#performance-advanced").open;
    if (!visible) return;
    try {
      const runtime = await invoke<RuntimeStatus>("runtime_status");
      if (!runtime.running) {
        el("#telemetry-summary").textContent = "Minecraft no está abierto. Juega con esta sección abierta para ver su consumo.";
        return;
      }
      const telemetry = await invoke<SystemTelemetry>("system_telemetry", { pid: runtime.pid });
      // Solo macOS detecta la limitación térmica; "Normal" no se muestra porque
      // en Windows y Linux no se comprueba.
      const thermal = telemetry.thermalState !== "Normal" ? ` · ${telemetry.thermalState}` : "";
      el("#telemetry-summary").textContent = `${telemetry.processMemoryMb} MB · CPU ${telemetry.processCpuPercent.toFixed(1)}%${thermal} · se actualiza cada 3 s`;
    } catch { /* Optional telemetry must not affect launching. */ }
  }, 3000);
  const profile = el<HTMLSelectElement>("#profile");
  const requestedPreset = "5gb-12-8-v1";
  if (localStorage.getItem("valiand.requestedPreset") !== requestedPreset) {
    localStorage.setItem("valiand.profile", "custom");
    localStorage.setItem("valiand.memory", "5");
    localStorage.setItem("valiand.requestedPreset", requestedPreset);
  }
  const storedProfile = localStorage.getItem("valiand.profile");
  profile.value = storedProfile ?? "custom";
  updateProfile(profile.value);
  profile.addEventListener("change", event => updateProfile((event.target as HTMLSelectElement).value, true));

  const memory = el<HTMLInputElement>("#memory");
  const storedMemory = localStorage.getItem("valiand.memory");
  memory.value = storedMemory ?? "5";
  el<HTMLOutputElement>("#memory-value").value = `${memory.value} GB`;
  memory.addEventListener("input", event => {
    const value = (event.target as HTMLInputElement).value;
    el<HTMLOutputElement>("#memory-value").value = `${value} GB`;
    localStorage.setItem("valiand.memory", value);
    if (state.activeInstance) {
      state.activeInstance.memoryMb = Number(value) * 1024;
      void invoke("upsert_managed_instance", { instance: state.activeInstance }).catch(error =>
        showNotice(`No se pudo guardar la memoria: ${String(error)}`, "error"));
    }
  });
}
