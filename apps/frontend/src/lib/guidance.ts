import type { JourneySegment } from "@/services/api";
import { clockMinutes, isWait, lineCode, lineShape, type LineShape } from "@/lib/journeyLine";
import { getModeColor } from "@/lib/modeMeta";

export interface Point {
  lat: number;
  lon: number;
}

type Path = Array<[number, number]>; // [lat, lon]

interface LegBase {
  minutes: number;
  meters: number;
  from: string;
  to: string;
  /** Minutes depuis minuit, si l'horaire est connu. */
  start: number | null;
  end: number | null;
  path: Path;
}

export interface WalkLeg extends LegBase {
  kind: "walk";
  /** Entre deux véhicules : l'utilisateur suit des panneaux, pas des rues. */
  transfer: boolean;
  steps: Array<{ name: string; meters: number; turn: number }>;
}

export interface RideLeg extends LegBase {
  kind: "ride";
  /** Attente à l'arrêt avant le départ. */
  wait: number;
  shape: LineShape;
  code: string;
  color: string;
  direction: string;
  stopCount: number;
  /** Arrêts dans l'ordre, montée et descente comprises. Vide si inconnus. */
  stops: Array<{ name: string; minutes: number | null }>;
  segment: JourneySegment;
}

export type TripLeg = WalkLeg | RideLeg;

const EARTH_M = 6_371_000;
const RAD = Math.PI / 180;

export function metersBetween(a: Point, b: Point): number {
  const h =
    Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(h));
}

function toPath(segment: JourneySegment): Path {
  return (segment.geojson ?? [])
    .map(([lon, lat]) => [lat, lon] as [number, number])
    .filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon));
}

/**
 * Regroupe les tronçons bruts en étapes utiles : les marches qui se suivent
 * n'en font qu'une, et les attentes sont rattachées au véhicule suivant.
 */
export function buildLegs(segments: JourneySegment[]): TripLeg[] {
  const legs: TripLeg[] = [];
  let wait = 0;

  for (const segment of segments) {
    const start = clockMinutes(segment.departureTime);
    const end = clockMinutes(segment.arrivalTime);
    const meters = Math.round(segment.distanceKm * 1000);

    if (isWait(segment)) {
      wait += segment.durationMinutes;
      continue;
    }

    if (segment.type === "walking") {
      const previous = legs[legs.length - 1];
      if (previous?.kind === "walk") {
        previous.minutes += segment.durationMinutes;
        previous.meters += meters;
        previous.to = segment.toStop || previous.to;
        previous.end = end ?? previous.end;
        previous.path.push(...toPath(segment));
        previous.steps.push(...(segment.steps ?? []));
      } else if (segment.durationMinutes > 0 || meters > 0) {
        legs.push({
          kind: "walk",
          minutes: segment.durationMinutes,
          meters,
          from: segment.fromStop ?? "",
          to: segment.toStop ?? "",
          start,
          end,
          path: toPath(segment),
          transfer: false,
          steps: [...(segment.steps ?? [])],
        });
      }
      continue;
    }

    const shape = segment.type === "velib" ? "velib" : lineShape(segment.mode, segment.lineName);
    const stops = (segment.stops ?? []).map((s) => ({
      name: s.name,
      minutes: clockMinutes(s.time),
    }));
    legs.push({
      kind: "ride",
      minutes: Math.max(1, segment.durationMinutes),
      wait: wait + (segment.waitTimeMinutes ?? 0),
      meters,
      from: segment.fromStop ?? "",
      to: segment.toStop ?? "",
      start,
      end,
      path: toPath(segment),
      shape,
      code: lineCode(segment.lineName, shape),
      color: segment.lineColor || getModeColor(segment.mode, segment.lineName),
      direction: segment.direction || segment.headsign || segment.toStop || "",
      stopCount: stops.length > 1 ? stops.length - 1 : (segment.numStops ?? 0),
      stops: stops.length > 1 ? stops : [],
      segment,
    });
    wait = 0;
  }

  legs.forEach((leg, i) => {
    if (leg.kind === "walk") {
      leg.transfer = legs[i - 1]?.kind === "ride" && legs[i + 1]?.kind === "ride";
    }
  });
  return legs;
}

