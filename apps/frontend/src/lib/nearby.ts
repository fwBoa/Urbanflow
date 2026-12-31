import type { NearbyStop } from "@/services/api";
import { lineShape, modeFromRouteType, type LineShape } from "@/lib/journeyLine";
import { metersBetween, type Point } from "@/lib/guidance";
import { placeName } from "@/lib/places";

export interface StopLine {
  id: string;
  name: string;
  color: string;
  shape: LineShape;
}

/** Un lieu tel qu'on le nomme, réunissant tous ses quais et poteaux. */
export interface StopGroup {
  name: string;
  lat: number;
  lon: number;
  ids: string[];
  lines: StopLine[];
  meters: number;
}

const ORDER: Record<LineShape, number> = { metro: 0, rer: 1, train: 2, tram: 3, bus: 4, velib: 5 };

function key(name: string): string {
  return placeName(name)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function groupStops(stops: NearbyStop[], from: Point): StopGroup[] {
  const groups = new Map<string, StopGroup>();
  for (const stop of stops) {
    // Un quai sans ligne n'a aucun départ à montrer.
    if (stop.lines.length === 0) continue;
    const meters = metersBetween(from, stop);
    const id = key(stop.name);
    let group = groups.get(id);
    if (!group) {
      group = {
        name: placeName(stop.name),
        lat: stop.lat,
        lon: stop.lon,
        ids: [],
        lines: [],
        meters,
      };
      groups.set(id, group);
    }
    group.ids.push(stop.id);
    group.meters = Math.min(group.meters, meters);
    for (const line of stop.lines) {
      if (group.lines.some((l) => l.id === line.id)) continue;
      group.lines.push({
        ...line,
        shape:
          line.type === undefined
            ? lineShape(undefined, line.name)
            : modeFromRouteType(line.type, line.name),
      });
    }
  }
  const sorted = [...groups.values()].sort((a, b) => a.meters - b.meters);
  for (const group of sorted) {
    group.lines.sort(
      (a, b) =>
        ORDER[a.shape] - ORDER[b.shape] ||
        a.name.localeCompare(b.name, "fr", { numeric: true }),
    );
  }
  return sorted;
}
