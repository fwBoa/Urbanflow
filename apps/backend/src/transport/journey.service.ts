import { Injectable, Logger } from '@nestjs/common';
import { GtfsParserService } from './gtfs-parser.service';
import { CarbonService } from './carbon.service';
import { PrimService } from './prim.service';
import {
  Itinerary,
  meters,
  Ride,
  TimetableRoute,
  WALK_DETOUR,
  walkSeconds,
} from './timetable';
import { TimetableService } from './timetable.service';

/**
 * Types pour le calcul d'itinéraires
 */
export interface JourneyQuery {
  /** Point de départ (lat, lon) */
  origin: { lat: number; lon: number };
  /** Point d'arrivée (lat, lon) */
  destination: { lat: number; lon: number };
  /** Date et heure de départ (ISO string) */
  departureTime?: string;
  /** Date et heure d'arrivée souhaitée (ISO string) */
  arrivalTime?: string;
  /** Modes de transport autorisés */
  modes?: TransportMode[];
  /** Accessibilité fauteuil roulant */
  wheelchairAccessible?: boolean;
  /** Nombre maximum de correspondances */
  maxTransfers?: number;
  /** Lignes à éviter, ex. « C01742 ». */
  avoidLines?: string[];
}

export type TransportMode =
  | 'metro'
  | 'rer'
  | 'transilien'
  | 'tram'
  | 'bus'
  | 'velib'
  | 'marche';

export interface JourneyAlert {
  id: string;
  headerText: string;
  descriptionText?: string;
  severity: 'info' | 'warning' | 'severe' | 'unknown';
  affectedRoutes: string[];
}

export interface JourneyResult {
  /** Durée totale en minutes */
  durationMinutes: number;
  /** Nombre de correspondances */
  transfers: number;
  /** Distance totale estimée en km */
  distanceKm: number;
  /** Empreinte carbone totale en gCO2 */
  co2Ggrams: number;
  /** Étapes du trajet */
  segments: JourneySegment[];
  /** Heure de départ */
  departureTime: string;
  /** Heure d'arrivée */
  arrivalTime: string;
  /** Durée estimée d'après la distance, sans horaire. */
  isFallback?: boolean;
  /** Horaires prévus, sans le temps réel. */
  scheduled?: boolean;
  /** Alertes temps réel affectant les lignes de ce trajet */
  alerts?: JourneyAlert[];
}

export interface JourneySegment {
  type: 'walking' | 'transit' | 'velib';
  mode?: string;
  /** Ligne (ex: "M1", "RER A", "Bus 42") */
  lineName?: string;
  /** Identifiant technique stable de la ligne (code opérateur) quand disponible. */
  lineId?: string;
  lineColor?: string;
  /** Arrêt de départ */
  fromStop?: string;
  /** Arrêt d'arrivée */
  toStop?: string;
  /** Durée en minutes */
  durationMinutes: number;
  /** Distance en km */
  distanceKm: number;
  /** Nombre de stations/arrêts traversés */
  numStops?: number;
  /** Heure de départ du segment */
  departureTime?: string;
  /** Heure d'arrivée du segment */
  arrivalTime?: string;
  /** Empreinte CO2 du segment */
  co2Ggrams: number;
  /** Shape ID pour trajectoire réelle (lazy load) */
  shapeId?: string;
  /** Instructions textuelles */
  instruction: string;
  /** Direction / terminus */
  direction?: string;
  /** Quai / voie */
  platform?: string;
  /** Destination affichée sur le véhicule */
  headsign?: string;
  /** Temps d'attente estimé en minutes */
  waitTimeMinutes?: number;
  /** Arrêts desservis, montée et descente comprises (HH:MM:SS). */
  stops?: Array<{ name: string; time?: string }>;
  /** Rues suivies à pied. `turn` : angle en degrés, positif vers la droite. */
  steps?: Array<{ name: string; meters: number; turn: number }>;
  /**
   * Géométrie réelle du segment (paires [lon, lat]) — embarquée par Navitia
   * dans chaque section (geojson LineString). Présente → la carte trace la
   * vraie trajectoire sans lazy-load /shape/:id. Absente (itinéraire GTFS) →
   * le frontend retombe sur shapeId.
   */
  geojson?: Array<[number, number]>;
}

