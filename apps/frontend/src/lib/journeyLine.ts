import type { JourneyResult, JourneySegment } from "@/services/api";
import { getModeColor } from "@/lib/modeMeta";

/** Famille graphique d'une ligne : fixe la forme de sa pastille. */
export type LineShape = "metro" | "rer" | "tram" | "bus" | "train" | "velib";

export interface JourneyLeg {
  kind: "walk" | "line";
  minutes: number;
  /** Présents uniquement pour un tronçon en véhicule. */
  code?: string;
  color?: string;
  shape?: LineShape;
}

const NAVY = "#1A1A2E";

function normalize(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function lineShape(mode?: string, lineName?: string): LineShape {
  const value = normalize(`${mode ?? ""} ${lineName ?? ""}`);
  if (/velib|velo/.test(value)) return "velib";
  if (/metro/.test(value)) return "metro";
  if (/rer/.test(value)) return "rer";
  if (/tram/.test(value)) return "tram";
  // Le GTFS range les RER parmi les trains : « Train A » est le RER A.
  if (/transilien|train/.test(value)) return /\b[a-e]$/.test(value.trim()) ? "rer" : "train";
  // Sans mode explicite, le code suffit pour les lignes à lettre et les trams.
  const code = value.trim();
  if (/^[a-e]$/.test(code)) return "rer";
  if (/^[h-u]$/.test(code)) return "train";
  if (/^t\d/.test(code)) return "tram";
  if (/^(1[0-4]|[1-9]|[37]\s?b(is)?)$/.test(code)) return "metro";
  return "bus";
}

/**
 * Mode d'un départ GTFS, déduit de `route_type` (0 tram, 1 métro, 2 rail)
 * plutôt que du nom : une ligne « M » de bus n'est pas un métro.
 */
export function modeFromRouteType(routeType: number, lineName: string): LineShape {
  if (routeType === 0) return "tram";
  if (routeType === 1) return "metro";
  if (routeType === 2) return /^(rer\s*)?[a-e]$/i.test(lineName.trim()) ? "rer" : "train";
  return "bus";
}

/** Code court d'une ligne : « Métro 14 » → « 14 », « RER A » → « A ». */
export function lineCode(lineName?: string, shape?: LineShape): string {
  const name = (lineName ?? "")
    .trim()
    .replace(/^(m[ée]tro|rer|tram(way)?|bus|transilien|train|ligne)\s+/i, "");
  return shape === "metro" ? name.replace(/^m(?=\d)/i, "") : name;
}

function luminance(hex: string): number {
  const channels = hex.replace("#", "").match(/\w\w/g);
  if (!channels || channels.length < 3) return 0;
  const [r, g, b] = channels.map((c) => {
    const v = parseInt(c, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Blanc tant qu'il reste lisible en gras (3:1 au moins), sinon bleu nuit. Le
 * seuil garde le blanc officiel des RER A et B.
 */
export function readableTextOn(hex: string): string {
  return 1.05 / (luminance(hex) + 0.05) >= 3.3 ? "#FFFFFF" : NAVY;
}

/** Navitia décrit l'attente à quai comme une marche sans distance ni trajet. */
export function isWait(segment: JourneySegment): boolean {
  return (
    segment.type === "walking" &&
    segment.distanceKm === 0 &&
    !segment.geojson?.length &&
    (segment.fromStop ?? "") === (segment.toStop ?? "")
  );
}

/**
 * Traduit un trajet en tronçons à dessiner. Les attentes sont rattachées à la
 * marche qui précède : elles comptent dans la durée sans ajouter de symbole.
 */
export function journeyLegs(segments: JourneySegment[]): JourneyLeg[] {
  const legs: JourneyLeg[] = [];
  const addWalk = (minutes: number) => {
    if (minutes <= 0) return;
    const last = legs[legs.length - 1];
    if (last?.kind === "walk") last.minutes += minutes;
    else legs.push({ kind: "walk", minutes });
  };

  for (const seg of segments) {
    if (seg.type === "walking") {
      addWalk(seg.durationMinutes);
      continue;
    }
    addWalk(seg.waitTimeMinutes ?? 0);
    const shape = seg.type === "velib" ? "velib" : lineShape(seg.mode, seg.lineName);
    legs.push({
      kind: "line",
      minutes: Math.max(1, seg.durationMinutes),
      code: lineCode(seg.lineName, shape),
      color: seg.lineColor || getModeColor(seg.mode, seg.lineName),
      shape,
    });
  }
  return legs;
}

export function walkingMinutes(journey: Pick<JourneyResult, "segments">): number {
  return journey.segments
    .filter((s) => s.type === "walking" && !isWait(s))
    .reduce((total, s) => total + s.durationMinutes, 0);
}

/**
 * Minutes depuis minuit. Accepte « 14:05:00 » (Navitia, GTFS) et une date ISO
 * (itinéraire estimé). Les heures GTFS au-delà de 24 h sont ramenées au jour.
 */
export function clockMinutes(value?: string): number | null {
  if (!value) return null;
  if (value.includes("T")) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.getHours() * 60 + date.getMinutes();
  }
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  return match ? (Number(match[1]) % 24) * 60 + Number(match[2]) : null;
}

export function formatClock(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

/** Heure affichable, ou null si la donnée est absente ou illisible. */
export function clockLabel(value?: string): string | null {
  const minutes = clockMinutes(value);
  return minutes === null ? null : formatClock(minutes);
}

export function arrivalLabel(journey: JourneyResult): string | null {
  const departure = clockMinutes(journey.departureTime);
  const arrival = clockMinutes(journey.arrivalTime);
  if (arrival !== null && arrival !== departure) return formatClock(arrival);
  return departure === null ? null : formatClock(departure + journey.durationMinutes);
}

export interface TimeScale {
  /** Repères horaires, du premier départ à la dernière arrivée. */
  ticks: string[];
  /** Position de chaque trajet sur l'échelle commune, en pourcentage. */
  positions: Array<{ left: number; width: number }>;
}

/** Place tous les trajets sur une même échelle de temps pour les comparer. */
export function timeScale(journeys: JourneyResult[], tickCount = 5): TimeScale | null {
  if (journeys.length === 0) return null;
  const reference = clockMinutes(journeys[0].departureTime);
  if (reference === null) return null;

  const spans = journeys.map((j) => {
    const departure = clockMinutes(j.departureTime) ?? reference;
    // Écart le plus court autour de minuit : 23:55 et 00:05 sont voisins.
    const offset = ((departure - reference + 720 + 1440) % 1440) - 720;
    return { start: offset, end: offset + Math.max(1, j.durationMinutes) };
  });
  const start = Math.min(...spans.map((s) => s.start));
  const total = Math.max(...spans.map((s) => s.end)) - start;

  return {
    ticks: Array.from({ length: tickCount }, (_, i) =>
      formatClock(reference + start + (total * i) / (tickCount - 1)),
    ),
    positions: spans.map((s) => ({
      left: ((s.start - start) / total) * 100,
      width: ((s.end - s.start) / total) * 100,
    })),
  };
}
