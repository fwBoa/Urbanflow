import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import type {
  JourneyResult,
  JourneySegment,
  TransportMode,
} from './journey.service';
import type { RealtimeAlert } from './gtfs-rt.service';
import {
  alertsFromReports,
  elevatorsFromReports,
  toAlerts,
  type ElevatorAlert,
  type NavitiaLineReports,
  type NavitiaReportDisruption,
} from './line-reports';

/**
 * Service d'intégration PRIM Navitia (Calculateur IDFM — accès générique v2).
 *
 * Rôle dans l'architecture hybride : couche PRIMAIRE pour le calcul d'itinéraires
 * et les perturbations temps réel. Le RAPTOR/GTFS (journey.service) reste le filet
 * hors-ligne : si Navitia est KO (réseau, quota 1000 req/jour dépassé, 5xx), le
 * controller repli sur GTFS. Les arrêts proches / recherche par nom / départs
 * restent servis par GTFS (local, gratuit, insensible au quota).
 *
 * Auth : header `apikey:` (cf. doc PRIM). La clé doit être abonnée au produit
 * « Calculateur Ile-de-France Mobilités – Accès générique (v2) » sur le
 * marketplace PRIM ; sans cela, l'API répond `{"message":"Unauthorized"}`.
 *
 * Quota : 1000 requêtes par jour pour les clés créées depuis mars 2024, réglable
 * avec PRIM_DAILY_QUOTA. Trois règles l'économisent :
 *  - une même demande en cours n'est envoyée qu'une fois ;
 *  - des trajets déjà reçus resservent tant qu'il en reste à prendre ;
 *  - les trajets laissent toujours au trafic de quoi finir la journée.
 *
 * Doc : https://prim.iledefrance-mobilites.fr/en/apis/idfm-navitia-general-v2
 * Base : https://prim.iledefrance-mobilites.fr/marketplace/v2/navitia
 */
@Injectable()
export class NavitiaService {
  private readonly logger = new Logger(NavitiaService.name);
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs = 15_000;

  private readonly cache = new Map<string, { data: unknown; expiry: number }>();
  private readonly pending = new Map<string, Promise<unknown>>();
  private readonly dailyQuota: number;
  /** Appels du jour. Repart de zéro au redémarrage : un 429 prend le relais. */
  private usage = { day: '', calls: 0 };
  private pausedUntil = 0;
  private readonly CACHE_TTL_MS = 60_000; // 1 min
  private readonly CACHE_MAX = 500;
  private readonly JOURNEYS_TTL_MS = 5 * 60_000;
  private readonly PLANNED_TTL_MS = 30 * 60_000;
  private readonly REPORTS_TTL_MS = 5 * 60_000;
  private readonly STALE_ALERTS_MS = 30 * 60_000;
  private lastAlerts: { at: number; alerts: RealtimeAlert[] } = {
    at: 0,
    alerts: [],
  };

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {
    this.baseUrl = this.configService
      .get<string>('PRIM_API_URL', 'https://prim.iledefrance-mobilites.fr')
      .replace(/\/$/, '');
    this.apiKey = this.configService.get<string>('PRIM_API_KEY', '');
    this.dailyQuota =
      Number(this.configService.get<string>('PRIM_DAILY_QUOTA')) || 1000;
    if (!this.apiKey) {
      this.logger.warn(
        'PRIM_API_KEY is not set — Navitia routing/alerts disabled (GTFS fallback used).',
      );
    }
  }

  /** Indique si Navitia est utilisable (clé configurée). */
  isAvailable(): boolean {
    return this.apiKey.length > 0;
  }

  // ─── Cache ───────────────────────────────────────────────────────────

  private cacheKey(
    path: string,
    params: Record<string, string | string[]>,
  ): string {
    const norm: Record<string, string> = {};
    for (const k of Object.keys(params).sort()) {
      const v = params[k];
      norm[k] = Array.isArray(v) ? [...v].sort().join('|') : v;
    }
    return `${path}?${new URLSearchParams(norm).toString()}`;
  }