const DAY_S = 86_400;
/** Avant 4 h, les trains de nuit appartiennent encore à la veille. */
const NIGHT_ENDS_S = 4 * 3600;
/** Au-delà, marcher de bout en bout n'est plus une proposition utile. */
const MAX_WALK_S = 30 * 60;
const BIKE_KMH = 15;
const VELIB_RADIUS_KM = 1;
/** Un véhicule parcourt en moyenne 20 % de plus que la ligne droite. */
const RIDE_DETOUR = 1.2;

/**
 * Trajets calculés sur place, d'après les horaires prévus. Sert les aperçus de
 * favoris et prend le relais de PRIM quand il est en panne ou à court de quota.
 */
@Injectable()
export class JourneyService {
  private readonly logger = new Logger(JourneyService.name);

  constructor(
    private readonly gtfsParser: GtfsParserService,
    private readonly timetables: TimetableService,
    private readonly carbonService: CarbonService,
    private readonly primService: PrimService,
  ) {}

  async findJourney(query: JourneyQuery): Promise<JourneyResult[]> {
    const date = query.departureTime
      ? new Date(query.departureTime)
      : new Date();
    const { seconds } = this.gtfsParser.parisClock(date);
    const rides = await this.findRides(query, date, seconds);

    const walk = walkSeconds(meters(query.origin, query.destination));
    const journeys = rides
      .filter((ride) => walk > MAX_WALK_S || ride.arrival < seconds + walk)
      .map((ride) => this.toJourney(ride));
    if (walk <= MAX_WALK_S) journeys.push(this.walkOnly(query, seconds, walk));
    if (query.modes?.includes('velib') && !query.wheelchairAccessible) {
      journeys.push(...(await this.byVelib(query, seconds)));
    }
    return journeys.map((journey) => ({ ...journey, scheduled: true }));
  }

  /** Trajets en transports, ceux de la veille encore en route compris. */
  private async findRides(
    query: JourneyQuery,
    date: Date,
    seconds: number,
  ): Promise<Itinerary[]> {
    const search = async (day: Date, shift: number) =>
      (await this.timetables.forDay(day))
        .search({
          from: query.origin,
          to: query.destination,
          departure: seconds + shift,
          maxTransfers: query.maxTransfers,
          wheelchair: query.wheelchairAccessible,
          allows: allowedRoutes(query),
        })
        .map((found) => shiftBy(found, -shift));

    const today = await search(date, 0);
    if (seconds >= NIGHT_ENDS_S) return today;
    const yesterday = await search(
      new Date(date.getTime() - DAY_S * 1000),
      DAY_S,
    );
    return [...yesterday, ...today]
      .sort((a, b) => a.arrival - b.arrival)
      .slice(0, 5);
  }

  private toJourney(itinerary: Itinerary): JourneyResult {
    const { rides, changes, access, egress, departure, arrival } = itinerary;
    const segments: JourneySegment[] = [];
    const walk = (
      seconds: number,
      from: string,
      to: string,
      start: number,
    ): void => {
      if (seconds < 30) return;
      segments.push({
        type: 'walking',
        mode: 'marche',
        fromStop: from,
        toStop: to,
        durationMinutes: Math.max(1, Math.round(seconds / 60)),
        distanceKm: round((seconds * 1.12) / 1000),
        departureTime: clock(start),
        arrivalTime: clock(start + seconds),
        co2Ggrams: 0,
        instruction: `Marcher jusqu'à ${to}`,
      });
    };

    walk(access, 'Votre position', stopName(rides[0], 0), departure);
    rides.forEach((ride, i) => {
      const previous = rides[i - 1];
      let wait = 0;
      if (previous) {
        const change = changes[i - 1];
        const from = stopName(previous, -1);
        const to = stopName(ride, 0);
        // Même nom de station : la correspondance se fait à l'intérieur.
        walk(change, from, to, previous.arrival);
        wait = ride.departure - previous.arrival - change;
      }
      segments.push(this.rideSegment(ride, Math.max(0, wait)));
    });
    const last = rides[rides.length - 1];
    walk(egress, stopName(last, -1), 'Destination', last.arrival);

    return {
      durationMinutes: Math.round((arrival - departure) / 60),
      transfers: rides.length - 1,
      distanceKm: round(segments.reduce((km, s) => km + s.distanceKm, 0)),
      co2Ggrams: segments.reduce((grams, s) => grams + s.co2Ggrams, 0),
      segments,
      departureTime: clock(departure),
      arrivalTime: clock(arrival),
    };
  }

