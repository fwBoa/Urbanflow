/**
 * Horaires d'une journée tenus en mémoire, et recherche de trajets (RAPTOR).
 *
 * Aucune dépendance : une journée d'Île-de-France tient dans quelques dizaines
 * de Mo et une recherche prend quelques millisecondes, sans base ni réseau.
 * Les heures sont en secondes depuis minuit, au-delà de 86 400 après minuit.
 */
export interface TimetableStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  platform?: string;
  /** Faux seulement si l'arrêt est déclaré inaccessible en fauteuil. */
  accessible: boolean;
}

export interface TimetableRoute {
  id: string;
  /** Code affiché, ex. « 14 », « A ». */
  code: string;
  /** Type GTFS : 0 tram, 1 métro, 2 train, 3 bus. */
  type: number;
  color?: string;
}

export interface Ride {
  route: TimetableRoute;
  headsign: string;
  departure: number;
  arrival: number;
  /** Arrêts desservis, montée et descente comprises. */
  calls: Array<{ stop: TimetableStop; time: number }>;
}

export interface Itinerary {
  departure: number;
  arrival: number;
  /** Marche jusqu'au premier arrêt, puis depuis le dernier (secondes). */
  access: number;
  egress: number;
  rides: Ride[];
  /** Correspondance qui suit chaque trajet, sauf le dernier (secondes). */
  changes: number[];
}

export interface SearchOptions {
  from: { lat: number; lon: number };
  to: { lat: number; lon: number };
  departure: number;
  maxTransfers?: number;
  allows?: (route: TimetableRoute) => boolean;
  wheelchair?: boolean;
  count?: number;
}

/** Courses d'une ligne qui desservent les mêmes arrêts, sans se doubler. */
interface Pattern {
  route: number;
  stops: Int32Array;
  /** 1 : montée interdite, 2 : descente interdite. */
  flags: Uint8Array;
  /** Par course puis par arrêt : arrivée, départ. */
  times: Int32Array;
  headsigns: string[];
  accessible: boolean[];
}

interface RawTrip {
  times: number[];
  headsign: string;
  accessible: boolean;
}

/** Référence interne à une course : indices dans les tableaux ci-dessus. */
interface Leg {
  pattern: number;
  trip: number;
  board: number;
  alight: number;
}

interface Found {
  access: number;
  egress: number;
  legs: Leg[];
  changes: number[];
}

const NEVER = 0x7fffffff;
/** Les rues allongent de 40 % en moyenne le vol d'oiseau. */
export const WALK_DETOUR = 1.4;
const WALK_M_PER_S = 1.12;
/** Trouver l'entrée, descendre au quai, ou en ressortir. */
const STATION_S = 60;
const WALK_RADIUS_M = 1000;
/** Temps minimal entre deux courses au même quai. */
const SAME_STOP_S = 60;
/** Une correspondance de plus doit faire gagner au moins deux minutes. */
const WORTH_A_CHANGE_S = 120;
const DEFAULT_TRANSFERS = 3;
const MAX_TRANSFERS = 5;

/** Brouillon d'une recherche : un jeu de tableaux par nombre de courses. */
interface Round {
  /** Arrivée en véhicule à chaque arrêt. */
  arrivals: Int32Array;
  /** Heure à laquelle on est prêt à remonter, changement compris. */
  ready: Int32Array;
  /** Course empruntée : ligne, rang, montée, descente. */
  legs: Int32Array;
  /** Arrêt d'où l'on est venu à pied, ou -1 si l'on change au même quai. */
  walkedFrom: Int32Array;
}

const NO_BOARDING = 1;
const NO_ALIGHTING = 2;

export function meters(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return 6_371_000 * Math.hypot(x, (b.lat - a.lat) * rad);
}

export function walkSeconds(distance: number): number {
  return Math.round((distance * WALK_DETOUR) / WALK_M_PER_S);
}

