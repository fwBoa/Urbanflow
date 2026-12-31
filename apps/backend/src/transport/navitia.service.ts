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
import { detectLineMode, type LineMode } from './gtfs-rt.service';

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
 * Quotas : tokens post-mars-2024 → 5 req/s, 1000 req/jour. Un cache TTL 60s
 * borne la consommation (clé = path+params triés).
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

  /** Cache LRU/TTL — préserve le quota (1000 req/jour tokens récents). */
  private readonly cache = new Map<string, { data: unknown; expiry: number }>();
  private readonly CACHE_TTL_MS = 60_000; // 1 min
  private readonly CACHE_MAX = 200;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {
    this.baseUrl = this.configService
      .get<string>('PRIM_API_URL', 'https://prim.iledefrance-mobilites.fr')
      .replace(/\/$/, '');
    this.apiKey = this.configService.get<string>('PRIM_API_KEY', '');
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

  private setCached(key: string, data: unknown): void {
    if (this.cache.size >= this.CACHE_MAX) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { data, expiry: Date.now() + this.CACHE_TTL_MS });
  }

  // ─── Appel HTTP de base ──────────────────────────────────────────────

  /**
   * Appel authentifié vers Navitia. Lève en cas de non-200 (le caller repli
   * sur GTFS). Cache TTL 60s pour préserver le quota.
   */
  private async callNavitia<T>(
    path: string,
    params: Record<string, string | string[]> = {},
  ): Promise<T> {
    if (!this.isAvailable()) {
      throw new Error('PRIM_API_KEY not configured');
    }
    const key = this.cacheKey(path, params);
    const cached = this.getCached<T>(key);
    if (cached) return cached;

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
    );
    this.setCached(key, response.data);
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
  ): Promise<JourneyResult[]> {
    const params: Record<string, string | string[]> = {
      from: `${origin.lon};${origin.lat}`,
      to: `${destination.lon};${destination.lat}`,
      count: '5',
    };
    if (departureTime) {
      // ISO → Navitia "YYYYMMDDTHHMMSS"
      params.datetime = this.toNavitiaDatetime(new Date(departureTime));
      params.datetime_represents = 'departure';
    }
    if (maxTransfers !== undefined) {
      params.max_transfers = String(maxTransfers);
    }
    if (wheelchairAccessible) {
      params.wheelchair = 'true';
    }
    // Filtre modes : on interdit les physical_modes non sélectionnés.
    const forbidden = this.forbiddenUrisForModes(modes);
    if (forbidden.length > 0) params.forbidden_uris = forbidden;

    const data = await this.callNavitia<NavitiaJourneysResponse>(
      '/journeys',
      params,
    );
    if (!data?.journeys?.length) return [];
    return data.journeys.slice(0, 5).map((j) => this.mapJourney(j));
  }

  /**
   * Mappe un journey Navitia → JourneyResult. Conserve la géométrie (geojson)
   * par section pour que la carte trace la vraie trajectoire sans /shape.
   */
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

  // ─── Alertes temps réel (disruptions) ─────────────────────────────────

  /**
   * Perturbations temps réel via Navitia `disruptions`. Remplace l'ancien
   * gtfs-rt.service (qui échouait en 401 avec l'ancienne clé non abonnée).
   * Repli : cache stale si l'appel échoue.
   */
  async getAlerts(): Promise<RealtimeAlert[]> {
    try {
      const data = await this.callNavitia<NavitiaDisruptionsResponse>(
        '/disruptions',
        { count: '50' },
      );
      const alerts = (data.disruptions ?? []).slice(0, 50).map((d, i) => {
        // Les messages Navitia sont du HTML (ex. "<p>La ligne 72…</p>") :
        // on strip les balises + décode les entités + collapse les espaces.
        const header = this.stripHtml(d.messages?.[0]?.text) || 'Perturbation';
        // Les messages Navitia se répètent massivement (le même incident est
        // publié sur plusieurs canaux avec le même texte). On déduplique les
        // PHRASES uniques au lieu de tout concaténer : chaque message est
        // découpé en phrases, les phrases déjà vues sont ignorées.
        const seenSentences = new Set<string>();
        const uniqueSentences: string[] = [];
        for (const msg of d.messages ?? []) {
          const cleaned = this.stripHtml(msg.text);
          if (!cleaned) continue;
          // Découpe en phrases (Navitia sépare par « — » ou par point).
          for (const sentence of cleaned.split(/\s+—\s+|\.\s+/)) {
            const norm = sentence
              .toLowerCase()
              .replace(/[^\wà-ÿ]+/g, ' ')
              .trim();
            if (!norm || seenSentences.has(norm)) continue;
            seenSentences.add(norm);
            uniqueSentences.push(sentence.trim());
          }
        }
        // Le header est un TITRE COURT (recommandation USWDS : ≤ 1 ligne) —
        // Navitia met souvent tout le détail dans le 1er message : on
        // tronque à la première phrase utile (max ~90 chars, coupé au mot).
        const cleanHeader = this.cleanAlertText(header);
        const shortHeader =
          cleanHeader.length > 90
            ? cleanHeader.slice(0, 90).replace(/\s\S*$/, '') + '…'
            : cleanHeader;
        // La description = les phrases uniques qui ne répètent pas le
        // header court, tronquée à ~200 chars (coupé au mot) — le détail
        // exhaustif des détours reste disponible mais compact.
        const descriptionSentences = uniqueSentences
          .map((s) => this.cleanAlertText(s))
          .filter(
            (s) =>
              s.toLowerCase() !== cleanHeader.toLowerCase() &&
              s.toLowerCase() !== shortHeader.toLowerCase().replace('…', ''),
          );
        const description =
          descriptionSentences.length > 0
            ? this.truncateSentences(descriptionSentences, 200)
            : undefined;
        // Texte intégral nettoyé : toutes les phrases uniques, SANS troncature
        // — affiché uniquement à l'état déplié (« Voir plus ») côté frontend.
        const fullText =
          descriptionSentences.length > 0
            ? this.cleanAlertText(descriptionSentences.join('. '))
            : undefined;
        return {
          id: d.id || `alert-${i}`,
          headerText: shortHeader,
          descriptionText: description,
          fullText,
          severity: this.mapSeverity(d.severity?.name || d.status),
          affectedRoutes: this.extractAffectedRoutes(d),
          // C6 : vraies lignes structurées (code + mode + couleur IDFM),
          // arrêts exclus — pour les pastilles côté /alerts.
          affectedLines: this.extractAffectedLines(d),
          lineId: this.extractLineId(d),
          activePeriod: this.extractActivePeriod(d),
          cause: d.cause || undefined,
          effect: d.effect || undefined,
        };
      });

      // ─── Filtre temporel : ne garder que les alertes pertinentes ───
      // Navitia continue d'envoyer des disruptions dont la période est
      // close (mesuré 32/50 en prod) — afficher des alertes périmées
      // détruit la confiance dans le temps réel.
      const now = new Date();
      const filtered = alerts.filter((a) => {
        const period = a.activePeriod?.[0];
        if (!period) return true; // pas de période → on garde (prudence)
        const end = this.parseNavitiaTime(period.end);
        if (end && end < now) return false; // périmée → rejetée
        return true;
      });

      // Déduplication par contenu : Navitia renvoie parfois le même
      // incident sous plusieurs ids (une par ligne impactée).
      const seen = new Set<string>();
      const deduped = filtered.filter((a) => {
        const key = `${a.headerText}|${a.affectedRoutes.join(',')}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      this.logger.debug(
        `Disruptions: ${(data.disruptions ?? []).length} reçues → ${filtered.length} actives → ${deduped.length} dédupliquées`,
      );
      return deduped;
    } catch (e) {
      this.logger.warn(
        `Navitia disruptions unavailable: ${e instanceof Error ? e.message : e}`,
      );
      return [];
    }
  }

  /**
   * Nettoie le texte des alertes Navitia (après stripHtml) :
   * - artefacts de gare « A<>Passerelle » → « A ↔ Passerelle » ;
   * - préfixes marketing (« 🚍#InfoTrafic - », « #InfoTrafic ») ;
   * - hashtags et emojis transport Navitia ;
   * - espaces multiples.
   */
  /**
   * Joint les phrases en respectant une limite de longueur : on ajoute les
   * phrases entières tant que possible, puis on coupe au dernier mot avec
   * « … ». Jamais de mot coupé en plein milieu.
   */
  private truncateSentences(sentences: string[], maxLen: number): string {
    const joined = this.cleanAlertText(sentences.join('. '));
    if (joined.length <= maxLen) return joined;
    const cut = joined.slice(0, maxLen);
    const lastSpace = cut.lastIndexOf(' ');
    return (
      (lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).trim() + '…'
    );
  }

  private cleanAlertText(text: string): string {
    return (
      text
        .replace(/<>/g, ' ↔ ')
        .replace(/(?:🚍|🚌|🚇|🚆|🚈)?\s*#InfoTrafic\s*[-–:]?\s*/gi, '')
        .replace(/#[A-Za-zÀ-ÿ]+/g, '')
        // Emojis transport + variation selectors (séparés pour éviter une
        // classe de caractères combinée — règle no-misleading-character-class).
        .replace(/[\u{1F500}-\u{1FAFF}]/gu, '')
        .replace(/[\u{2600}-\u{27BF}]/gu, '')
        .replace(/\u{FE0F}/gu, '')
        .replace(/\s+/g, ' ')
        .replace(/^[\s\-:–]+/u, '')
        .trim()
    );
  }

  /**
   * Parse un horaire Navitia (« 20260907T165000 ») en Date (heure locale
   * du serveur — les horaires Navitia n'embarquent pas de fuseau).
   */
  private parseNavitiaTime(s: string | undefined): Date | null {
    if (!s) return null;
    const m = s.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/);
    if (!m) return null;
    return new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6]),
    );
  }

  private mapSeverity(
    severity: string | undefined,
  ): 'info' | 'warning' | 'severe' | 'unknown' {
    if (!severity) return 'unknown';
    const s = severity.toLowerCase();
    if (
      s.includes('bloqu') ||
      s.includes('critical') ||
      s.includes('severe') ||
      s.includes('grave')
    )
      return 'severe';
    if (
      s.includes('perturb') ||
      s.includes('warning') ||
      s.includes('important')
    )
      return 'warning';
    if (s.includes('info') || s.includes('normal')) return 'info';
    return 'unknown';
  }

  private extractAffectedRoutes(d: NavitiaDisruption): string[] {
    const routes: string[] = [];
    for (const l of d.impacted_objects ?? []) {
      const pt = l.pt_object;
      if (pt?.name) routes.push(pt.name);
      if (pt?.code) routes.push(pt.code);
    }
    return [...new Set(routes)];
  }

  /**
   * C6 : extrait les VRAIES lignes impactées (pas les arrêts) avec leurs
   * métadonnées d'affichage. Navitia embarque `pt_object.line` uniquement
   * quand l'objet est une ligne — code, commercial_mode ("Bus", "Métro",
   * "RER"…), et couleur IDFM officielle (hex sans #).
   */
  private extractAffectedLines(d: NavitiaDisruption): Array<{
    name: string;
    mode: LineMode;
    code: string;
    color?: string;
    lineId?: string;
  }> {
    const seen = new Set<string>();
    const result: Array<{
      name: string;
      mode: LineMode;
      code: string;
      color?: string;
      lineId?: string;
    }> = [];
    for (const l of d.impacted_objects ?? []) {
      const pt = l.pt_object;
      const line = pt?.line;
      // Pas de line embarquée → c'est un arrêt/stoppoint, pas une ligne.
      if (!line) continue;
      const code = line.code ?? pt?.code ?? '';
      const commercialMode = line.commercial_mode?.name ?? '';
      // Nom d'affichage : "Bus 124", "Métro 8", "RER A"…
      const name =
        commercialMode && code
          ? `${commercialMode} ${code}`
          : (line.name ?? code ?? '');
      const key = name.toUpperCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const mode: LineMode = detectLineMode(`${commercialMode} ${code}`);
      result.push({
        name,
        mode,
        code,
        color: line.color,
        lineId: line.id,
      });
    }
    return result;
  }

  /**
   * Extrait un identifiant technique stable de la ligne impactée depuis
   * `pt_object.code` (identifiant opérateur/maintenu par le transporteur).
   * Cela permet de matcher une alerte avec les lignes favorites enregistrées
   * sous `lineId`, indépendamment des libellés francisés susceptibles de changer.
   */
  private extractLineId(d: NavitiaDisruption): string | undefined {
    for (const l of d.impacted_objects ?? []) {
      const pt = l.pt_object;
      const code = pt?.code ?? pt?.line?.code;
      if (code) return code;
    }
    return undefined;
  }

  private extractActivePeriod(
    d: NavitiaDisruption,
  ): { start: string; end: string }[] {
    const periods: { start: string; end: string }[] = [];
    for (const p of d.application_periods ?? []) {
      periods.push({
        start: p.begin || p.start || '',
        end: p.end || '',
      });
    }
    return periods.length > 0
      ? periods
      : [{ start: new Date().toISOString(), end: '' }];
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

  /**
   * Retire les balises HTML des messages Navitia (renvoyés en HTML), décode
   * les entités HTML (nommées et numériques : &#233; → é) et collapse les
   * espaces / sauts de ligne. "<p>La ligne 72…</p>" → "La ligne 72…".
   */
  private stripHtml(html: string | undefined): string {
    if (!html) return '';
    return (
      html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        // Entités numériques décimales (&#233;) et hexadécimales (&#xE9;)
        .replace(/&#(\d+);/g, (_, code: string) =>
          String.fromCodePoint(parseInt(code, 10)),
        )
        .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
          String.fromCodePoint(parseInt(hex, 16)),
        )
        // Entités nommées courantes
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/\s+/g, ' ')
        .trim()
    );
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
  };
  stop_date_times?: Array<{
    stop_point?: { name?: string };
    arrival_date_time?: string;
    departure_date_time?: string;
  }>;
  /** Rues empruntées à pied. `direction` : angle en degrés, positif à droite. */
  path?: Array<{ name?: string; length?: number; direction?: number }>;
  co2_emission?: { value: number; unit: string };
}

interface NavitiaDisruptionsResponse {
  disruptions?: NavitiaDisruption[];
}

interface NavitiaPtObject {
  name?: string;
  code?: string;
  /** Ligne embarquée : présente uniquement quand l'objet impacté est une LIGNE
   *  (vs un arrêt, qui n'a qu'un name). Porte le code, le mode et la couleur IDFM. */
  line?: {
    id?: string;
    name?: string;
    code?: string;
    /** Couleur officielle IDFM (hex sans #), ex. "FF1400". */
    color?: string;
    commercial_mode?: { name?: string };
  };
}

interface NavitiaDisruption {
  id?: string;
  status?: string;
  cause?: string;
  effect?: string;
  severity?: { name?: string };
  messages?: Array<{ text: string }>;
  application_periods?: Array<{ begin?: string; end?: string; start?: string }>;
  impacted_objects?: Array<{ pt_object?: NavitiaPtObject }>;
}