  private rideSegment(ride: Ride, wait: number): JourneySegment {
    const stops = ride.calls.map((call) => call.stop);
    const distance = stops
      .slice(1)
      .reduce((sum, stop, i) => sum + meters(stops[i], stop), 0);
    const distanceKm = round((distance * RIDE_DETOUR) / 1000);
    const from = stopName(ride, 0);
    const to = stopName(ride, -1);
    return {
      type: 'transit',
      mode: modeName(ride.route),
      lineName: ride.route.code,
      lineId: ride.route.id.replace(/^IDFM:/, ''),
      lineColor: ride.route.color,
      fromStop: from,
      toStop: to,
      durationMinutes: Math.max(
        1,
        Math.round((ride.arrival - ride.departure) / 60),
      ),
      distanceKm,
      numStops: ride.calls.length - 1,
      departureTime: clock(ride.departure),
      arrivalTime: clock(ride.arrival),
      co2Ggrams: Math.round(
        this.carbonService.calculateFromGtfsRouteType(
          ride.route.type,
          distanceKm,
        ).emissionsGco2,
      ),
      instruction: `Prendre ${ride.route.code} de ${from} à ${to}`,
      direction: ride.headsign || undefined,
      headsign: ride.headsign || undefined,
      platform: stops[0].platform,
      waitTimeMinutes: Math.round(wait / 60) || undefined,
      stops: ride.calls.map((call) => ({
        name: call.stop.name,
        time: clock(call.time),
      })),
      // D'arrêt en arrêt : le tracé exact vient avec le trajet en temps réel.
      geojson: stops.map((stop) => [stop.lon, stop.lat]),
    };
  }

  private walkOnly(
    { origin, destination }: JourneyQuery,
    start: number,
    seconds: number,
  ): JourneyResult {
    const minutes = Math.max(1, Math.round(seconds / 60));
    const distanceKm = round(
      (meters(origin, destination) * WALK_DETOUR) / 1000,
    );
    const times = {
      departureTime: clock(start),
      arrivalTime: clock(start + seconds),
    };
    return {
      durationMinutes: minutes,
      transfers: 0,
      distanceKm,
      co2Ggrams: 0,
      ...times,
      segments: [
        {
          type: 'walking',
          mode: 'marche',
          fromStop: 'Votre position',
          toStop: 'Destination',
          durationMinutes: minutes,
          distanceKm,
          co2Ggrams: 0,
          instruction: `Marcher jusqu'à destination (${minutes} min)`,
          ...times,
        },
      ],
    };
  }

