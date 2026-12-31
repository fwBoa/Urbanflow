import {
  Controller,
  Get,
  Query,
  Param,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { PrimService } from './prim.service';
import {
  GtfsParserService,
  GtfsStop,
  routeTypeLabel,
  modeKey,
} from './gtfs-parser.service';
import { JourneyService, JourneyQuery, JourneyResult } from './journey.service';
import { OsrmRouteResult, OsrmService } from './osrm.service';
import {
  GtfsRtService,
  RealtimeAlert,
  structureAffectedLines,
} from './gtfs-rt.service';
import { NavitiaService } from './navitia.service';
import { latitude, limitParam, longitude, numberParam } from '../query-params';

/**
 * Contrôleur Transport — Expose les données PRIM (Île-de-France Mobilités)
 * au frontend UrbanFlow via des routes REST propres.
 *
 * Les paramètres illisibles répondent 400 (voir `query-params.ts`) ; une source
 * en panne répond 503, jamais une liste vide.
 */
/** Identifiant de ligne IDFM, ex. « C01742 ». */
const LINE_ID = /^C\d{5}$/;

/** Rayon de recherche le plus grand accepté : celui de la zone couverte. */
const MAX_RADIUS_KM = 10;

/** Quais lus par requête de départs. */
const MAX_STOPS = 40;

@Controller('transport')
export class TransportController {
  private readonly logger = new Logger(TransportController.name);

  constructor(
    private readonly primService: PrimService,
    private readonly gtfsParser: GtfsParserService,
    private readonly journeyService: JourneyService,
    private readonly osrmService: OsrmService,
    private readonly gtfsRtService: GtfsRtService,
    private readonly navitiaService: NavitiaService,
  ) {}

  /**
   * Garde pour les endpoints dépendant des données GTFS : renvoie 503 tant que
   * le chargement en arrière-plan (vers PostgreSQL) n'est pas terminé. Les
   * endpoints PRIM directs (lines-by-mode, velib*, realtime-alerts, geocode…)
   * ne passent PAS par ici.
   */
  private async requireGtfsLoaded(): Promise<void> {
    if (!(await this.gtfsParser.isLoaded())) {
      throw new HttpException(
        { message: 'GTFS en cours de chargement…', loaded: false },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  // ─── Lignes par mode (F1) ────────────────────────────────────────────

  @Get('lines-by-mode')
  async getLinesByMode() {
    return this.primService.getLinesByMode();
  }

  // ─── Vélib' proches (F4) ──────────────────────────────────────────────

  @Get('velib-nearby')
  async getNearbyVelibStations(
    @Query('lat') lat?: string,
    @Query('lon') lon?: string,
    @Query('radius') radius?: string,
    @Query('limit') limit?: string,
  ) {
    if (!lat || !lon) {
      throw new HttpException(
        'Query parameters "lat" and "lon" are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.primService.getNearbyVelibStations(
      latitude('lat', lat),
      longitude('lon', lon),
      radius ? numberParam('radius', radius, 0, MAX_RADIUS_KM) : 2,
      limitParam(limit, 10),
    );
  }

  // ─── Arrêts de transport proches (F4) ────────────────────────────────

  @Get('nearby')
  async getNearbyStops(
    @Query('lat') lat?: string,
    @Query('lon') lon?: string,
    @Query('radius') radius?: string,
    @Query('limit') limit?: string,
  ) {
    await this.requireGtfsLoaded();
    if (!lat || !lon) {
      throw new HttpException(
        'Query parameters "lat" and "lon" are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const radiusKm = radius
      ? numberParam('radius', radius, 0, MAX_RADIUS_KM)
      : 0.5;
    const maxResults = limitParam(limit, 10);

    const nearby = await this.gtfsParser.findStopsNearby(
      latitude('lat', lat),
      longitude('lon', lon),
      radiusKm,
      maxResults,
    );

    const enriched = await Promise.all(
      nearby.map(async (stop) => {
        const routes = await this.gtfsParser.getRoutesForStop(stop.stop_id);
        return {
          id: stop.stop_id,
          name: stop.stop_name,
          lat: stop.stop_lat,
          lon: stop.stop_lon,
          lines: routes.map((r) => ({
            id: r.route_id,
            name: r.route_short_name || r.route_long_name,
            color: r.route_color ? `#${r.route_color}` : '#999999',
            type: Number(r.route_type),
          })),
        };
      }),
    );

    return { stops: enriched };
  }

  // ─── GTFS — Statut / Rechargement ─────────────────────────────────────

  @Get('gtfs-status')
  async getGtfsStatus() {
    const loaded = await this.gtfsParser.isLoaded();
    return {
      loaded,
      lastLoadTime: await this.gtfsParser.getLastLoadTime(),
      stats: loaded ? await this.gtfsParser.getStats() : null,
    };
  }

  // ─── Lazy load d'une shape (trajectoire réelle métro/bus) ────────────

  @Get('shape/:shapeId')
  async getShape(@Param('shapeId') shapeId?: string) {
    await this.requireGtfsLoaded();
    if (!shapeId) {
      throw new HttpException('shapeId requis', HttpStatus.BAD_REQUEST);
    }
    const points = await this.gtfsParser.getShapeById(shapeId);
    return {
      shapeId,
      points: points.map((p) => ({
        lat: p.shape_pt_lat,
        lon: p.shape_pt_lon,
        seq: p.shape_pt_sequence,
      })),
    };
  }

  // ─── Prochains départs ──────────────────────────────────────────────

  /**
   * `stopId` accepte plusieurs quais séparés par des virgules : une grande
   * gare en compte plus de vingt, lus en une seule requête.
   */
  @Get('stop-times')
  async getStopTimes(
    @Query('stopId') stopId?: string,
    @Query('limit') limit?: string,
    @Query('last') last?: string,
  ) {
    await this.requireGtfsLoaded();
    if (!stopId) {
      throw new HttpException(
        'Query parameter "stopId" is required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const now = new Date();
    const perStop = limitParam(limit, 5);
    const ids = [...new Set(stopId.split(','))].filter(Boolean);
    const each = async <T>(read: (id: string) => Promise<T[]>): Promise<T[]> =>
      (await Promise.all(ids.slice(0, MAX_STOPS).map(read))).flat();

    const departures = (
      await each((id) => this.gtfsParser.getStopDepartures(id, now, perStop))
    ).sort((a, b) => a.waitMinutes - b.waitMinutes);
    if (last !== 'true') return { departures };
    return {
      departures,
      lastDepartures: await each((id) =>
        this.gtfsParser.getLastDepartures(id, now),
      ),
    };
  }

  // ─── Recherche d'arrêts GTFS par nom ──────────────────────────────────

  @Get('gtfs-stops/search')
  async searchGtfsStops(
    @Query('q') query?: string,
    @Query('limit') limit?: string,
  ) {
    await this.requireGtfsLoaded();
    if (!query) {
      throw new HttpException(
        'Query parameter "q" is required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const stops = await this.gtfsParser.searchStopsByName(
      query,
      limitParam(limit, 10),
    );
    const results = await Promise.all(
      stops.map(async (s) => {
        const [modes, lines] = await Promise.all([
          this.gtfsParser.getStopModes(s.stop_id),
          this.gtfsParser.getStopLines(s.stop_id),
        ]);
        return {
          id: s.stop_id,
          name: s.stop_name,
          lat: s.stop_lat,
          lon: s.stop_lon,
          type: s.location_type === 1 ? 'station' : 'stop',
          platform: s.platform_code,
          // Modes desservant l'arrêt (train/métro/bus/tram…) + lignes associées.
          modes: modes.map(routeTypeLabel),
          lines: lines.map((l) => ({
            mode: routeTypeLabel(l.mode),
            name: l.name,
          })),
        };
      }),
    );
    return { total_count: results.length, results };
  }

  // ─── Compat : ancien endpoint /stops?where=search(arrname,…) ────────
  // Conservé pour rétro-compat avec l'ancien frontend / api client.
  // Extrait la valeur entre guillemets du paramètre `where` PRIM-like.
  @Get('stops')
  async getStops(
    @Query('where') where?: string,
    @Query('limit') limit?: string,
  ) {
    await this.requireGtfsLoaded();
    const match = where?.match(/search\(arrname,"([^"]+)"\)/i);
    const q = match?.[1]?.trim() ?? '';
    if (q.length < 2) {
      return { total_count: 0, results: [] };
    }
    const stops = await this.gtfsParser.searchStopsByName(
      q,
      limitParam(limit, 10),
    );
    // Mapper vers le format PrimStop (id PRIM) attendu par l'ancien frontend.
    const results = await Promise.all(
      stops.map(async (s) => {
        const [modes, lines] = await Promise.all([
          this.gtfsParser.getStopModes(s.stop_id),
          this.gtfsParser.getStopLines(s.stop_id),
        ]);
        return {
          arrid: s.stop_id,
          arrname: s.stop_name,
          arrtype: modeKey(modes[0]),
          arrmodes: modes.map(routeTypeLabel),
          arrlines: lines.map((l) => ({
            mode: routeTypeLabel(l.mode),
            name: l.name,
          })),
          // Commune inconnue : le GTFS ne la donne pas, et la zone déborde Paris.
          arrtown: '',
          arrpostalregion: '',
          arrgeopoint: { lon: s.stop_lon, lat: s.stop_lat },
          arraccessibility: s.wheelchair_boarding === 1 ? 'oui' : 'non',
        };
      }),
    );
    return { total_count: results.length, results };
  }

  // ─── Geocoding — Recherche d'adresses + arrêts GTFS (F2, F3) ─────────

  @Get('geocode')
  async geocode(@Query('q') query?: string, @Query('limit') limit?: string) {
    if (!query) {
      throw new HttpException(
        'Query parameter "q" is required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const maxResults = limitParam(limit, 5);
    const geoResults = await this.primService.geocode(query, maxResults);

    // Enrichir avec les arrêts GTFS locaux (gares, stations de métro…)
    const gtfsStops = await this.gtfsParser.searchStopsByName(
      query,
      maxResults,
    );
    const gtfsResults = await Promise.all(
      gtfsStops.map(async (s) => {
        const [modes, lines] = await Promise.all([
          this.gtfsParser.getStopModes(s.stop_id),
          this.gtfsParser.getStopLines(s.stop_id),
        ]);
        return {
          label: s.stop_name,
          score: 0.95,
          type: 'gtfs_stop',
          // Commune inconnue : le GTFS ne la donne pas, et la zone déborde Paris.
          city: '',
          postcode: '',
          context: '',
          geometry: {
            type: 'Point',
            coordinates: [s.stop_lon, s.stop_lat],
          },
          gtfsStopId: s.stop_id,
          // Modes desservant l'arrêt (train/métro/bus/tram…) — précise la nature
          // de l'arrêt dans la recherche d'adresse.
          modes: modes.map(routeTypeLabel),
          lines: lines.map((l) => ({
            mode: routeTypeLabel(l.mode),
            name: l.name,
          })),
        };
      }),
    );

    // Fusionner : arrêts GTFS en premier (plus pertinents pour les transports)
    const allResults = [...gtfsResults, ...geoResults.results];
    return {
      total_count: allResults.length,
      results: allResults.slice(0, maxResults),
    };
  }

  // ─── Reverse Geocoding — Coordonnées → adresse (F6) ──────────────────

  @Get('reverse-geocode')
  async reverseGeocode(@Query('lat') lat?: string, @Query('lon') lon?: string) {
    if (!lat || !lon) {
      throw new HttpException(
        'Query parameters "lat" and "lon" are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.primService.reverseGeocode(
      latitude('lat', lat),
      longitude('lon', lon),
    );
  }

  // ─── GTFS-RT temps réel (F3) ────────────────────────────────────────

  /**
   * État du trafic du réseau ferré, ou d'une ligne précise (`line`).
   * En panne, on répond 503 : une liste vide voudrait dire « tout va bien ».
   */
  @Get('realtime-alerts')
  async getRealtimeAlerts(@Query('line') line?: string) {
    try {
      if (line) {
        if (!LINE_ID.test(line)) {
          throw new HttpException('Ligne inconnue', HttpStatus.BAD_REQUEST);
        }
        return await this.navitiaService.getLineAlerts(line);
      }
      const alerts = await this.navitiaService.getAlerts();
      this.gtfsRtService.emitNewAlerts(alerts);
      return alerts;
    } catch (error) {
      if (error instanceof HttpException) throw error;
    }
    // Repli GTFS-RT : les lignes sont dérivées localement.
    const rtAlerts = await Promise.resolve(this.gtfsRtService.getAlerts());
    if (rtAlerts.length === 0) {
      throw new HttpException(
        'État du trafic momentanément indisponible',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return rtAlerts.map((a) => ({
      ...a,
      affectedLines: structureAffectedLines(a),
    }));
  }

  /** Ascenseurs en panne sur le réseau ferré. */
  @Get('elevators')
  async getElevators() {
    try {
      return await this.navitiaService.getElevatorAlerts();
    } catch {
      throw new HttpException(
        'État des ascenseurs momentanément indisponible',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  // ─── Calcul d'itinéraire (F2) ────────────────────────────────────────

  @Get('journey')
  async findJourney(
    @Query('originLat') originLat?: string,
    @Query('originLon') originLon?: string,
    @Query('destLat') destLat?: string,
    @Query('destLon') destLon?: string,
    @Query('departureTime') departureTime?: string,
    @Query('modes') modes?: string,
    @Query('maxTransfers') maxTransfers?: string,
    @Query('wheelchair') wheelchair?: string,
    @Query('avoid') avoid?: string,
  ) {
    if (!originLat || !originLon || !destLat || !destLon) {
      throw new HttpException(
        'originLat, originLon, destLat, destLon are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (departureTime && Number.isNaN(Date.parse(departureTime))) {
      throw new HttpException(
        '"departureTime" doit être une date ISO 8601',
        HttpStatus.BAD_REQUEST,
      );
    }

    const query: JourneyQuery = {
      origin: {
        lat: latitude('originLat', originLat),
        lon: longitude('originLon', originLon),
      },
      destination: {
        lat: latitude('destLat', destLat),
        lon: longitude('destLon', destLon),
      },
      departureTime: departureTime || undefined,
      modes: modes ? (modes.split(',') as any[]) : undefined,
      maxTransfers: maxTransfers
        ? numberParam('maxTransfers', maxTransfers, 0, 10)
        : undefined,
      wheelchairAccessible: wheelchair === 'true',
    };

    // ─── Garde périmètre : 10 km autour de Paris (scope produit) ───────
    // Au-delà, on ne propose que la marche / Vélib (fallback) — hors scope
    // transports IDF dense. Remplace l'ancien garde 30 km de journey.service.
    const PARIS = { lat: 48.8566, lon: 2.3522 };
    const originDistKm =
      this.haversineDistance(
        query.origin.lat,
        query.origin.lon,
        PARIS.lat,
        PARIS.lon,
      ) / 1000;
    const destDistKm =
      this.haversineDistance(
        query.destination.lat,
        query.destination.lon,
        PARIS.lat,
        PARIS.lon,
      ) / 1000;
    if (originDistKm > 10 || destDistKm > 10) {
      return this.computeFallbackJourney(query);
    }

    // ─── Navitia PRIMAIRE (routing temps réel + géométrie embarquée) ────
    let journeys: JourneyResult[] = [];
    let usedNavitia = false;
    if (this.navitiaService.isAvailable()) {
      try {
        journeys = await this.navitiaService.findJourneys(
          query.origin,
          query.destination,
          query.departureTime,
          query.modes,
          query.maxTransfers,
          query.wheelchairAccessible,
          (avoid ?? '').split(',').filter((id) => LINE_ID.test(id)),
        );
        usedNavitia = journeys.length > 0;
      } catch (error) {
        // Unauthorized / quota / réseau → repli GTFS silencieux.
        this.logger.warn(
          `Navitia journeys failed, fallback to GTFS RAPTOR: ${error instanceof Error ? error.message : error}`,
        );
      }
    }

    // ─── GTFS RAPTOR — filet hors-ligne (Postgres déjà chargé) ──────────
    if (journeys.length === 0 && (await this.gtfsParser.isLoaded())) {
      try {
        journeys = await this.journeyService.findJourney(query);
      } catch (error) {
        this.logger.warn(
          `GTFS RAPTOR failed: ${error instanceof Error ? error.message : error}`,
        );
      }
    }

    // ─── Smart fallback (arrêts réels proches + marche + Vélib) ─────────
    if (journeys.length === 0) {
      return this.computeFallbackJourney(query);
    }

    // Navitia joint à chaque trajet ses propres perturbations. Pour un
    // itinéraire GTFS, on rapproche les alertes du réseau par ligne.
    if (usedNavitia) return journeys;
    let alerts: RealtimeAlert[] = [];
    try {
      alerts = (await this.navitiaService.getAlerts()).filter(
        (alert) => alert.active !== false && alert.severity !== 'info',
      );
    } catch {
      // Trajet affiché sans perturbations plutôt que pas de trajet du tout.
    }

    return journeys.map((j) => ({
      ...j,
      alerts: this.matchAlertsForJourney(j, alerts),
    }));
  }

  // ─── Routing réel OSRM — Géométrie suivant les rues ──────────────────

  /**
   * Match realtime alerts against a journey's transit lines.
   * Le matching se base sur le code de ligne exact et le mode de transport
   * détecté dans le nom, afin d'éviter les faux positifs
   * (ex. RER A vs Tram T3a, Métro 1 vs Bus 1).
   */
  private matchAlertsForJourney(
    journey: JourneyResult,
    alerts: RealtimeAlert[],
  ): RealtimeAlert[] {
    const transitSegments = journey.segments.filter(
      (s) => s.type === 'transit',
    );
    if (transitSegments.length === 0 || alerts.length === 0) return [];

    return alerts.filter((alert) =>
      transitSegments.some((segment) =>
        this.alertMatchesLine(
          alert,
          segment.lineName || segment.mode || '',
          segment.mode,
          segment.lineId,
        ),
      ),
    );
  }

  private normalizeLineName(s: string): string {
    return s.toUpperCase().replace(/\s+/g, ' ').trim().replace(/[-_]/g, ' ');
  }

  /**
   * Normalise un mode de transport vers la clé canonique (metro/rer/tram/
   * bus/transilien). Les libellés Navitia sont capitalisés et francisés
   * (« Métro », « RER », « Tramway », « Bus ») — sans cette normalisation,
   * le matching mode échoue ('RER' !== 'rer') et toutes les alertes sont
   * filtrées à tort (bug constaté en prod, trajet RER A).
   */
  private normalizeMode(mode: string | undefined): string | undefined {
    if (!mode) return undefined;
    const m = mode.toLowerCase().trim();
    if (m.includes('métro') || m.includes('metro')) return 'metro';
    if (m.includes('rer')) return 'rer';
    if (m.includes('tram')) return 'tram';
    if (m.includes('bus')) return 'bus';
    if (m.includes('transilien') || m.includes('train')) return 'transilien';
    return undefined;
  }

  private detectLineMode(name: string): string | undefined {
    const n = this.normalizeLineName(name);
    if (n.includes('METRO') || n.includes('MÉTRO')) return 'metro';
    if (n.includes('RER')) return 'rer';
    if (n.includes('TRAM')) return 'tram';
    if (n.includes('BUS')) return 'bus';
    if (n.includes('TRANSILIEN') || n.includes('TRAIN')) return 'transilien';
    return undefined;
  }

  private extractLineCode(name: string): string {
    const tokens = this.normalizeLineName(name).split(' ').filter(Boolean);
    return tokens[tokens.length - 1] ?? '';
  }

  private alertMatchesLine(
    alert: RealtimeAlert,
    lineName: string,
    lineMode?: string,
    lineId?: string,
  ): boolean {
    if (!lineName) return false;

    // Matching direct par identifiant technique : la ligne favorite/réseau
    // (ex. « C01742 ») contre l'ID Navitia structuré de l'alerte
    // (ex. « line:IDFM:C01742 »). On compare après retrait du préfixe
    // « line:IDFM: » pour unifier les deux référentiels.
    if (lineId && alert.affectedLines?.length) {
      const bare = lineId.replace(/^line:IDFM:/i, '').toUpperCase();
      const matchedById = alert.affectedLines.some((al) => {
        const alBare = (al.lineId ?? '')
          .replace(/^line:IDFM:/i, '')
          .toUpperCase();
        return alBare && alBare === bare;
      });
      if (matchedById) return true;
    }

    const normalizedLine = this.normalizeLineName(lineName);
    const lineCode = this.extractLineCode(normalizedLine);
    // C6-fix : normaliser le mode du segment (« RER » → « rer ») — les
    // libellés Navitia sont capitalisés, sinon le matching mode échoue.
    const lineModeHint =
      this.normalizeMode(lineMode) ?? this.detectLineMode(normalizedLine);

    return alert.affectedRoutes.some((route) => {
      const normalizedRoute = this.normalizeLineName(route);
      if (!normalizedRoute) return false;

      // Correspondance exacte sur le nom complet normalisé.
      if (normalizedRoute === normalizedLine) return true;

      const routeCode = this.extractLineCode(normalizedRoute);
      const routeMode = this.detectLineMode(normalizedRoute);

      // Correspondance par code de ligne exact.
      if (lineCode && routeCode && lineCode === routeCode) {
        // Si les deux côtés expriment un mode, ils doivent coïncider —
        // dans ce cas même un code court (« A », « 1 ») est fiable :
        // RER A ≠ Tram T3a est garanti par le mode, et le garde ≥ 2
        // caractères privait injustement RER A et Métro 1-9 de leurs
        // alertes (bug constaté en prod).
        if (lineModeHint && routeMode) {
          return lineModeHint === routeMode;
        }
        // Sans mode explicite, on exige un code d'au moins 2 caractères
        // pour éviter les collisions sur des codes trop courts.
        return lineCode.length >= 2;
      }

      // Fallback sous-chaîne : uniquement pour des termes d'au moins 3 caractères.
      if (normalizedLine.length >= 3 && normalizedRoute.length >= 3) {
        return (
          normalizedLine.includes(normalizedRoute) ||
          normalizedRoute.includes(normalizedLine)
        );
      }

      return false;
    });
  }

  @Get('route')
  async getRoute(
    @Query('originLat') originLat?: string,
    @Query('originLon') originLon?: string,
    @Query('destLat') destLat?: string,
    @Query('destLon') destLon?: string,
    @Query('profile') profile?: string,
  ): Promise<OsrmRouteResult> {
    if (!originLat || !originLon || !destLat || !destLon) {
      throw new HttpException(
        'originLat, originLon, destLat, destLon are required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const validProfile: 'foot' | 'bike' | 'car' =
      profile === 'bike' || profile === 'car' ? profile : 'foot';
    const result = await this.osrmService.getRoute(
      latitude('originLat', originLat),
      longitude('originLon', originLon),
      latitude('destLat', destLat),
      longitude('destLon', destLon),
      validProfile,
    );
    if (!result) {
      throw new HttpException(
        "Impossible de calculer l'itinéraire",
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return result;
  }

  /**
   * Fallback intelligent — utilise les VRAIS arrêts GTFS à proximité
   * (depuis PostgreSQL) au lieu de labels génériques.
   * Calcul RAPTOR a échoué (pas de trajet trouvé) → on construit un trajet
   * plausible basé sur la distance + les arrêts réels les plus proches.
   */
  private async computeFallbackJourney(query: JourneyQuery) {
    const R = 6371;
    const dLat = ((query.destination.lat - query.origin.lat) * Math.PI) / 180;
    const dLon = ((query.destination.lon - query.origin.lon) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((query.origin.lat * Math.PI) / 180) *
        Math.cos((query.destination.lat * Math.PI) / 180) *
        Math.sin(dLon / 2) ** 2;
    const distanceKm = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    const now = new Date();
    const departureTime = query.departureTime || now.toISOString();

    // ─── Récupérer les VRAIS arrêts à proximité (jusqu'à 500m) ─────────
    const [rawOriginStops, rawDestStops] = await Promise.all([
      this.gtfsParser.findStopsNearby(
        query.origin.lat,
        query.origin.lon,
        0.5,
        3,
      ),
      this.gtfsParser.findStopsNearby(
        query.destination.lat,
        query.destination.lon,
        0.5,
        3,
      ),
    ]);

    const nearbyOriginStops = query.wheelchairAccessible
      ? rawOriginStops.filter((s) => s.wheelchair_boarding !== 2)
      : rawOriginStops;
    const nearbyDestStops = query.wheelchairAccessible
      ? rawDestStops.filter((s) => s.wheelchair_boarding !== 2)
      : rawDestStops;

    // Choisir les arrêts les plus pertinents (par type : métro/RER d'abord)
    const pickBestStop = async (stops: GtfsStop[]) => {
      if (stops.length === 0) return null;
      // Prioriser métro/RER/tram
      for (const s of stops) {
        const routes = await this.gtfsParser.getRoutesForStop(s.stop_id);
        if (routes.some((r) => r.route_type <= 2)) return s;
      }
      return stops[0];
    };

    const originStop = await pickBestStop(nearbyOriginStops);
    const destStop = await pickBestStop(nearbyDestStops);

    const originName = originStop?.stop_name ?? 'Position actuelle';
    const destName = destStop?.stop_name ?? 'Destination';

    // Récupérer les lignes qui desservent les arrêts réels
    const originLines = originStop
      ? await this.gtfsParser.getRoutesForStop(originStop.stop_id)
      : [];
    const destLines = destStop
      ? await this.gtfsParser.getRoutesForStop(destStop.stop_id)
      : [];

    // Lignes communes entre origine et destination (intersection)
    const originLineIds = new Set(originLines.map((l) => l.route_id));
    const commonLines = destLines.filter((l) => originLineIds.has(l.route_id));

    // Sans ligne commune, aucune ligne proposée : prendre celle qui passe au
    // départ envoyait les gens sur un bus qui ne va pas à destination.
    const directLine = commonLines[0] ?? null;

    const lineName = directLine
      ? directLine.route_short_name || directLine.route_long_name
      : null;
    const lineColor = directLine?.route_color
      ? `#${directLine.route_color}`
      : '#1A5A73';
    const lineMode = directLine
      ? directLine.route_type === 0
        ? 'tram'
        : directLine.route_type === 1
          ? 'metro'
          : directLine.route_type === 2
            ? 'rer'
            : 'bus'
      : 'transit';

    // Calcul durées réalistes
    const walkToStopMin = originStop
      ? Math.round(
          this.haversineDistance(
            query.origin.lat,
            query.origin.lon,
            originStop.stop_lat,
            originStop.stop_lon,
          ) / 80,
        ) // 80 m/min ≈ 4.8 km/h
      : 5;
    const walkFromStopMin = destStop
      ? Math.round(
          this.haversineDistance(
            query.destination.lat,
            query.destination.lon,
            destStop.stop_lat,
            destStop.stop_lon,
          ) / 80,
        )
      : 5;
    const transitMinutes = Math.max(2, Math.round((distanceKm / 22) * 60));
    const waitTime = 3; // estimation conservatrice
    const bikeMinutes = Math.round((distanceKm / 15) * 60);
    const walkMinutes = Math.round((distanceKm / 4.5) * 60);

    const journeys: JourneyResult[] = [];

    // ─── 1. Trajet transit (si on a trouvé une ligne) ─────────────────
    if (lineName) {
      journeys.push({
        durationMinutes:
          walkToStopMin + transitMinutes + walkFromStopMin + waitTime,
        transfers: 0,
        distanceKm: Math.round(distanceKm * 10) / 10,
        co2Ggrams: Math.round(
          distanceKm *
            (lineMode === 'metro' || lineMode === 'rer' || lineMode === 'tram'
              ? 3.8
              : 95),
        ),
        segments: [
          {
            type: 'walking',
            mode: 'marche',
            fromStop: 'Votre position',
            toStop: originName,
            durationMinutes: walkToStopMin,
            distanceKm: Math.round(walkToStopMin * 80) / 1000,
            co2Ggrams: 0,
            instruction: `Marcher jusqu'à ${originName} (${walkToStopMin * 80}m)`,
          },
          {
            type: 'transit',
            mode: lineMode,
            lineName: lineName,
            lineColor: lineColor,
            fromStop: originName,
            toStop: destName,
            durationMinutes: transitMinutes,
            distanceKm: Math.round(distanceKm * 10) / 10,
            numStops: Math.max(2, Math.round(distanceKm / 1.5)),
            co2Ggrams: Math.round(
              distanceKm *
                (lineMode === 'metro' ||
                lineMode === 'rer' ||
                lineMode === 'tram'
                  ? 3.8
                  : 95),
            ),
            instruction: `Prendre le ${lineMode === 'rer' ? 'RER' : lineMode.charAt(0).toUpperCase() + lineMode.slice(1)} ${lineName} de ${originName} à ${destName}`,
            direction: destName,
            headsign: destName,
            waitTimeMinutes: waitTime,
          },
          {
            type: 'walking',
            mode: 'marche',
            fromStop: destName,
            toStop: 'Destination',
            durationMinutes: walkFromStopMin,
            distanceKm: Math.round(walkFromStopMin * 80) / 1000,
            co2Ggrams: 0,
            instruction: `Marcher jusqu'à destination (${walkFromStopMin * 80}m)`,
          },
        ],
        departureTime,
        arrivalTime: new Date(
          new Date(departureTime).getTime() +
            (walkToStopMin + transitMinutes + walkFromStopMin + waitTime) *
              60000,
        ).toISOString(),
      });
    }

    // ─── 2. Vélib' (sauf trajet en fauteuil) ──────────────────────────
    const bike: JourneyResult = {
      durationMinutes: bikeMinutes,
      transfers: 0,
      distanceKm: Math.round(distanceKm * 10) / 10,
      co2Ggrams: 0,
      segments: [
        {
          type: 'velib',
          mode: "Vélib'",
          lineName: "Vélib'",
          lineColor: '#7CB342',
          fromStop: 'Station Vélib départ',
          toStop: 'Station Vélib arrivée',
          durationMinutes: bikeMinutes,
          distanceKm: Math.round(distanceKm * 10) / 10,
          co2Ggrams: 0,
          instruction: `Vélib' → ${bikeMinutes} min · ${Math.round(distanceKm * 10) / 10} km`,
        },
      ],
      departureTime,
      arrivalTime: new Date(
        new Date(departureTime).getTime() + bikeMinutes * 60000,
      ).toISOString(),
    };
    if (!query.wheelchairAccessible) journeys.push(bike);

    // ─── 3. Marche (toujours) ─────────────────────────────────────────
    journeys.push({
      durationMinutes: walkMinutes,
      transfers: 0,
      distanceKm: Math.round(distanceKm * 10) / 10,
      co2Ggrams: 0,
      segments: [
        {
          type: 'walking',
          mode: 'marche',
          fromStop: 'Votre position',
          toStop: 'Destination',
          durationMinutes: walkMinutes,
          distanceKm: Math.round(distanceKm * 10) / 10,
          co2Ggrams: 0,
          instruction: `Marche → ${walkMinutes} min · ${Math.round(distanceKm * 10) / 10} km`,
        },
      ],
      departureTime,
      arrivalTime: new Date(
        new Date(departureTime).getTime() + walkMinutes * 60000,
      ).toISOString(),
    });

    // L'application prévient alors que les durées sont estimées.
    return journeys.map((journey) => ({ ...journey, isFallback: true }));
  }

  /** Haversine local (mètres) — pour calcul distances fallback */
  private haversineDistance(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const R = 6371000;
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
