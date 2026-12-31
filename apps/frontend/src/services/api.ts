import { placeName } from "@/lib/places";
// In production (Docker) NEXT_PUBLIC_API_URL is unset, so API_BASE is "" and
// all fetches use relative "/api/..." paths routed to the backend by nginx.
// In dev, .env sets NEXT_PUBLIC_API_URL=http://localhost:4000 for cross-port access.
const API_BASE = process.env.NEXT_PUBLIC_API_URL || "";

// ─── Types ──────────────────────────────────────────────────────────

export interface PrimStop {
  arrid: string;
  arrname: string;
  arrtype: string;
  /** Modes desservant l'arrêt (libellés FR : Métro, Train, Bus, Tramway…). */
  arrmodes?: string[];
  /** Lignes desservant l'arrêt (mode + nom). */
  arrlines?: { mode: string; name: string }[];
  arrtown: string;
  arrpostalregion: string;
  arrgeopoint: { lon: number; lat: number };
  arraccessibility: string;
}

export interface NearbyVelibStation {
  id: string;
  name: string;
  position: { lon: number; lat: number };
  available_bikes: number;
  available_ebikes: number;
  available_mechanical: number;
  available_bike_stands: number;
  capacity: number;
  is_renting: boolean;
  is_returning: boolean;
  distance: number; // mètres
  arrondissement: string;
}

export interface PrimDataResponse<T> {
  total_count: number;
  results: T[];
}

export interface GeocodeResult {
  label: string;
  score: number;
  type: string;
  city: string;
  postcode: string;
  context: string;
  geometry: { type: string; coordinates: [number, number] }; // [lon, lat]
  /** Absent pour un arrêt GTFS. */
  isParis?: boolean;
  /** Présents pour les arrêts GTFS (type === "gtfs_stop") : modes desservant l'arrêt. */
  modes?: string[];
  /** Lignes desservant l'arrêt (mode + nom). */
  lines?: { mode: string; name: string }[];
  /** ID arrêt GTFS (type === "gtfs_stop"). */
  gtfsStopId?: string;
}

export interface GeocodeResponse {
  total_count: number;
  results: GeocodeResult[];
}

export interface ReverseGeocodeResult {
  label: string;
  type: string;
  city: string;
  postcode: string;
  context?: string;
  geometry?: { type: string; coordinates: [number, number] };
  housenumber?: string;
  street?: string;
  isParis: boolean;
}

/** Ligne impactée structurée pour l'affichage (C6 — miroir du backend). */
export interface ElevatorAlert {
  id: string;
  station: string;
  /** Emplacement dans la gare. */
  text: string;
}

export interface LastDeparture {
  lineName: string;
  headsign: string;
  departureTime: string;
}

export interface AffectedLine {
  /** Nom d'affichage, ex. "Bus 6541", "RER A", "Métro 8". */
  name: string;
  /** Mode de transport déduit du nom. */
  mode: "metro" | "rer" | "tram" | "bus" | "transilien" | "autre";
  /** Code de ligne (dernier token), ex. "A", "8", "72", "T3a", "N22". */
  code: string;
  /** Couleur officielle IDFM (hex sans #), quand Navitia l'expose. */
  color?: string;
  /** Identifiant technique de la ligne, quand disponible. */
  lineId?: string;
}

export interface RealtimeAlert {
  id: string;
  headerText: string;
  descriptionText?: string;
  severity: "info" | "warning" | "severe" | "unknown";
  affectedRoutes: string[];
  /** Lignes structurées pour pastilles mode/couleur (C6). */
  affectedLines?: AffectedLine[];
  /** Identifiant technique stable de la ligne impactée quand disponible. */
  lineId?: string;
  /** ISO 8601, heure de Paris. `end` vide : fin inconnue. */
  activePeriod?: { start: string; end: string }[];
  /** false : annoncée, mais pas encore commencée. */
  active?: boolean;
  cause?: string;
  effect?: string;
  /** Texte intégral pour l'affichage déplié « Voir plus » (non tronqué). */
  fullText?: string;
}