export class Timetable {
  private readonly stopIndex = new Map<string, number>();
  private readonly routeIndex = new Map<string, number>();
  private readonly headsigns = new Map<string, string>();
  private raw = new Map<
    string,
    { route: number; stops: number[]; flags: number[]; trips: RawTrip[] }
  >();
  private patterns: Pattern[] = [];
  /** Lignes par arrêt et correspondances, rangées bout à bout. */
  private servedAt = new Int32Array(0);
  private served = new Int32Array(0);
  private walksAt = new Int32Array(0);
  private walks = new Int32Array(0);

  /** Réutilisés d'une recherche à l'autre : le calcul ne s'interrompt jamais. */
  private readonly best: Int32Array;
  private readonly start: Int32Array;
  private readonly rounds: Round[] = [];

  constructor(
    private readonly stops: TimetableStop[],
    private readonly routes: TimetableRoute[],
    private readonly transfers: Array<[string, string, number]>,
  ) {
    stops.forEach((stop, i) => this.stopIndex.set(stop.id, i));
    routes.forEach((route, i) => this.routeIndex.set(route.id, i));
    this.best = new Int32Array(stops.length);
    this.start = new Int32Array(stops.length);
  }

  get tripCount(): number {
    return this.patterns.reduce((n, p) => n + p.headsigns.length, 0);
  }

  // ─── Chargement ──────────────────────────────────────────────────────

  addTrip(
    routeId: string,
    headsign: string,
    accessible: boolean,
    calls: Array<{
      stopId: string;
      arrival: number;
      departure: number;
      flags: number;
    }>,
  ): void {
    const route = this.routeIndex.get(routeId);
    if (route === undefined) return;
    const stops: number[] = [];
    const flags: number[] = [];
    const times: number[] = [];
    for (const call of calls) {
      const stop = this.stopIndex.get(call.stopId);
      if (stop === undefined) continue;
      stops.push(stop);
      flags.push(call.flags);
      times.push(call.arrival, call.departure);
    }
    if (stops.length < 2) return;
    const key = `${route}|${stops.join()}|${flags.join('')}`;
    let group = this.raw.get(key);
    if (!group) {
      group = { route, stops, flags, trips: [] };
      this.raw.set(key, group);
    }
    // Une seule copie de chaque direction : elles se répètent par milliers.
    const shared = this.headsigns.get(headsign) ?? headsign;
    this.headsigns.set(shared, shared);
    group.trips.push({ times, headsign: shared, accessible });
  }

  /** À appeler une fois toutes les courses ajoutées. */
  finish(): this {
    for (const { route, stops, flags, trips } of this.raw.values()) {
      trips.sort((a, b) => a.times[1] - b.times[1]);
      for (const lane of splitOvertaking(trips)) {
        const times = new Int32Array(lane.length * stops.length * 2);
        lane.forEach((trip, i) => times.set(trip.times, i * stops.length * 2));
        this.patterns.push({
          route,
          stops: Int32Array.from(stops),
          flags: Uint8Array.from(flags),
          times,
          headsigns: lane.map((trip) => trip.headsign),
          accessible: lane.map((trip) => trip.accessible),
        });
      }
    }
    this.raw = new Map();

    const served: Array<[number, number, number]> = [];
    this.patterns.forEach((pattern, p) =>
      pattern.stops.forEach((stop, position) =>
        served.push([stop, p, position]),
      ),
    );
    [this.servedAt, this.served] = groupByStop(served, this.stops.length);

    const walks: Array<[number, number, number]> = [];
    for (const [from, to, seconds] of this.transfers) {
      const a = this.stopIndex.get(from);
      const b = this.stopIndex.get(to);
      if (a !== undefined && b !== undefined && a !== b) {
        walks.push([a, b, seconds]);
      }
    }
    [this.walksAt, this.walks] = groupByStop(walks, this.stops.length);
    return this;
  }

  // ─── Recherche ───────────────────────────────────────────────────────

