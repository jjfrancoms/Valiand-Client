// Navegación entre secciones, menús del riel y enlaces de la barra superior.

import { siDiscord, siGithub } from "simple-icons";
import { loadOwnerPanel } from "./owner";
import type { SectionName, SubviewName, ViewName } from "./types";
import { logoutAccount } from "./accounts";
import { all, el } from "./dom";
import { endHomePreview, homePreview, syncBackgroundPlayback } from "./home-media";
import { detectHardware } from "./performance";

export const pageCopy: Record<SectionName, [string, string]> = {
  home: ["Inicio", "Prepara Minecraft para jugar con Valiand."],
  news: ["Noticias", "Novedades de la red y del servidor principal."],
  instances: ["Biblioteca", ""],
  performance: ["Rendimiento", ""],
  account: ["Cuenta", "Gestiona Microsoft, la licencia y el acceso sin conexión."],
  settings: ["Ajustes", ""],
  owner: ["Owner", ""],
};

// Enlaces de la barra superior. Esta invitación se usa si la red no publicó la
// suya en Owner › Tu red › Discord; vacía y sin la de la red, no hay ícono.
export const DISCORD_INVITE_URL = "https://discord.gg/uvfgdDteEP";

export const GITHUB_REPOSITORY_URL = "https://github.com/jjfrancoms/Valiand-Client";

export const isDiscordInvite = (url: string) => /^https:\/\/(discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]+\/?$/.test(url);

// Cada vista propia pertenece a una sección: su pestaña sigue marcada y
// «Volver» regresa a ella.
export const subviewParent: Record<SubviewName, SectionName> = {
  content: "instances",
  verify: "instances",
  backups: "instances",
  crash: "instances",
  diagnostics: "instances",
  logs: "instances",
};

export const sectionOf = (view: ViewName): SectionName =>
  view in subviewParent ? subviewParent[view as SubviewName] : view as SectionName;

export function switchView(view: ViewName) {
  const section = sectionOf(view);
  // Salir de Inicio termina la vista previa de la red y devuelve lo de antes.
  if (homePreview && section !== "home") endHomePreview();
  all(".nav-item, .rail-btn[data-view]").forEach(button => {
    const active = button.dataset.view === section;
    button.classList.toggle("active", active);
    button.setAttribute("aria-current", active ? "page" : "false");
  });
  all(".view").forEach(panel => panel.classList.toggle("active", panel.dataset.viewPanel === view));
  el("#page-title").textContent = pageCopy[section][0];
  el("#page-description").textContent = pageCopy[section][1];
  // Al volver a abrir el launcher se entra a la sección, no a una vista propia.
  localStorage.setItem("valiand.view", section);
  document.body.classList.toggle("home-active", section === "home");
  document.body.dataset.view = section;
  if (section === view) delete document.body.dataset.subview;
  else document.body.dataset.subview = view;
  syncBackgroundPlayback();
  document.querySelector("main")?.scrollTo({ top: 0, behavior: "smooth" });
  if (view === "owner") void loadOwnerPanel();
  if (view === "performance") void detectHardware();
}

/** Abre la vista propia de una acción y luego la llena. Los botones
 * «Volver» (data-back-view) regresan a la sección. */
export function openSubview(view: SubviewName, fill: () => unknown) {
  switchView(view);
  el<HTMLElement>(`[data-view-panel="${view}"] .subview-back`).focus({ preventScroll: true });
  return fill();
}

export function setupSubviews() {
  all<HTMLButtonElement>("[data-back-view]").forEach(button =>
    button.addEventListener("click", () => switchView(button.dataset.backView as ViewName)));
  // Esc también vuelve, salvo que haya un diálogo abierto encima.
  document.addEventListener("keydown", event => {
    const subview = document.body.dataset.subview as SubviewName | undefined;
    if (event.key !== "Escape" || !subview || document.querySelector("dialog[open]")) return;
    switchView(subviewParent[subview]);
  });
}

// Logos de marca (Simple Icons, CC0) para Discord y GitHub.
export function renderBrandIcons() {
  const brands: Record<string, { path: string }> = { discord: siDiscord, github: siGithub };
  all("[data-brand]").forEach(slot => {
    const brand = brands[slot.dataset.brand ?? ""];
    if (!brand) return;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("icon", "brand");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", brand.path);
    svg.append(path);
    slot.replaceWith(svg);
  });
}

// Menús emergentes del engranaje y del avatar de la barra lateral.
export function setupRailMenus() {
  const menus = [
    { trigger: el<HTMLButtonElement>("#settings-menu-button"), menu: el("#settings-menu") },
    { trigger: el<HTMLButtonElement>("#account-menu"), menu: el("#profile-menu") }
  ];
  const close = (focusTrigger = false) => menus.forEach(({ trigger, menu }) => {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (focusTrigger) trigger.focus();
  });
  const open = (trigger: HTMLButtonElement, menu: HTMLElement) => {
    close();
    el("#settings-menu-owner").hidden = el("#owner-nav").hidden;
    menu.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    const rect = trigger.getBoundingClientRect();
    menu.style.left = `${rect.right + 12}px`;
    menu.style.top = `${Math.max(8, Math.min(rect.bottom - menu.offsetHeight, window.innerHeight - menu.offsetHeight - 8))}px`;
    menu.querySelector<HTMLButtonElement>(".rail-menu-item:not([hidden])")?.focus();
  };
  menus.forEach(({ trigger, menu }) => {
    trigger.addEventListener("click", event => {
      event.stopPropagation();
      if (menu.hidden) open(trigger, menu); else close();
    });
    menu.addEventListener("click", event => {
      const item = (event.target as HTMLElement).closest<HTMLElement>(".rail-menu-item, .quick-accounts button");
      if (!item) return;
      if (item.dataset.go) switchView(item.dataset.go as ViewName);
      close();
    });
    menu.addEventListener("keydown", event => {
      const items = [...menu.querySelectorAll<HTMLButtonElement>(".rail-menu-item:not([hidden]), .quick-accounts button")];
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
    });
  });
  el("#menu-logout").addEventListener("click", () => void logoutAccount());
  document.addEventListener("click", event => {
    if (!menus.some(({ menu }) => menu.contains(event.target as Node))) close();
  });
  document.addEventListener("keydown", event => { if (event.key === "Escape") close(true); });
  window.addEventListener("resize", () => close());
}
