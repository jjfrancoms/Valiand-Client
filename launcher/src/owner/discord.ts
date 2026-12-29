// Owner › Tu red › Discord: invitación y botones de la actividad.

import { refreshPending } from "./panel";
import type { DiscordConfig, NetworkConfig, PresenceButton } from "./types";
import { group, h, input, statusRow } from "./ui";

// ── Discord ────────────────────────────────────────────────────────────────
// La invitación se usa en el ícono de Discord del launcher; los botones (hasta
// dos) salen en la actividad de cada jugador en Discord. Los mismos límites se
// comprueban al publicar y al armar la red.
export const DISCORD_INVITE = /^https:\/\/(discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]{1,32}\/?$/;

export const httpsLink = (value: string) => {
  try { const url = new URL(value); return url.protocol === "https:" && Boolean(url.hostname) && value.length <= 512; } catch { return false; }
};

export function discordEditor(net: NetworkConfig) {
  const current = net.discord ?? {};
  let invite = current.invite ?? "";
  const slots: PresenceButton[] = [0, 1].map(index => ({ label: current.buttons?.[index]?.label ?? "", url: current.buttons?.[index]?.url ?? "" }));
  // Solo se guarda «discord» en network.json si hay algo escrito.
  const save = () => {
    const buttons = slots.filter(slot => slot.label.trim() || slot.url.trim()).map(slot => ({ label: slot.label.trim(), url: slot.url.trim() }));
    const value: DiscordConfig = { ...(invite.trim() ? { invite: invite.trim() } : {}), ...(buttons.length ? { buttons } : {}) };
    if (Object.keys(value).length) net.discord = value; else delete net.discord;
    refreshPending();
  };
  const hint = () => h("small", { class: "setting-meta", "aria-live": "polite" });
  const inviteHint = hint();
  const checkInvite = () => {
    const value = invite.trim();
    inviteHint.textContent = !value ? "Sin invitación: el ícono de Discord usa la del launcher." : DISCORD_INVITE.test(value) ? "" : "Debe ser una invitación como https://discord.gg/abc123";
    inviteHint.classList.toggle("owner-error", Boolean(value) && !DISCORD_INVITE.test(value));
  };
  const inviteInput = input(invite, value => { invite = value; checkInvite(); save(); }, { class: "setting-input", placeholder: "https://discord.gg/…", maxLength: 80, "aria-label": "Invitación de Discord" });
  checkInvite();
  const buttonRows = slots.map((slot, index) => {
    const status = hint();
    const check = () => {
      const empty = !slot.label.trim() && !slot.url.trim();
      const problem = empty ? "" : !slot.label.trim() || [...slot.label.trim()].length > 32 ? "Ponle un texto de hasta 32 caracteres." : !httpsLink(slot.url.trim()) ? "El enlace debe empezar con https://" : "";
      status.textContent = empty ? "Vacío: no se muestra." : problem;
      status.classList.toggle("owner-error", Boolean(problem));
    };
    const label = input(slot.label, value => { slot.label = value; check(); save(); }, { class: "setting-input", maxLength: 32, placeholder: index === 0 ? "Unirse al Discord" : "Tienda", "aria-label": `Texto del botón ${index + 1}` });
    const url = input(slot.url, value => { slot.url = value; check(); save(); }, { class: "setting-input", maxLength: 512, placeholder: index === 0 ? "https://discord.gg/…" : "https://…", "aria-label": `Enlace del botón ${index + 1}` });
    check();
    return statusRow(`Botón ${index + 1}`, status, label, url);
  });
  return group("Discord", null,
    statusRow("Invitación del servidor", inviteHint, inviteInput),
    ...buttonRows);
}