  /**
   * Trajets les plus rapides, avec une variante par une autre ligne et les
   * départs suivants, triés par heure d'arrivée.
   */
  search(options: SearchOptions): Itinerary[] {
    const count = options.count ?? 5;
    const access = this.within(options.from, options.wheelchair);
    const egress = this.within(options.to, options.wheelchair);
    if (access.size === 0 || egress.size === 0) return [];

    const kept = new Map<string, Itinerary>();
    const run = (departure: number, banned?: number): Found[] => {
      const found = this.earliest(access, egress, departure, options, banned);
      for (const item of found) {
        const itinerary = this.describe(item);
        const key = itinerary.rides
          .map((ride) => `${ride.route.id}@${ride.departure}`)
          .join();
        if (!kept.has(key)) kept.set(key, itinerary);
      }
      return found;
    };

    const first = run(options.departure);
    if (first.length === 0) return [];
    if (count > 1) {
      run(options.departure, this.mainRoute(first[first.length - 1]));
      for (let turn = 0; turn < 4 && kept.size < count + 2; turn++) {
        const next = Math.min(...[...kept.values()].map((i) => i.departure));
        const latest = Math.max(...[...kept.values()].map((i) => i.departure));
        if (run((turn === 0 ? next : latest) + 60).length === 0) break;
      }
    }

    const all = [...kept.values()];
    return all
      .filter((item) => !all.some((other) => dominates(other, item)))
      .sort((a, b) => a.arrival - b.arrival || b.departure - a.departure)
      .slice(0, count);
  }

  /** Arrêts à distance de marche, avec le temps pour s'y rendre. */
  private within(
    point: { lat: number; lon: number },
    wheelchair?: boolean,
  ): Map<number, number> {
    const reach = new Map<number, number>();
    this.stops.forEach((stop, i) => {
      if (Math.abs(stop.lat - point.lat) > 0.01) return;
      if (wheelchair && !stop.accessible) return;
      if (this.servedAt[i] === this.servedAt[i + 1]) return;
      const distance = meters(point, stop);
      if (distance <= WALK_RADIUS_M) {
        reach.set(i, walkSeconds(distance) + STATION_S);
      }
    });
    return reach;
  }

  private round(k: number): Round {
    const size = this.stops.length;
    const round = (this.rounds[k] ??= {
      arrivals: new Int32Array(size),
      ready: new Int32Array(size),
      legs: new Int32Array(size * 4),
      walkedFrom: new Int32Array(size),
    });
    round.arrivals.fill(NEVER);
    round.ready.fill(NEVER);
    round.walkedFrom.fill(-1);
    return round;
  }

