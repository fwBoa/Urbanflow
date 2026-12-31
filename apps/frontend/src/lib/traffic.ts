import type { AffectedLine, RealtimeAlert } from "@/services/api";
import { formatClock, lineShape, type LineShape } from "@/lib/journeyLine";

export type LineState = "interrupted" | "disrupted" | "works" | "upcoming" | "info" | "normal";

export const STATE_LABEL: Record<LineState, string> = {
  interrupted: "Interrompu en partie",
  disrupted: "Perturbé",
  works: "Travaux",
  upcoming: "À venir",
  info: "Information",
  normal: "Rien à signaler",
};

const STATE_RANK: Record<LineState, number> = {
  interrupted: 0,
  disrupted: 1,
  works: 2,
  upcoming: 3,
  info: 4,
  normal: 5,
};

/** Du plus au moins fréquenté : le métro et le RER passent en premier. */
const SHAPE_RANK: Record<LineShape, number> = {
  metro: 0,
  rer: 1,
  tram: 2,
  train: 3,
  bus: 4,
  velib: 5,
};

export function alertState(alert: RealtimeAlert): LineState {
  if (alert.severity === "info" || alert.severity === "unknown") return "info";
  if (alert.active === false) return "upcoming";
  if (alert.cause === "travaux") return "works";
  return alert.severity === "severe" ? "interrupted" : "disrupted";
}

export function byState(a: RealtimeAlert, b: RealtimeAlert): number {
  return STATE_RANK[alertState(a)] - STATE_RANK[alertState(b)];
}

export function bareLineId(id?: string | null): string {
  return (id ?? "").replace(/^(line:)?IDFM:/i, "").toUpperCase();
}

export function alertShape(line: AffectedLine): LineShape {
  return lineShape(line.mode === "autre" ? undefined : line.mode, line.name);
}

/** Alertes d'une ligne, de la plus gênante à la moins gênante. */
export function alertsOfLine(alerts: RealtimeAlert[], lineId: string): RealtimeAlert[] {
  const id = bareLineId(lineId);
  return alerts
    .filter((a) => a.affectedLines?.some((l) => bareLineId(l.lineId) === id))
    .sort(byState);
}

export function lineState(alerts: RealtimeAlert[]): LineState {
  return alerts.length === 0 ? "normal" : alertState([...alerts].sort(byState)[0]);
}

export interface TrafficItem {
  title: string;
  state: LineState;
  lines: AffectedLine[];
  alert: RealtimeAlert;
}

function titleKey(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(perturbation|interruption|20\d\d)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Une même annonce publiée ligne par ligne (tempête, fermeture de stations) ne
 * fait qu'une entrée. Les simples informations restent sur la page de la ligne.
 */
export function trafficItems(alerts: RealtimeAlert[]): TrafficItem[] {
  const items = new Map<string, TrafficItem>();
  for (const alert of [...alerts].sort(byState)) {
    const state = alertState(alert);
    const lines = alert.affectedLines ?? [];
    if (state === "info" || lines.length === 0) continue;
    const key = `${state}|${titleKey(alert.headerText)}`;
    const item = items.get(key);
    if (!item) {
      items.set(key, { title: alert.headerText, state, lines: [...lines], alert });
      continue;
    }
    for (const line of lines) {
      if (!item.lines.some((l) => l.name === line.name)) item.lines.push(line);
    }
  }
  const rank = (item: TrafficItem) => Math.min(...item.lines.map((l) => SHAPE_RANK[alertShape(l)]));
  return [...items.values()].sort(
    (a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || rank(a) - rank(b),
  );
}

function parseStamp(stamp: string): Date | null {
  const date = new Date(stamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dayLabel(date: Date, now: Date): string {
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(date) - midnight(now)) / 86_400_000);
  if (days === 0) return "aujourd'hui";
  if (days === 1) return "demain";
  return `le ${date.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}`;
}

/** « Jusqu'à demain 3:00 », ou « Dès aujourd'hui 14:00 » si c'est à venir. */
export function periodLabel(alert: RealtimeAlert, now = new Date()): string | null {
  const period = alert.activePeriod?.[0];
  if (!period) return null;
  const upcoming = alert.active === false;
  const date = parseStamp(upcoming ? period.start : period.end);
  if (!date) return null;
  // Navitia met une fin à plusieurs mois quand elle est inconnue.
  if (!upcoming && date.getTime() - now.getTime() > 60 * 86_400_000) return null;
  const minutes = date.getHours() * 60 + date.getMinutes();
  const clock = minutes === 0 ? "" : ` ${formatClock(minutes)}`;
  const day = dayLabel(date, now);
  if (day === "aujourd'hui") return `${upcoming ? "Dès" : "Jusqu'à"}${clock || " ce soir"}`;
  if (upcoming) return `Dès ${day}${clock}`;
  return `Jusqu'${day.startsWith("le ") ? `au ${day.slice(3)}` : `à ${day}`}${clock}`;
}
