// Punto de entrada del launcher. Aquí solo se conectan las secciones: cada una
// vive en su propio módulo (cuentas, red, lanzamiento, instancias, herramientas,
// rendimiento, ajustes…) y expone una función setup que enlaza sus botones.
import { createIcons, Activity, AppWindow, Archive, ArrowLeft, CloudDownload, Coffee, Copy, Cpu, Crown, Download, FileSearch, FlaskConical, FolderOpen, Gamepad2, Gauge, History, ImagePlus, Info, Library, ListChecks, Lock, LogIn, LogOut, Map as MapIcon, MemoryStick, Newspaper, Package, PackageSearch, PanelTop, Power, Puzzle, RefreshCw, ScrollText, Settings, Settings2, Share2, ShieldCheck, SlidersHorizontal, Sparkles, Stethoscope, Trash2, Type, Upload, UserPlus, UserRound, Wrench, X } from "lucide";
import { exit } from "@tauri-apps/plugin-process";
import { setupOwner } from "./owner";
import type { ViewName } from "./types";
import { state } from "./state";
import { all, el } from "./dom";
import { setupNotice, showNotice, showToast } from "./notice";
import { pageCopy, renderBrandIcons, setupRailMenus, setupSubviews, switchView } from "./views";
import { checkForValiandUpdate, setupUpdater } from "./updater";
import { displayBackground, loadAsset, setupHomeMedia, startHomePreview } from "./home-media";
import { displaySkin, setupSkin } from "./skin-ui";
import { refreshAccounts, setupAccounts } from "./accounts";
import { publishedSequence, refreshNetwork, setupNetwork, showPublishedNetwork } from "./network-ui";
import { refreshRuntime, setupLaunch } from "./launch";
import { loadSelectedVersion, loadVersionCatalog, refresh, refreshManagedInstances, setupInstances } from "./instances";
import { setupLibraryTools } from "./library-tools";
import { loadJavaPresets, setupPerformance } from "./performance";
import { setupSettings } from "./settings";

// La ventana es un navegador por dentro (WebView2 en Windows, WebKit en macOS).
// Se bloquean sus atajos que no tienen sentido en un launcher: imprimir,
// guardar la página, ver el código, buscar y recargar (que perdería el estado).
// En desarrollo (servidor de Vite en el puerto 1420) se deja recargar.
const BLOCKED_SHORTCUTS = new Set(["p", "s", "u", "f", "g", "j", "o"]);
document.addEventListener("keydown", event => {
  const key = event.key.toLowerCase();
  const mod = event.ctrlKey || event.metaKey;
  const reload = key === "f5" || (mod && key === "r");
  if ((mod && BLOCKED_SHORTCUTS.has(key)) || (reload && location.port !== "1420")) event.preventDefault();
}, { capture: true });
// Sin el menú del botón derecho del navegador (Imprimir, Recargar…), salvo en
// los campos de texto, donde sirve para copiar y pegar.
document.addEventListener("contextmenu", event => {
  const target = event.target as HTMLElement | null;
  if (!target?.closest("input, textarea, [contenteditable='true'], pre")) event.preventDefault();
});


window.addEventListener("DOMContentLoaded", async () => {
  // Bind essential navigation before any native or storage operation. Optional
  // services may fail, but they must never leave the launcher unresponsive.
  all(".nav-item, .rail-btn[data-view]").forEach(button => button.addEventListener("click", () => switchView(button.dataset.view as ViewName)));
  createIcons({
    icons: { Activity, AppWindow, Archive, ArrowLeft, CloudDownload, Coffee, Copy, Cpu, Crown, Download, FileSearch, FlaskConical, FolderOpen, Gamepad2, Gauge, History, ImagePlus, Info, Library, ListChecks, Lock, LogIn, LogOut, Map: MapIcon, MemoryStick, Newspaper, Package, PackageSearch, PanelTop, Power, Puzzle, RefreshCw, ScrollText, Settings, Settings2, Share2, ShieldCheck, SlidersHorizontal, Sparkles, Stethoscope, Trash2, Type, Upload, UserPlus, UserRound, Wrench, X },
    attrs: { width: "20", height: "20", "stroke-width": "1.75", class: "icon" }
  });
  renderBrandIcons();
  setupRailMenus();
  el("#back-home").addEventListener("click", () => switchView("home"));
  el("#menu-exit").addEventListener("click", () => { void exit(0); });
  void setupOwner({
    notice: showNotice,
    toast: showToast,
    openView: view => switchView(view),
    publishedBranding: () => ({ logo: state.network?.logo ?? null, background: state.network?.background ?? null }),
    publishedServer: id => {
      const server = state.network?.servers.find(item => item.id === id);
      return { logo: server?.logo ?? null, background: server?.background ?? null, title: server?.titleImage ?? null };
    },
    livePrimary: () => state.network?.error ? null : state.network?.primaryServer ?? null,
    publishedSequence,
    showPublished: async previous => {
      const overview = await showPublishedNetwork(previous);
      return overview && { primary: overview.servers.find(server => server.id === overview.primaryServer)?.name ?? null };
    },
    previewHome: startHomePreview,
  }).catch(error => console.error("owner", error));
  all<HTMLElement>("[data-open-view]").forEach(button => button.addEventListener("click", () => switchView(button.dataset.openView as ViewName)));
  localStorage.removeItem("valiand.sidebarCollapsed");

  setupNotice();
  setupSubviews();
  setupInstances();
  setupLaunch();
  setupLibraryTools();
  setupPerformance();
  setupNetwork();
  setupHomeMedia();
  setupAccounts();
  setupSkin();
  setupSettings();
  setupUpdater();

  void loadJavaPresets();
  void refreshAccounts();
  await Promise.allSettled([refreshRuntime(), loadSelectedVersion().then(() => refreshManagedInstances())]);
  void loadVersionCatalog();
  window.setInterval(refreshRuntime, 1000);

  try {
    displayBackground(await loadAsset("home-background"));
    void refreshNetwork();
    const savedSkin = await loadAsset("local-skin");
    if (savedSkin) displaySkin(savedSkin, localStorage.getItem("valiand.skinName") ?? "Skin importada");
  } catch (error) {
    console.warn("No se pudieron restaurar los recursos visuales locales", error);
  }

  if (localStorage.getItem("valiand.updateCheck") !== "false") void checkForValiandUpdate();

  const savedView = (localStorage.getItem("valiand.view") as ViewName | null) ?? "home";
  switchView(savedView in pageCopy ? savedView : "home");
  await refresh();
});