  /** RAPTOR : au tour k, les arrêts atteints avec k + 1 courses. */
  private earliest(
    access: Map<number, number>,
    egress: Map<number, number>,
    departure: number,
    { allows, wheelchair, maxTransfers = DEFAULT_TRANSFERS }: SearchOptions,
    banned?: number,
  ): Found[] {
    const rounds = Math.min(maxTransfers, MAX_TRANSFERS) + 1;
    const best = this.best.fill(NEVER);
    let ready = this.start.fill(NEVER);
    for (const [stop, walk] of access) ready[stop] = departure + walk;
    let marked = new Set<number>(access.keys());
    let bestTotal = NEVER;
    const found: Found[] = [];

    for (let k = 0; k < rounds && marked.size > 0; k++) {
      const starts = new Map<number, number>();
      for (const stop of marked) {
        for (let i = this.servedAt[stop]; i < this.servedAt[stop + 1]; i++) {
          const pattern = this.served[i * 2];
          const position = this.served[i * 2 + 1];
          const known = starts.get(pattern);
          if (known === undefined || position < known) {
            starts.set(pattern, position);
          }
        }
      }

      const round = this.round(k);
      const { arrivals, legs, ready: next } = round;
      const byRide = new Set<number>();
      for (const [p, start] of starts) {
        const pattern = this.patterns[p];
        if (pattern.route === banned) continue;
        if (allows && !allows(this.routes[pattern.route])) continue;
        const length = pattern.stops.length;
        const trips = pattern.headsigns.length;
        let trip = -1;
        let board = -1;
        for (let position = start; position < length; position++) {
          const stop = pattern.stops[position];
          const usable = !wheelchair || this.stops[stop].accessible;
          if (
            trip >= 0 &&
            usable &&
            !(pattern.flags[position] & NO_ALIGHTING)
          ) {
            const arrival = pattern.times[(trip * length + position) * 2];
            if (arrival < best[stop] && arrival < bestTotal) {
              best[stop] = arrival;
              arrivals[stop] = arrival;
              legs[stop * 4] = p;
              legs[stop * 4 + 1] = trip;
              legs[stop * 4 + 2] = board;
              legs[stop * 4 + 3] = position;
              byRide.add(stop);
            }
          }
          const from = ready[stop];
          if (
            from === NEVER ||
            !usable ||
            pattern.flags[position] & NO_BOARDING ||
            (trip >= 0 &&
              from > pattern.times[(trip * length + position) * 2 + 1])
          ) {
            continue;
          }
          let candidate = firstTrip(pattern, position, from);
          while (
            wheelchair &&
            candidate < trips &&
            !pattern.accessible[candidate]
          ) {
            candidate++;
          }
          if (candidate < trips && (trip < 0 || candidate < trip)) {
            trip = candidate;
            board = position;
          }
        }
      }

      // Arrivée à destination avec k correspondances.
      let last = -1;
      let total = bestTotal;
      for (const [stop, walk] of egress) {
        if (arrivals[stop] === NEVER) continue;
        const end = arrivals[stop] + walk;
        if (end < total) {
          total = end;
          last = stop;
        }
      }

      marked = new Set<number>();
      for (const stop of byRide) {
        next[stop] = arrivals[stop] + SAME_STOP_S;
        marked.add(stop);
      }
      for (const stop of byRide) {
        for (let i = this.walksAt[stop]; i < this.walksAt[stop + 1]; i++) {
          const to = this.walks[i * 2];
          const at = arrivals[stop] + this.walks[i * 2 + 1];
          if (at < next[to] && at < best[to] && at < bestTotal) {
            next[to] = at;
            best[to] = Math.min(best[to], at);
            round.walkedFrom[to] = stop;
            marked.add(to);
          }
        }
      }
      ready = next;

      if (last >= 0) {
        if (bestTotal === NEVER || total <= bestTotal - WORTH_A_CHANGE_S) {
          found.push(this.trace(last, k, access, egress));
        }
        bestTotal = total;
      }
    }
    return found;
  }

  /** Remonte les étapes, puis retarde les premières pour attendre moins. */
  private trace(
    last: number,
    round: number,
    access: Map<number, number>,
    egress: Map<number, number>,
  ): Found {
    const path: Leg[] = [];
    const changes: number[] = [];
    let stop = last;
    for (let k = round; k >= 0; k--) {
      const [pattern, trip, board, alight] = this.rounds[k].legs.subarray(
        stop * 4,
        stop * 4 + 4,
      );
      const leg = { pattern, trip, board, alight };
      path.unshift(leg);
      stop = this.patterns[leg.pattern].stops[leg.board];
      if (k === 0) break;
      const from = this.rounds[k - 1].walkedFrom[stop];
      changes.unshift(from < 0 ? SAME_STOP_S : this.walkBetween(from, stop));
      if (from >= 0) stop = from;
    }

    for (let i = path.length - 2; i >= 0; i--) {
      const leg = path[i];
      const limit = this.timeOf(path[i + 1], 'departure') - changes[i];
      const pattern = this.patterns[leg.pattern];
      for (let t = leg.trip + 1; t < pattern.headsigns.length; t++) {
        const later = { ...leg, trip: t };
        if (this.timeOf(later, 'arrival') > limit) break;
        if (pattern.accessible[leg.trip] && !pattern.accessible[t]) continue;
        path[i] = later;
      }
    }
    return {
      access: access.get(stop) ?? 0,
      egress: egress.get(last) ?? 0,
      legs: path,
      changes,
    };
  }