/** Projection d'une position sur un tracé : écart et part déjà parcourue. */
export function projectOnPath(
  position: Point,
  path: Path,
): { distance: number; traveled: number; total: number } | null {
  if (path.length < 2) return null;
  const lonScale = Math.cos(position.lat * RAD);
  let best = Infinity;
  let traveled = 0;
  let total = 0;

  for (let i = 1; i < path.length; i++) {
    const [aLat, aLon] = path[i - 1];
    const [bLat, bLon] = path[i];
    const length = metersBetween({ lat: aLat, lon: aLon }, { lat: bLat, lon: bLon });
    const dx = (bLon - aLon) * lonScale;
    const dy = bLat - aLat;
    const squared = dx * dx + dy * dy;
    const t =
      squared === 0
        ? 0
        : Math.max(
            0,
            Math.min(
              1,
              ((position.lon - aLon) * lonScale * dx + (position.lat - aLat) * dy) / squared,
            ),
          );
    const distance = metersBetween(position, {
      lat: aLat + t * (bLat - aLat),
      lon: aLon + t * (bLon - aLon),
    });
    if (distance < best) {
      best = distance;
      traveled = total + t * length;
    }
    total += length;
  }
  return { distance: best, traveled, total };
}

/** Écart entre deux heures, au plus court autour de minuit. */
export function minutesFrom(reference: number, value: number): number {
  return ((((value - reference + 720) % 1440) + 1440) % 1440) - 720;
}

export interface Fix extends Point {
  accuracy: number;
}

/** Au-delà, la position est trop vague : c'est le cas sous terre. */
export const MAX_ACCURACY_M = 80;
const OFF_ROUTE_M = 50;
const ARRIVAL_M = 30;
const STATION_M = 60;

export interface GuidanceInput {
  legs: TripLeg[];
  /** Étape en cours ; elle n'avance que vers l'avant, sauf choix manuel. */
  legIndex: number;
  /** Heure actuelle, en minutes depuis minuit (décimales admises). */
  now: number;
  /** Heure de début de l'étape, pour estimer sans GPS ni horaire. */
  legStartedAt: number;
  /** Position récente et assez précise, sinon null. */
  fix: Fix | null;
  destination: Point | null;
}

export interface GuidanceState {
  legIndex: number;
  /** Part de l'étape déjà parcourue, de 0 à 1. */
  fraction: number;
  /** « clock » : position déduite de l'horaire, faute de GPS exploitable. */
  source: "gps" | "clock";
  offRoute: boolean;
  arrived: boolean;
  /** Le véhicule n'est pas encore parti. */
  waiting: boolean;
}

function isNear(fix: Fix, path: Path, end: "start" | "end", radius: number): boolean {
  const point = end === "start" ? path[0] : path[path.length - 1];
  return Boolean(point) && metersBetween(fix, { lat: point[0], lon: point[1] }) <= radius;
}

function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * Situe l'utilisateur sur son trajet.
 *
 * À pied, le GPS fait foi. Dans un véhicule, il devient souvent muet : on se
 * rabat sur l'horaire. L'horaire seul ne fait jamais descendre l'utilisateur,
 * car un train en retard l'annoncerait à tort dans la correspondance.
 */
export function locate(input: GuidanceInput): GuidanceState {
  const { legs, now, fix, destination } = input;
  const legIndex = Math.min(input.legIndex, legs.length - 1);
  const leg = legs[legIndex];
  const next = legs[legIndex + 1];
  const projection = fix ? projectOnPath(fix, leg.path) : null;
  const tolerance = fix ? Math.min(fix.accuracy, OFF_ROUTE_M) : 0;

  const advance = (): GuidanceState => ({
    legIndex: legIndex + 1,
    fraction: 0,
    source: fix ? "gps" : "clock",
    offRoute: false,
    arrived: false,
    waiting: next?.kind === "ride" && next.start !== null && minutesFrom(now, next.start) > 0,
  });

  const arrived = Boolean(
    fix &&
      destination &&
      legIndex === legs.length - 1 &&
      metersBetween(fix, destination) <= ARRIVAL_M + tolerance / 2,
  );

  if (leg.kind === "walk") {
    if (next?.kind === "ride") {
      const atStop = fix
        ? next.path.length > 1
          ? isNear(fix, next.path, "start", STATION_M)
          : leg.path.length > 1 && isNear(fix, leg.path, "end", STATION_M)
        : // Sans GPS, on est sans doute sous terre : on attend l'heure du départ.
          next.start !== null && minutesFrom(next.start, now) >= 0;
      if (atStop) return advance();
    }
    const fraction = projection
      ? projection.total > 0
        ? projection.traveled / projection.total
        : 0
      : (now - input.legStartedAt) / Math.max(1, leg.minutes);
    return {
      legIndex,
      fraction: arrived ? 1 : clamp(fraction),
      source: projection ? "gps" : "clock",
      // Une correspondance se fait en intérieur : l'écart n'y a pas de sens.
      offRoute: Boolean(
        projection && !leg.transfer && !arrived && projection.distance > OFF_ROUTE_M + tolerance,
      ),
      arrived,
      waiting: false,
    };
  }

  const onTrack = projection !== null && projection.distance <= OFF_ROUTE_M + tolerance * 2;
  const waiting = leg.start !== null && minutesFrom(now, leg.start) > 0;

  if (fix && next && !waiting) {
    const reachedEnd =
      isNear(fix, leg.path, "end", STATION_M) &&
      (leg.end === null || minutesFrom(leg.end, now) >= -1);
    if (reachedEnd) return advance();
  }

  let fraction: number;
  let source: GuidanceState["source"] = "clock";
  if (waiting) {
    fraction = 0;
  } else if (onTrack && projection.total > 0) {
    fraction = projection.traveled / projection.total;
    source = "gps";
  } else {
    const startedAt = leg.start ?? input.legStartedAt;
    fraction = minutesFrom(startedAt, now) / leg.minutes;
  }
  return {
    legIndex,
    fraction: arrived ? 1 : clamp(fraction),
    source,
    offRoute: false,
    arrived,
    waiting,
  };
}

