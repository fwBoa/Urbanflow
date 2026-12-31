import type { StopDeparture } from "@/services/api";
import { clockLabel, modeFromRouteType, type LineShape } from "@/lib/journeyLine";
import { placeName } from "@/lib/places";

export interface DepartureGroup {
  key: string;
  lineName: string;
  lineColor: string;
  shape: LineShape;
  headsign: string;
  /** Minutes d'attente des prochains passages, dans l'ordre. */
  waits: number[];
  /** Heure du prochain passage, pour une attente longue. */
  nextTime: string | null;
}

/** Regroupe les passages par ligne et direction : une rangée par choix réel. */
export function groupDepartures(departures: StopDeparture[]): DepartureGroup[] {
  const groups = new Map<string, DepartureGroup>();
  for (const d of departures) {
    if (d.waitMinutes < 0) continue;
    const key = `${d.lineName}|${d.headsign}`;
    const group = groups.get(key);
    if (group) {
      if (d.waitMinutes < Math.min(...group.waits)) group.nextTime = clockLabel(d.departureTime);
      if (!group.waits.includes(d.waitMinutes)) group.waits.push(d.waitMinutes);
    } else {
      groups.set(key, {
        key,
        lineName: d.lineName,
        lineColor: d.lineColor,
        shape: modeFromRouteType(d.routeType, d.lineName),
        headsign: placeName(d.headsign),
        waits: [d.waitMinutes],
        nextTime: clockLabel(d.departureTime),
      });
    }
  }
  const sorted = [...groups.values()];
  sorted.forEach((g) => g.waits.sort((a, b) => a - b));
  return sorted.sort((a, b) => a.waits[0] - b.waits[0]);
}