  private walkBetween(from: number, to: number): number {
    for (let i = this.walksAt[from]; i < this.walksAt[from + 1]; i++) {
      if (this.walks[i * 2] === to) return this.walks[i * 2 + 1];
    }
    return SAME_STOP_S;
  }

  private timeOf(leg: Leg, event: 'departure' | 'arrival'): number {
    const { times, stops } = this.patterns[leg.pattern];
    return event === 'departure'
      ? times[(leg.trip * stops.length + leg.board) * 2 + 1]
      : times[(leg.trip * stops.length + leg.alight) * 2];
  }

  /** Ligne sur laquelle on passe le plus de temps. */
  private mainRoute(found: Found): number {
    const time = (leg: Leg) =>
      this.timeOf(leg, 'arrival') - this.timeOf(leg, 'departure');
    const longest = found.legs.reduce((a, b) => (time(b) > time(a) ? b : a));
    return this.patterns[longest.pattern].route;
  }

  private describe({ access, egress, legs, changes }: Found): Itinerary {
    const rides = legs.map((leg): Ride => {
      const pattern = this.patterns[leg.pattern];
      const calls: Ride['calls'] = [];
      for (let position = leg.board; position <= leg.alight; position++) {
        const at = (leg.trip * pattern.stops.length + position) * 2;
        calls.push({
          stop: this.stops[pattern.stops[position]],
          time: pattern.times[position === leg.board ? at + 1 : at],
        });
      }
      return {
        route: this.routes[pattern.route],
        headsign: pattern.headsigns[leg.trip],
        departure: this.timeOf(leg, 'departure'),
        arrival: this.timeOf(leg, 'arrival'),
        calls,
      };
    });
    return {
      access,
      egress,
      rides,
      changes,
      departure: rides[0].departure - access,
      arrival: rides[rides.length - 1].arrival + egress,
    };
  }
}

/** Première course dont le départ à cet arrêt n'est pas encore passé. */
function firstTrip(pattern: Pattern, position: number, from: number): number {
  const length = pattern.stops.length;
  let low = 0;
  let high = pattern.headsigns.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (pattern.times[(middle * length + position) * 2 + 1] < from) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** Un express peut doubler un omnibus : chacun va alors dans son groupe. */
function splitOvertaking(trips: RawTrip[]): RawTrip[][] {
  const lanes: RawTrip[][] = [];
  for (const trip of trips) {
    const lane = lanes.find((candidate) => {
      const previous = candidate[candidate.length - 1].times;
      return trip.times.every((time, i) => time >= previous[i]);
    });
    if (lane) lane.push(trip);
    else lanes.push([trip]);
  }
  return lanes;
}

/** Range des triplets [arrêt, a, b] par arrêt, dans deux tableaux compacts. */
function groupByStop(
  entries: Array<[number, number, number]>,
  stops: number,
): [Int32Array<ArrayBuffer>, Int32Array<ArrayBuffer>] {
  const offsets = new Int32Array(stops + 1);
  for (const [stop] of entries) offsets[stop + 1]++;
  for (let i = 0; i < stops; i++) offsets[i + 1] += offsets[i];
  const cursor = offsets.slice();
  const values = new Int32Array(entries.length * 2);
  for (const [stop, a, b] of entries) {
    const at = cursor[stop]++ * 2;
    values[at] = a;
    values[at + 1] = b;
  }
  return [offsets, values];
}

/** Partir plus tard, arriver plus tôt, sans changer davantage. */
function dominates(a: Itinerary, b: Itinerary): boolean {
  if (a === b) return false;
  const asGood =
    a.departure >= b.departure &&
    a.arrival <= b.arrival &&
    a.rides.length <= b.rides.length;
  const better =
    a.departure > b.departure ||
    a.arrival < b.arrival ||
    a.rides.length < b.rides.length;
  return asGood && better;
}