export interface JourneySegment {
  type: "walking" | "transit" | "velib";
  mode?: string;
  lineName?: string;
  /** Identifiant technique stable de la ligne (code opérateur) quand disponible. */
  lineId?: string;
  lineColor?: string;
  fromStop?: string;
  toStop?: string;
  durationMinutes: number;
  distanceKm: number;
  numStops?: number;
  departureTime?: string;
  arrivalTime?: string;
  co2Ggrams: number;
  instruction: string;
  // ─── Détails enrichis ────────────────────────────────────────────
  direction?: string;
  platform?: string;
  headsign?: string;
  waitTimeMinutes?: number;
  /** Arrêts desservis, montée et descente comprises (HH:MM:SS). */
  stops?: Array<{ name: string; time?: string }>;
  /** Rues suivies à pied. `turn` : angle en degrés, positif vers la droite. */
  steps?: Array<{ name: string; meters: number; turn: number }>;
  shapeId?: string;
  /**
   * Géométrie réelle du segment (paires [lon, lat]) — embarquée par Navitia
   * dans chaque section (geojson LineString). Présente → la carte trace la
   * vraie trajectoire sans lazy-load /shape/:id. Absente (itinéraire GTFS) →
   * repli sur shapeId (getShape).
   */
  geojson?: Array<[number, number]>;
}

export interface JourneyResult {
  durationMinutes: number;
  transfers: number;
  distanceKm: number;
  co2Ggrams: number;
  segments: JourneySegment[];
  departureTime: string;
  arrivalTime: string;
  /** Durée estimée d'après la distance, sans horaire. */
  isFallback?: boolean;
  /** Horaires prévus, sans le temps réel. */
  scheduled?: boolean;
  /** Aperçu d'un favori : le temps réel reste à demander. */
  preview?: boolean;
  alerts?: RealtimeAlert[];
}

export interface StopDeparture {
  tripId: string;
  routeId: string;
  lineName: string;
  lineColor: string;
  routeType: number;
  headsign: string;
  departureTime: string;
  arrivalTime: string;
  waitMinutes: number;
  platform?: string;
}

export interface NearbyStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  lines: Array<{ id: string; name: string; color: string; type?: number }>;
}

// ─── API Client ─────────────────────────────────────────────────────

class ApiService {
  private baseUrl: string;

