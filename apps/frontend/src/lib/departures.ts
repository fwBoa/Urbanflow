import type { StopDeparture } from "@/services/api";
import { modeFromRouteType, type LineShape } from "@/lib/journeyLine";

export interface DepartureGroup {
  key: string;
  lineName: string;
  lineColor: string;
  shape: LineShape;
  headsign: string;
  /** Minutes d'attente des prochains passages, dans l'ordre. */
  waits: number[];
}

/** Regroupe les passages par ligne et direction : une rangée par choix réel. */
export function groupDepartures(departures: StopDeparture[]): DepartureGroup[] {
  const groups = new Map<string, DepartureGroup>();
  for (const d of departures) {
    if (d.waitMinutes < 0) continue;
    const key = `${d.lineName}|${d.headsign}`;
    const group = groups.get(key);
    if (group) {
      if (!group.waits.includes(d.waitMinutes)) group.waits.push(d.waitMinutes);
    } else {
      groups.set(key, {
        key,
        lineName: d.lineName,
        lineColor: d.lineColor,
        shape: modeFromRouteType(d.routeType, d.lineName),
        headsign: d.headsign,
        waits: [d.waitMinutes],
      });
    }
  }
  const sorted = [...groups.values()];
  sorted.forEach((g) => g.waits.sort((a, b) => a - b));
  return sorted.sort((a, b) => a.waits[0] - b.waits[0]);
}