  /** Vélib' de station à station, si un vélo et une borne sont disponibles. */
  private async byVelib(
    { origin, destination }: JourneyQuery,
    start: number,
  ): Promise<JourneyResult[]> {
    try {
      const [near, far] = await Promise.all(
        [origin, destination].map((point) =>
          this.primService.getNearbyVelibStations(
            point.lat,
            point.lon,
            VELIB_RADIUS_KM,
            10,
          ),
        ),
      );
      const pickup = near.stations.find(
        (s) => s.is_renting && s.available_bikes > 0,
      );
      const dropoff = far.stations.find(
        (s) => s.is_returning && s.available_bike_stands > 0,
      );
      if (!pickup || !dropoff || pickup.id === dropoff.id) return [];

      const toBike = walkSeconds(meters(origin, pickup.position));
      const fromBike = walkSeconds(meters(dropoff.position, destination));
      const distanceKm = round(
        (meters(pickup.position, dropoff.position) * WALK_DETOUR) / 1000,
      );
      const ride = Math.round((distanceKm / BIKE_KMH) * 3600);
      const step = (
        type: 'walking' | 'velib',
        from: string,
        to: string,
        begin: number,
        seconds: number,
        km: number,
      ): JourneySegment => ({
        type,
        mode: type === 'velib' ? "Vélib'" : 'marche',
        ...(type === 'velib' && { lineName: "Vélib'", lineColor: '#7CB342' }),
        fromStop: from,
        toStop: to,
        durationMinutes: Math.max(1, Math.round(seconds / 60)),
        distanceKm: km,
        departureTime: clock(begin),
        arrivalTime: clock(begin + seconds),
        co2Ggrams: 0,
        instruction: `${type === 'velib' ? "Vélib'" : 'Marcher'} jusqu'à ${to}`,
      });
      const walkKm = (seconds: number) => round((seconds * 1.12) / 1000);
      const segments = [
        step(
          'walking',
          'Votre position',
          pickup.name,
          start,
          toBike,
          walkKm(toBike),
        ),
        step(
          'velib',
          pickup.name,
          dropoff.name,
          start + toBike,
          ride,
          distanceKm,
        ),
        step(
          'walking',
          dropoff.name,
          'Destination',
          start + toBike + ride,
          fromBike,
          walkKm(fromBike),
        ),
      ];
      const total = toBike + ride + fromBike;
      return [
        {
          durationMinutes: Math.round(total / 60),
          transfers: 0,
          distanceKm: round(segments.reduce((km, s) => km + s.distanceKm, 0)),
          co2Ggrams: 0,
          segments,
          departureTime: clock(start),
          arrivalTime: clock(start + total),
        },
      ];
    } catch (error) {
      this.logger.warn(
        `Vélib' indisponible : ${error instanceof Error ? error.message : String(error)}`,
      );
      return [];
    }
  }
}

function round(km: number): number {
  return Math.round(km * 10) / 10;
}

/** Secondes depuis minuit → « 00:12:00 », y compris après minuit. */
function clock(seconds: number): string {
  const s = ((Math.round(seconds) % DAY_S) + DAY_S) % DAY_S;
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

function stopName(ride: Ride, position: 0 | -1): string {
  const calls = ride.calls;
  return calls[position === 0 ? 0 : calls.length - 1].stop.name;
}

function shiftBy(found: Itinerary, seconds: number): Itinerary {
  if (seconds === 0) return found;
  return {
    ...found,
    departure: found.departure + seconds,
    arrival: found.arrival + seconds,
    rides: found.rides.map((ride) => ({
      ...ride,
      departure: ride.departure + seconds,
      arrival: ride.arrival + seconds,
      calls: ride.calls.map((call) => ({ ...call, time: call.time + seconds })),
    })),
  };
}

function isRer(route: TimetableRoute): boolean {
  return route.type === 2 && /^[A-E]$/.test(route.code);
}

function modeName(route: TimetableRoute): string {
  if (route.type === 2) return isRer(route) ? 'RER' : 'Transilien';
  const names: Record<number, string> = {
    0: 'Tramway',
    1: 'Métro',
    6: 'Câble',
    7: 'Funiculaire',
  };
  return names[route.type] ?? 'Bus';
}

/** Lignes acceptées : modes choisis, moins les lignes à éviter. */
function allowedRoutes({
  modes,
  avoidLines = [],
}: JourneyQuery): (route: TimetableRoute) => boolean {
  const avoided = new Set(avoidLines.map((id) => `IDFM:${id}`));
  const wanted = new Set(modes);
  return (route) => {
    if (avoided.has(route.id)) return false;
    if (wanted.size === 0) return true;
    if (route.type === 1) return wanted.has('metro');
    if (route.type === 0) return wanted.has('tram');
    if (route.type === 3) return wanted.has('bus');
    if (route.type === 2)
      return wanted.has(isRer(route) ? 'rer' : 'transilien');
    return true;
  };
}