  constructor() {
    this.baseUrl = API_BASE;
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  private async fetch<T>(endpoint: string, signal?: AbortSignal): Promise<T> {
    const res = await fetch(`${this.baseUrl}${endpoint}`, { signal });
    if (!res.ok) {
      throw new Error(`API error: ${res.status} ${res.statusText}`);
    }
    return res.json();
  }

  // ─── Lines by Mode ─────────────────────────────────────────────────
  async getLinesByMode(signal?: AbortSignal): Promise<{
    metro: Array<{ id: string; name: string; shortName: string; color: string; status: string }>;
    rer: Array<{ id: string; name: string; shortName: string; color: string; status: string }>;
    tram: Array<{ id: string; name: string; shortName: string; color: string; status: string }>;
    transilien: Array<{ id: string; name: string; shortName: string; color: string; status: string }>;
  }> {
    return this.fetch("/api/transport/lines-by-mode", signal);
  }

  // ─── Stops ──────────────────────────────────────────────────────────
  async searchStops(query: string, limit = 10, signal?: AbortSignal): Promise<PrimDataResponse<PrimStop>> {
    return this.fetch(
      `/api/transport/stops?limit=${limit}&where=search(arrname,"${encodeURIComponent(query)}")`,
      signal,
    );
  }

  // ─── Vélib' proches (F4) ────────────────────────────────────────────
  async getNearbyVelibStations(
    lat: number,
    lon: number,
    radiusKm = 2,
    limit = 10,
    signal?: AbortSignal,
  ): Promise<{ stations: NearbyVelibStation[]; total: number }> {
    return this.fetch(
      `/api/transport/velib-nearby?lat=${lat}&lon=${lon}&radius=${radiusKm}&limit=${limit}`,
      signal,
    );
  }

  // ─── Geocoding ──────────────────────────────────────────────────────
  async geocode(query: string, limit = 5, signal?: AbortSignal): Promise<GeocodeResponse> {
    return this.fetch(
      `/api/transport/geocode?q=${encodeURIComponent(query)}&limit=${limit}`,
      signal,
    );
  }

  // ─── Reverse Geocoding ──────────────────────────────────────────────
  async reverseGeocode(lat: number, lon: number, signal?: AbortSignal): Promise<ReverseGeocodeResult> {
    return this.fetch(`/api/transport/reverse-geocode?lat=${lat}&lon=${lon}`, signal);
  }

  // ─── OSRM Routing — Géométrie réelle ────────────────────────────────
  async getRoute(
    params: {
      originLat: number;
      originLon: number;
      destLat: number;
      destLon: number;
      profile?: "foot" | "bike" | "car";
    },
    signal?: AbortSignal,
  ): Promise<{
    geometry: { type: string; coordinates: [number, number][] };
    distance: number;
    duration: number;
  }> {
    const query = new URLSearchParams({
      originLat: String(params.originLat),
      originLon: String(params.originLon),
      destLat: String(params.destLat),
      destLon: String(params.destLon),
    });
    if (params.profile) query.set("profile", params.profile);
    return this.fetch(`/api/transport/route?${query.toString()}`, signal);
  }

  // ─── Nearby stops ───────────────────────────────────────────────────
  async getNearbyStops(
    lat: number,
    lon: number,
    radiusKm = 0.5,
    limit = 10,
    signal?: AbortSignal,
  ): Promise<{
    stops: Array<{
      id: string;
      name: string;
      lat: number;
      lon: number;
      lines: Array<{ id: string; name: string; color: string; type?: number }>;
    }>;
  }> {
    return this.fetch(
      `/api/transport/nearby?lat=${lat}&lon=${lon}&radius=${radiusKm}&limit=${limit}`,
      signal,
    );
  }

  // ─── Realtime alerts ────────────────────────────────────────────────
  /** Réseau ferré par défaut, ou une ligne précise (bus compris). */
  async getRealtimeAlerts(signal?: AbortSignal, line?: string): Promise<RealtimeAlert[]> {
    const query = line ? `?line=${encodeURIComponent(line)}` : "";
    return this.fetch(`/api/transport/realtime-alerts${query}`, signal);
  }

  async getElevators(signal?: AbortSignal): Promise<ElevatorAlert[]> {
    return this.fetch("/api/transport/elevators", signal);
  }

  // ─── Prochains départs ──────────────────────────────────────────────
  /** `stopId` : un quai, ou plusieurs séparés par des virgules. */
  async getStopTimes(
    stopId: string,
    limit = 5,
    signal?: AbortSignal,
    withLast = false,
  ): Promise<{ departures: StopDeparture[]; lastDepartures?: LastDeparture[] }> {
    const last = withLast ? "&last=true" : "";
    return this.fetch(
      `/api/transport/stop-times?stopId=${encodeURIComponent(stopId)}&limit=${limit}${last}`,
      signal,
    );
  }

  // ─── Shape lazy load ────────────────────────────────────────────────
  async getShape(
    shapeId: string,
    signal?: AbortSignal,
  ): Promise<{
    shapeId: string;
    points: Array<{ lat: number; lon: number; seq: number }>;
  }> {
    return this.fetch(`/api/transport/shape/${encodeURIComponent(shapeId)}`, signal);
  }

  // ─── Journey ────────────────────────────────────────────────────────
  async searchJourney(
    params: {
      originLat: number;
      originLon: number;
      destLat: number;
      destLon: number;
      departureTime?: string;
      modes?: string;
      maxTransfers?: number;
      wheelchairAccessible?: boolean;
      /** Lignes à éviter, ex. « C01742 ». */
      avoid?: string;
      /** Horaires prévus seulement : immédiat, et hors du quota de PRIM. */
      scheduled?: boolean;
    },
    signal?: AbortSignal,
  ): Promise<JourneyResult[]> {
    const query = new URLSearchParams({
      originLat: String(params.originLat),
      originLon: String(params.originLon),
      destLat: String(params.destLat),
      destLon: String(params.destLon),
    });
    if (params.departureTime) query.set("departureTime", params.departureTime);
    if (params.modes) query.set("modes", params.modes);
    if (params.maxTransfers !== undefined)
      query.set("maxTransfers", String(params.maxTransfers));
    if (params.wheelchairAccessible)
      query.set("wheelchair", "true");
    if (params.avoid) query.set("avoid", params.avoid);
    if (params.scheduled) query.set("scheduled", "true");

    const journeys = await this.fetch<JourneyResult[]>(
      `/api/transport/journey?${query.toString()}`,
      signal,
    );
    if (!Array.isArray(journeys)) return [];
    return journeys.map((journey) => ({
      ...journey,
      segments: journey.segments.map((segment) => ({
        ...segment,
        fromStop: placeName(segment.fromStop),
        toStop: placeName(segment.toStop),
        direction: placeName(segment.direction) || undefined,
        headsign: placeName(segment.headsign) || undefined,
        stops: segment.stops?.map((stop) => ({ ...stop, name: placeName(stop.name) })),
      })),
    }));
  }
}

export const apiService = new ApiService();