/** Rang du dernier arrêt atteint (0 : arrêt de montée). */
export function currentStop(leg: RideLeg, fraction: number): number {
  const count = Math.max(1, leg.stopCount);
  const first = leg.stops[0]?.minutes;
  const last = leg.stops[leg.stops.length - 1]?.minutes;
  if (first !== undefined && first !== null && last !== undefined && last !== null) {
    // Les arrêts ne sont pas équidistants : on compare à l'horaire de chacun.
    const elapsed = fraction * Math.max(1, minutesFrom(first, last)) + 0.01;
    let index = 0;
    leg.stops.forEach((stop, i) => {
      if (stop.minutes !== null && minutesFrom(first, stop.minutes) <= elapsed) index = i;
    });
    return index;
  }
  return Math.min(count, Math.floor(fraction * count + 0.001));
}

/** Minutes jusqu'à l'arrivée. Un véhicule ne part jamais avant son heure. */
export function remainingMinutes(
  legs: TripLeg[],
  state: Pick<GuidanceState, "legIndex" | "fraction">,
  now: number,
): number {
  let clock = 0;
  for (let i = state.legIndex; i < legs.length; i++) {
    const leg = legs[i];
    const left = i === state.legIndex ? 1 - state.fraction : 1;
    if (leg.kind === "ride" && left === 1) {
      if (leg.start !== null) clock = Math.max(clock, minutesFrom(now, leg.start));
      else clock += leg.wait;
    }
    clock += leg.minutes * left;
  }
  return Math.max(0, clock);
}

/** Retard prévisible au prochain départ, en minutes (0 si c'est tenable). */
export function lateness(
  legs: TripLeg[],
  state: Pick<GuidanceState, "legIndex" | "fraction">,
  now: number,
): number {
  const leg = legs[state.legIndex];
  const next = legs[state.legIndex + 1];
  if (leg?.kind !== "walk" || next?.kind !== "ride" || next.start === null) return 0;
  const reach = leg.minutes * (1 - state.fraction);
  return Math.max(0, Math.round(reach - minutesFrom(now, next.start)));
}

export interface Turn {
  street: string;
  meters: number;
  icon: "straight" | "left" | "right" | "slight-left" | "slight-right" | "uturn";
}

/** Prochain changement de rue, d'après la distance déjà parcourue. */
export function nextTurn(leg: WalkLeg, fraction: number): Turn | null {
  const total = leg.steps.reduce((sum, s) => sum + s.meters, 0);
  if (total === 0) return null;
  let left = fraction * total;
  for (let i = 0; i < leg.steps.length - 1; i++) {
    if (left < leg.steps[i].meters) {
      const step = leg.steps[i + 1];
      const angle = step.turn;
      const size = Math.abs(angle);
      const side = angle > 0 ? "right" : "left";
      return {
        street: step.name,
        meters: leg.steps[i].meters - left,
        icon:
          size < 20 ? "straight" : size < 50 ? `slight-${side}` : size > 150 ? "uturn" : side,
      };
    }
    left -= leg.steps[i].meters;
  }
  return null;
}

/** Distance lisible en marchant : arrondie, jamais au mètre près. */
export function distanceLabel(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
  if (meters < 10) return "Maintenant";
  return `${Math.round(meters / 10) * 10} m`;
}

/** Dioxyde de carbone : grammes, puis kilogrammes au-delà de 1 000 g. */
export function co2Label(grams: number): string {
  return grams < 1000
    ? `${Math.round(grams)} g`
    : `${(grams / 1000).toFixed(1).replace(".", ",")} kg`;
}
