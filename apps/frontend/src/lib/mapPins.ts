import { metersBetween } from "@/lib/guidance";
import { getModeColor } from "@/lib/modeMeta";
import { lineCode, readableTextOn } from "@/lib/journeyLine";
import type { StopLine } from "@/lib/nearby";

/** Repère posé sur la carte ; `html` n'est construit qu'ici, texte échappé. */
export interface MapPin {
  id: string;
  lat: number;
  lon: number;
  label: string;
  html: string;
  onClick: () => void;
  /** Décalage vertical quand un autre repère occupe la place. */
  lift?: number;
}

const CROWDED_M = 70;

/** Remonte un repère posé presque sur un autre, pour que les deux se touchent. */
export function spreadPins(pins: MapPin[]): MapPin[] {
  return pins.map((pin, i) => {
    const below = pins.slice(0, i).filter((other) => metersBetween(pin, other) < CROWDED_M).length;
    return below > 0 ? { ...pin, lift: below * 38 } : pin;
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeColor(color: string | undefined, fallback: string): string {
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

const RADIUS = { metro: "50%", velib: "50%", rer: "6px", train: "6px", bus: "4px", tram: "0" };

export function stopPinHtml(lines: StopLine[]): string {
  const badges = lines.slice(0, 2).map((line) => {
    const color = safeColor(line.color, getModeColor(line.shape, line.name));
    const code = escapeHtml(lineCode(line.name, line.shape));
    return `<b style="background:${color};color:${readableTextOn(color)};border-radius:${RADIUS[line.shape]}">${code}</b>`;
  });
  const more = lines.length > 2 ? `<i>+${lines.length - 2}</i>` : "";
  return `<span class="uf-pin">${badges.join("")}${more}</span>`;
}

export function velibPinHtml(bikes: number): string {
  return `<span class="uf-pin uf-pin-velib" data-empty="${bikes === 0}"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>${Math.max(0, Math.floor(bikes))}</span>`;
}