  private getCached<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiry) {
      this.cache.delete(key);
      return null;
    }
    return entry.data as T;
  }

  private setCached(key: string, data: unknown, ttlMs: number): void {
    if (this.cache.size >= this.CACHE_MAX) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { data, expiry: Date.now() + ttlMs });
  }

  // ─── Quota ───────────────────────────────────────────────────────────

  /** Appels envoyés aujourd'hui, et ce que le quota autorise. */
  getUsage(): { calls: number; quota: number } {
    const day = this.parisNow().slice(0, 8);
    if (this.usage.day !== day) this.usage = { day, calls: 0 };
    return { calls: this.usage.calls, quota: this.dailyQuota };
  }

  /** Le suivi du trafic a besoin d'un appel toutes les 5 minutes d'ici minuit. */
  private reservedForAlerts(): number {
    const now = this.parisNow();
    const minutes = Number(now.slice(9, 11)) * 60 + Number(now.slice(11, 13));
    return Math.ceil((1440 - minutes) / 5);
  }

  private spend(isJourney: boolean): void {
    if (Date.now() < this.pausedUntil) throw new Error('PRIM en pause (429)');
    const { calls, quota } = this.getUsage();
    if (calls >= quota - (isJourney ? this.reservedForAlerts() : 0)) {
      throw new Error(`Quota PRIM atteint (${calls}/${quota})`);
    }
    this.usage.calls++;
  }

  // ─── Appel HTTP de base ──────────────────────────────────────────────

  /**
   * Appel authentifié vers Navitia. Lève en cas d'échec ou de quota atteint :
   * les trajets sont alors calculés sur place.
   */
  private async callNavitia<T>(
    path: string,
    params: Record<string, string | string[]> = {},
    ttlMs = this.CACHE_TTL_MS,
  ): Promise<T> {
    if (!this.isAvailable()) {
      throw new Error('PRIM_API_KEY not configured');
    }
    const key = this.cacheKey(path, params);
    const cached = this.getCached<T>(key);
    if (cached) return cached;
    const pending = this.pending.get(key);
    if (pending) return pending as Promise<T>;

    const request = this.send<T>(path, params)
      .then((data) => {
        this.setCached(key, data, ttlMs);
        return data;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }

  private async send<T>(
    path: string,
    params: Record<string, string | string[]>,
  ): Promise<T> {
    this.spend(path === '/journeys');
    const url = `${this.baseUrl}/marketplace/v2/navitia${path}`;
    const response = await firstValueFrom(
      this.httpService.get<T>(url, {
        params,
        headers: {
          apikey: this.apiKey,
          Accept: 'application/json',
        },
        timeout: this.timeoutMs,
      }),
    ).catch((error: { response?: { status?: number } }) => {
      if (error.response?.status === 429)
        this.pausedUntil = Date.now() + 60_000;
      throw error;
    });
    return response.data;
  }

  // ─── Itinéraires (journeys) ───────────────────────────────────────────

  /**
   * Calcule des itinéraires via Navitia `journeys` et mappe vers le format
   * `JourneyResult` attendu par le frontend. La géométrie réelle de chaque
   * section est embarquée dans `segments[].geojson` (paires [lon, lat]).
   *
   * @throws si Navitia injoignable / Unauthorized → le controller repli GTFS.
   */
  async findJourneys(
    origin: { lat: number; lon: number },
    destination: { lat: number; lon: number },
    departureTime?: string,
    modes?: TransportMode[],
    maxTransfers?: number,
    wheelchairAccessible?: boolean,
    avoidLines: string[] = [],
  ): Promise<JourneyResult[]> {
    // Onze mètres de précision : deux personnes au même endroit partagent la
    // réponse, et la position qui frémit ne relance pas de calcul.
    const place = (point: { lat: number; lon: number }) =>
      `${point.lon.toFixed(4)};${point.lat.toFixed(4)}`;
    const params: Record<string, string | string[]> = {
      from: place(origin),
      to: place(destination),
      count: '5',
    };
    const now = this.parisNow();
    let at = now;
    if (departureTime) {
      // ISO → Navitia "YYYYMMDDTHHMMSS", à la minute.
      at = `${this.toNavitiaDatetime(new Date(departureTime)).slice(0, 13)}00`;
      params.datetime = at;
      params.datetime_represents = 'departure';
    }
    if (maxTransfers !== undefined) {
      params.max_transfers = String(maxTransfers);
    }
    if (wheelchairAccessible) {
      params.wheelchair = 'true';
    }
    // Filtre modes : on interdit les physical_modes non sélectionnés.
    const forbidden = [
      ...this.forbiddenUrisForModes(modes),
      ...avoidLines.map((id) => `line:IDFM:${id}`),
    ];
    if (forbidden.length > 0) params.forbidden_uris = forbidden;

    const data =
      (!departureTime && this.stillAhead(params, now)) ||
      (await this.callNavitia<NavitiaJourneysResponse>(
        '/journeys',
        params,
        // Un trajet prévu pour plus tard change peu : on le garde plus longtemps.
        at.slice(0, 11) > now.slice(0, 11)
          ? this.PLANNED_TTL_MS
          : this.JOURNEYS_TTL_MS,
      ));
    const journeys = data?.journeys ?? [];
    return journeys.slice(0, 5).map((j) => ({
      ...this.mapJourney(j),
      alerts: this.journeyAlerts(j, data.disruptions ?? []),
    }));
  }

  /**
   * Trajets « maintenant » reçus il y a peu, sans les départs déjà passés. Rien
   * s'il n'en reste pas trois : on redemande alors à Navitia.
   */
  private stillAhead(
    params: Record<string, string | string[]>,
    now: string,
  ): NavitiaJourneysResponse | null {
    const key = this.cacheKey('/journeys', params);
    const kept = this.getCached<NavitiaJourneysResponse>(key);
    if (!kept) return null;
    const journeys = (kept.journeys ?? []).filter(
      (j) => (j.departure_date_time ?? '') >= now,
    );
    if (journeys.length >= 3) return { ...kept, journeys };
    this.cache.delete(key);
    return null;
  }

  /**
   * Mappe un journey Navitia → JourneyResult. Conserve la géométrie (geojson)
   * par section pour que la carte trace la vraie trajectoire sans /shape.
   */
  /**
   * Perturbations de ce trajet précis, bus compris : Navitia les joint à sa
   * réponse. Les simples informations n'en font pas un trajet « perturbé ».
   */
  private journeyAlerts(
    journey: NavitiaJourney,
    disruptions: NavitiaReportDisruption[],
  ): RealtimeAlert[] {
    const links = (journey.sections ?? []).flatMap((section) => {
      const info = section.display_informations;
      return (info?.links ?? [])
        .filter((link) => link.type === 'disruption' && link.id)
        .map((link) => ({
          disruptionId: link.id as string,
          line: {
            id: section.links?.find((l) => l.type === 'line')?.id,
            code: info?.code,
            color: info?.color,
            commercial_mode: { name: info?.commercial_mode },
          },
        }));
    });
    const at = journey.departure_date_time ?? this.parisNow();
    return toAlerts(links, disruptions, at).filter(
      (alert) => alert.active && alert.severity !== 'info',
    );
  }

  private mapJourney(j: NavitiaJourney): JourneyResult {
    const segments: JourneySegment[] = [];
    let totalDistanceKm = 0;
    let totalCo2 = 0;

    for (const section of j.sections ?? []) {
      const seg = this.mapSection(section);
      if (!seg) continue;
      totalDistanceKm += seg.distanceKm;
      totalCo2 += seg.co2Ggrams;
      segments.push(seg);
    }

    // CO₂ global Navitia (gEC) si présent — plus fiable que la somme des sections.
    if (typeof j.co2_emission?.value === 'number') {
      totalCo2 = Math.round(j.co2_emission.value);
    }

    const departureTime = this.fromNavitiaTime(j.departure_date_time);
    const arrivalTime = this.fromNavitiaTime(j.arrival_date_time);

    return {
      durationMinutes: Math.round((j.duration ?? 0) / 60),
      transfers: j.nb_transfers ?? 0,
      distanceKm: Math.round(totalDistanceKm * 10) / 10,
      co2Ggrams: Math.round(totalCo2),
      segments,
      departureTime,
      arrivalTime,
    };
  }

  /**
   * Mappe une section Navitia → JourneySegment.
   * - public_transport → transit (ligne, mode, headsign, geojson, numStops)
   * - street_network/crow_fly/transfer/waiting/... → walking (ou velib si bike)
   */
  private mapSection(section: NavitiaSection): JourneySegment | null {
    const fromName = section.from?.name ?? '';
    const toName = section.to?.name ?? '';
    const durationMin = Math.round((section.duration ?? 0) / 60);
    const geojson = this.extractGeojson(section);
    const distanceKm = geojson ? this.polylineDistanceKm(geojson) : 0;
    const depTime = this.fromNavitiaTime(section.departure_date_time);
    const arrTime = this.fromNavitiaTime(section.arrival_date_time);
    const co2 =
      typeof section.co2_emission?.value === 'number'
        ? Math.round(section.co2_emission.value)
        : 0;

    if (section.type === 'public_transport') {
      const info = section.display_informations ?? {};
      const lineName = info.code || info.name || info.label || '';
      const lineId = info.code || undefined;
      const lineColor = info.color ? `#${info.color}` : undefined;
      const mode = info.commercial_mode || info.physical_mode || 'Transport';
      const numStops = section.stop_date_times?.length ?? 0;
      return {
        type: 'transit',
        mode,
        lineName,
        lineId,
        lineColor,
        fromStop: fromName,
        toStop: toName,
        durationMinutes: durationMin,
        distanceKm: Math.round(distanceKm * 10) / 10,
        numStops: numStops > 0 ? numStops - 1 : 0,
        departureTime: depTime,
        arrivalTime: arrTime,
        co2Ggrams: co2,
        instruction: `Prendre ${lineName || mode} de ${fromName} à ${toName}`,
        direction: info.direction || undefined,
        headsign: info.headsign || info.direction || undefined,
        stops: this.extractStops(section),
        geojson,
      };
    }

    // Sections non transport : street_network / crow_fly / transfer / waiting…
    const modeLower = (section.mode || 'walking').toLowerCase();
    const isBike =
      modeLower === 'bike' || modeLower === 'bicyle' || modeLower === 'bss';
    if (isBike) {
      return {
        type: 'velib',
        mode: "Vélib'",
        lineName: "Vélib'",
        lineColor: '#7CB342',
        fromStop: fromName || 'Station Vélib départ',
        toStop: toName || 'Station Vélib arrivée',
        durationMinutes: durationMin,
        distanceKm: Math.round(distanceKm * 10) / 10,
        departureTime: depTime,
        arrivalTime: arrTime,
        co2Ggrams: 0,
        instruction: `Vélib' de ${fromName} à ${toName} (${durationMin} min)`,
        geojson,
      };
    }

    // Marche (y compris crow_fly de durée 0 — rendu filtré par JourneyLine si from===to)
    return {
      type: 'walking',
      mode: 'marche',
      fromStop: fromName,
      toStop: toName,
      durationMinutes: durationMin,
      distanceKm: Math.round(distanceKm * 10) / 10,
      departureTime: depTime,
      arrivalTime: arrTime,
      co2Ggrams: 0,
      instruction:
        durationMin > 0
          ? `Marcher de ${fromName} à ${toName} (${durationMin} min)`
          : fromName,
      steps: this.extractSteps(section),
      geojson,
    };
  }

  /** Arrêts desservis entre la montée et la descente, avec leur horaire. */
  private extractStops(section: NavitiaSection): JourneySegment['stops'] {
    const stops = (section.stop_date_times ?? [])
      .filter((stop) => stop.stop_point?.name)
      .map((stop) => ({
        name: stop.stop_point?.name ?? '',
        time:
          this.fromNavitiaTime(
            stop.arrival_date_time ?? stop.departure_date_time,
          ) || undefined,
      }));
    return stops.length > 1 ? stops : undefined;
  }

  /** Rues à suivre à pied. Les tronçons sans nom prolongent le précédent. */
  private extractSteps(section: NavitiaSection): JourneySegment['steps'] {
    const steps: NonNullable<JourneySegment['steps']> = [];
    for (const part of section.path ?? []) {
      const meters = Math.round(part.length ?? 0);
      const last = steps[steps.length - 1];
      if (last && (!part.name || part.name === last.name)) {
        last.meters += meters;
      } else {
        steps.push({
          name: part.name ?? '',
          meters,
          turn: Math.round(part.direction ?? 0),
        });
      }
    }
    return steps.length > 0 ? steps : undefined;
  }

  /** Extrait les coordonnées [lon, lat] du geojson LineString d'une section. */
  private extractGeojson(
    section: NavitiaSection,
  ): Array<[number, number]> | undefined {
    const coords = section.geojson?.coordinates;
    if (!Array.isArray(coords) || coords.length === 0) return undefined;
    // Navitia renvoie déjà des paires [lon, lat] — on normalise en nombres.
    return coords
      .map((c) => {
        if (!Array.isArray(c) || c.length < 2) return null;
        const lon = typeof c[0] === 'string' ? parseFloat(c[0]) : c[0];
        const lat = typeof c[1] === 'string' ? parseFloat(c[1]) : c[1];
        if (Number.isNaN(lon) || Number.isNaN(lat)) return null;
        return [lon, lat] as [number, number];
      })
      .filter((p): p is [number, number] => p !== null);
  }

  /** Distance totale d'une polyline (km) — somme haversine des segments. */
  private polylineDistanceKm(points: Array<[number, number]>): number {
    if (points.length < 2) return 0;
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      total += this.haversineKm(
        points[i - 1][1],
        points[i - 1][0],
        points[i][1],
        points[i][0],
      );
    }
    return total;
  }

  // ─── État du trafic (line_reports) ───────────────────────────────────

  /**
   * `/disruptions` compte plus de 12 000 entrées, dans un ordre arbitraire :
   * en lire 50 passait sous silence un RER coupé. `line_reports` rattache
   * chaque perturbation à sa ligne. On s'en tient au réseau ferré, principal
   * et couvert par un seul appel ; les bus se consultent un par un.
   */
  async getAlerts(): Promise<RealtimeAlert[]> {
    try {
      const alerts = alertsFromReports(
        await this.fetchRailReports(),
        this.parisNow(),
      );
      this.lastAlerts = { at: Date.now(), alerts };
      return alerts;
    } catch (error) {
      // Mieux vaut un état d'il y a quelques minutes que rien ; au-delà, on
      // laisse échouer : « rien à signaler » serait faux.
      if (Date.now() - this.lastAlerts.at < this.STALE_ALERTS_MS) {
        return this.lastAlerts.alerts;
      }
      throw error;
    }
  }

  /** Perturbations d'une ligne précise, bus compris. */
  async getLineAlerts(lineId: string): Promise<RealtimeAlert[]> {
    const data = await this.callNavitia<NavitiaLineReports>(
      `/lines/line:IDFM:${lineId}/line_reports`,
      this.reportWindow(),
      this.REPORTS_TTL_MS,
    );
    return alertsFromReports(data, this.parisNow());
  }

  async getElevatorAlerts(): Promise<ElevatorAlert[]> {
    return elevatorsFromReports(await this.fetchRailReports(), this.parisNow());
  }

  private fetchRailReports(): Promise<NavitiaLineReports> {
    return this.callNavitia<NavitiaLineReports>(
      '/line_reports/line_reports',
      {
        ...this.reportWindow(),
        count: '100',
        forbidden_uris: ['Bus', 'Coach', 'Shuttle', 'Funicular'].map(
          (mode) => `physical_mode:${mode}`,
        ),
      },
      this.REPORTS_TTL_MS,
    );
  }

  /** De maintenant à demain, calé sur 5 min pour que le cache serve. */
  private reportWindow(): Record<string, string> {
    const step = this.REPORTS_TTL_MS;
    const start = Math.floor(Date.now() / step) * step;
    return {
      since: this.toNavitiaDatetime(new Date(start)),
      until: this.toNavitiaDatetime(new Date(start + 24 * 3_600_000)),
      depth: '0',
      disable_geojson: 'true',
    };
  }

  private parisNow(): string {
    return this.toNavitiaDatetime(new Date());
  }

  // ─── Filtre modes → forbidden_uris Navitia ───────────────────────────

  /**
   * Convertit les modes souhaités en `forbidden_uris` Navitia (physical_mode
   * à interdire). Navitia interdit par liste : on interdit tout ce qui n'est
   * pas explicitement demandé (quand une liste de modes est fournie).
   * Marche toujours autorisée (transit/accès impossible sinon).
   *
   * Par défaut (aucun mode précisé), on autorise tous les transports en commun
   * mais PAS le Vélib' (bike-sharing). Il faut explicitement demander 'velib'
   * pour l'inclure.
   */
  private forbiddenUrisForModes(modes?: TransportMode[]): string[] {
    const all = [
      'Metro',
      'Bus',
      'Tramway',
      'Rail',
      'RapidTransit',
      'Funicular',
      'Shuttle',
      'Bike',
    ];
    const want = new Set<string>();
    for (const m of modes || []) {
      if (m === 'metro') want.add('Metro');
      if (m === 'rer' || m === 'transilien') {
        want.add('RapidTransit');
        want.add('Rail');
      }
      if (m === 'tram') want.add('Tramway');
      if (m === 'bus') want.add('Bus');
      if (m === 'velib') want.add('Bike');
    }

    // Aucun mode précisé → transport en commun uniquement, Vélib' interdit.
    if (want.size === 0) {
      return ['physical_mode:Bike'];
    }

    // Si l'utilisateur demande seulement marche/velib (pas de transit),
    // on interdit tous les modes de transport en commun.
    const hasTransit =
      want.has('Metro') ||
      want.has('Bus') ||
      want.has('Tramway') ||
      want.has('Rail') ||
      want.has('RapidTransit');
    if (!hasTransit) {
      return all.filter((m) => !want.has(m)).map((m) => `physical_mode:${m}`);
    }

    // Sinon on filtre normalement : on interdit ce qui n'est pas demandé.
    return all.filter((m) => !want.has(m)).map((m) => `physical_mode:${m}`);
  }

  // ─── Utilitaires temps ───────────────────────────────────────────────

  /** Date JS → "YYYYMMDDTHHMMSS" (Navitia, fuseau Europe/Paris via Intl). */
  private toNavitiaDatetime(date: Date): string {
    const ymd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Paris',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);
    const parts = time.split(':').map(Number);
    let h = parts[0] ?? 0;
    const m = parts[1] ?? 0;
    const s = parts[2] ?? 0;
    if (h === 24) h = 0;
    return `${ymd.replace(/-/g, '')}T${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}${String(s).padStart(2, '0')}`;
  }

  /** "20260706T104818" → "10:48:18" (HH:MM:SS, format attendu par le frontend). */
  private fromNavitiaTime(navitiaTime?: string): string {
    if (!navitiaTime) return '';
    const t = navitiaTime.split('T')[1];
    if (!t || t.length < 6) return '';
    return `${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}`;
  }

  private haversineKm(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
}

// ─── Types Navitia (subset utilisé) ────────────────────────────────────

interface NavitiaJourneysResponse {
  journeys?: NavitiaJourney[];
  disruptions?: NavitiaReportDisruption[];
}

interface NavitiaJourney {
  duration: number;
  nb_transfers?: number;
  departure_date_time?: string;
  arrival_date_time?: string;
  sections?: NavitiaSection[];
  co2_emission?: { value: number; unit: string };
}

interface NavitiaSection {
  id?: string;
  type: string; // public_transport | street_network | crow_fly | transfer | waiting | …
  mode?: string; // walking | bike | car | … (street_network)
  from?: { name?: string; id?: string };
  to?: { name?: string; id?: string };
  departure_date_time?: string;
  arrival_date_time?: string;
  duration?: number;
  geojson?: {
    type: string;
    coordinates: Array<[number, number] | [string, string]>;
  };
  display_informations?: {
    code?: string;
    name?: string;
    label?: string;
    color?: string;
    commercial_mode?: string;
    physical_mode?: string;
    direction?: string;
    headsign?: string;
    network?: string;
    links?: Array<{ type?: string; id?: string }>;
  };
  links?: Array<{ type?: string; id?: string }>;
  stop_date_times?: Array<{
    stop_point?: { name?: string };
    arrival_date_time?: string;
    departure_date_time?: string;
  }>;
  /** Rues empruntées à pied. `direction` : angle en degrés, positif à droite. */
  path?: Array<{ name?: string; length?: number; direction?: number }>;
  co2_emission?: { value: number; unit: string };
}
