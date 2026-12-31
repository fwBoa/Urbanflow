import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { inRegion, REGION_DEPARTMENTS } from './region';

interface DataApiResponse<T> {
  results?: T[];
  total_count?: number;
}

interface LineRecord {
  id_line: string;
  name_line: string;
  shortname_line: string;
  transportmode: string;
  transportsubmode: string;
  status: string;
  colourweb_hexa?: string;
}

interface ParisVelibFields {
  stationcode?: string;
  name?: string;
  coordonnees_geo?: number[];
  numbikesavailable?: number;
  ebike?: number;
  mechanical?: number;
  numdocksavailable?: number;
  capacity?: number;
  is_renting?: string;
  is_returning?: string;
  nom_arrondissement_communes?: string;
}

interface ParisApiRecord {
  recordid?: string;
  fields?: ParisVelibFields;
}

interface ParisApiResponse {
  records?: ParisApiRecord[];
}

interface JcdecauxStation {
  number?: number;
  name?: string;
  position?: { lat: number; lng: number };
  status?: string;
  totalStands?: {
    availabilities?: {
      bikes?: number;
      electricalBikes?: number;
      mechanicalBikes?: number;
      stands?: number;
    };
    capacity?: number;
  };
  mainStands?: {
    availabilities?: {
      bikes?: number;
      electricalBikes?: number;
      mechanicalBikes?: number;
      stands?: number;
    };
    capacity?: number;
  };
  contractName?: string;
}

interface JcdecauxApiResponse {
  records?: Array<{ fields?: JcdecauxStation }>;
  results?: JcdecauxStation[];
  nhits?: number;
}

interface GeoProperties {
  id?: string;
  label?: string;
  score?: number;
  type?: string;
  city?: string | string[];
  postcode?: string | string[];
  context?: string;
  housenumber?: string;
  street?: string;
  /** Lieux seulement : nom, catégories et départements. */
  toponym?: string;
  category?: string[];
  depcode?: string[];
}

interface GeoFeature {
  properties?: GeoProperties;
  geometry?: {
    type?: string;
    coordinates?: number[];
  };
}

interface GeoApiResponse {
  features?: GeoFeature[];
}

/** Adresses et lieux de la Géoplateforme (IGN) : gratuit, sans clé, 50 req/s. */
const GEOCODING_URL = 'https://data.geopf.fr/geocodage';
/** Recherches gardées en mémoire : « gare » et « nation » reviennent sans cesse. */
const MAX_PLACES = 2000;
/** Déjà proposés comme arrêts, ou sans intérêt pour s'y rendre. */
const IGNORED_PLACES = new Set(['transport', 'hydrographie', 'réservoir']);

export interface FoundPlace {
  label: string;
  score: number;
  type: string;
  city: string;
  postcode: string;
  context: string;
  geometry: GeoFeature['geometry'];
}

/** La Géoplateforme donne un texte pour une adresse, une liste pour un lieu. */
const first = (value?: string | string[]): string =>
  (Array.isArray(value) ? value[0] : value) ?? '';

function isUsefulPlace({ properties }: GeoFeature): boolean {
  return !properties?.category?.some((name) => IGNORED_PLACES.has(name));
}

function toPlace({ properties, geometry }: GeoFeature): FoundPlace {
  return {
    label: properties?.toponym ?? '',
    score: properties?.score ?? 0,
    type: 'place',
    // « Paris 10e Arrondissement », puis « Paris » : le plus simple est en dernier.
    city: [properties?.city ?? []].flat().slice(-1)[0] ?? '',
    postcode: first(properties?.postcode),
    context: properties?.context ?? '',
    geometry: geometry ?? {},
  };
}

function toAddress({ properties, geometry }: GeoFeature): FoundPlace {
  return {
    label: properties?.label ?? '',
    score: properties?.score ?? 0,
    type: properties?.type ?? '',
    city: first(properties?.city),
    postcode: first(properties?.postcode),
    context: properties?.context ?? '',
    geometry: geometry ?? {},
  };
}

function pick(found: FoundPlace[], limit: number) {
  const results = found.slice(0, limit);
  return { total_count: results.length, results };
}

/**
 * Service d'intégration avec la plateforme PRIM (Île-de-France Mobilités)
 * https://prim.iledefrance-mobilites.fr/
 *
 * PRIM fournit :
 * - 90 jeux de données (GTFS statiques, référentiels, géographie...)
 * - 15 API (horaires temps réel, SIRI, disponibilités Vélib'...)
 * - 1 widget
 *
 * Données clés pour UrbanFlow :
 * - GTFS statiques : offre de transport (horaires, parcours, lignes, arrêts, correspondances)
 *   Mis à jour 3 fois/jour (8h, 13h, 17h), couvre les 30 prochains jours
 * - GTFS-RT : temps réel (retards, suppressions, positions véhicules)
 * - Référentiel des lignes : liste des lignes commerciales actives
 * - Référentiel des arrêts : arrêts, zones d'arrêt, correspondances
 * - Messages d'actualité : perturbations et infos trafic
 * - Disponibilités Vélib' : stations et vélos en temps réel
 * - État des ascenseurs : accessibilité en temps réel
 */
@Injectable()
export class PrimService implements OnModuleInit {
  private readonly logger = new Logger(PrimService.name);
  private readonly primApiUrl: string;
  private readonly primApiKey: string;
  private readonly dataApiUrl: string;
  private readonly places = new Map<string, FoundPlace[]>();

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {
    this.primApiUrl = this.configService.get<string>(
      'PRIM_API_URL',
      'https://prim.iledefrance-mobilites.fr',
    );
    this.primApiKey = this.configService.get<string>('PRIM_API_KEY', '');
    this.dataApiUrl = this.configService.get<string>(
      'IDFM_DATA_API_URL',
      'https://data.iledefrance-mobilites.fr/api/explore/v2.1',
    );

    if (!this.primApiKey) {
      this.logger.warn(
        'PRIM_API_KEY is not set. Some API calls will fail. Register at https://prim.iledefrance-mobilites.fr/',
      );
    }
  }

  onModuleInit() {
    this.logger.log(
      'PRIM Service initialized — Île-de-France Mobilités Open Data',
    );
  }

  /**
   * Effectue un appel authentifié à l'API PRIM
   */
  private async callPrimApi<T = unknown>(
    endpoint: string,
    params: Record<string, string> = {},
  ): Promise<T> {
    const url = `${this.primApiUrl}${endpoint}`;
    const config = {
      headers: {
        ...(this.primApiKey ? { apikey: this.primApiKey } : {}),
        Accept: 'application/json',
      },
      params,
    };

    try {
      const response = await firstValueFrom(this.httpService.get(url, config));
      return response.data as T;
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.logger.error(`PRIM API error: ${err.message}`, err.stack);
      throw err;
    }
  }

  /**
   * Effectue un appel à l'API OpenData IDFM (données statiques)
   */
  private async callDataApi<T = unknown>(
    endpoint: string,
    params: Record<string, string> = {},
  ): Promise<T> {
    const url = `${this.dataApiUrl}${endpoint}`;
    const config = { params };

    try {
      const response = await firstValueFrom(this.httpService.get(url, config));
      return response.data as T;
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.logger.error(`IDFM Data API error: ${err.message}`, err.stack);
      throw err;
    }
  }

  /**
   * Construit les query params à partir d'un objet partiel
   * Factorisation du pattern répété select/where/limit/offset
   */
  private buildQueryParams(params?: {
    select?: string;
    where?: string;
    limit?: number;
    offset?: number;
    order_by?: string;
  }): Record<string, string> {
    const queryParams: Record<string, string> = {};
    if (params?.select) queryParams.select = params.select;
    if (params?.where) queryParams.where = params.where;
    if (params?.limit) queryParams.limit = String(params.limit);
    if (params?.offset) queryParams.offset = String(params.offset);
    if (params?.order_by) queryParams.order_by = params.order_by;
    return queryParams;
  }

  // ─── Lignes par mode (F1) ────────────────────────────────────────────

  /**
   * Récupère les lignes clés groupées par mode de transport.
   * Retourne les lignes de Métro, RER, Tram et Transilien
   * avec leur nom court, couleur et statut.
   */
  async getLinesByMode(): Promise<{
    metro: Array<{
      id: string;
      name: string;
      shortName: string;
      color: string;
      status: string;
    }>;
    rer: Array<{
      id: string;
      name: string;
      shortName: string;
      color: string;
      status: string;
    }>;
    tram: Array<{
      id: string;
      name: string;
      shortName: string;
      color: string;
      status: string;
    }>;
    transilien: Array<{
      id: string;
      name: string;
      shortName: string;
      color: string;
      status: string;
    }>;
  }> {
    const select =
      'id_line,name_line,shortname_line,transportmode,transportsubmode,status,colourweb_hexa';

    const [metroData, rerData, tramData, transilienData] = await Promise.all([
      // Métro
      this.callDataApi<DataApiResponse<LineRecord>>(
        '/catalog/datasets/referentiel-des-lignes/records',
        {
          where: "transportmode='metro'",
          select,
          limit: '20',
          order_by: 'shortname_line',
        },
      ),
      // RER (rail + local)
      this.callDataApi<DataApiResponse<LineRecord>>(
        '/catalog/datasets/referentiel-des-lignes/records',
        {
          where: "transportmode='rail' AND transportsubmode='local'",
          select,
          limit: '10',
          order_by: 'shortname_line',
        },
      ),
      // Tram
      this.callDataApi<DataApiResponse<LineRecord>>(
        '/catalog/datasets/referentiel-des-lignes/records',
        {
          where: "transportmode='tram'",
          select,
          limit: '20',
          order_by: 'shortname_line',
        },
      ),
      // Transilien (rail + suburbanRailway)
      this.callDataApi<DataApiResponse<LineRecord>>(
        '/catalog/datasets/referentiel-des-lignes/records',
        {
          where: "transportmode='rail' AND transportsubmode='suburbanRailway'",
          select,
          limit: '20',
          order_by: 'shortname_line',
        },
      ),
    ]);

    const mapLine = (l: LineRecord) => ({
      id: l.id_line,
      name: l.name_line,
      shortName: l.shortname_line,
      color: l.colourweb_hexa || '999999',
      status: l.status,
    });

    return {
      metro: (metroData.results ?? [])
        .filter((l) => l.status === 'active')
        .map(mapLine),
      rer: (rerData.results ?? [])
        .filter((l) => l.status === 'active')
        .map(mapLine),
      tram: (tramData.results ?? [])
        .filter((l) => l.status === 'active')
        .map(mapLine),
      transilien: (transilienData.results ?? [])
        .filter((l) => l.status === 'active')
        .map(mapLine),
    };
  }

  // ─── Vélib' proches — Stations à proximité (F4) ──────────────────────

  /**
   * Récupère les stations Vélib' les plus proches d'une position donnée.
   * Utilise l'API Open Data Paris (opendata.paris.fr) avec geofilter.distance
   * pour les stations Paris intra-muros (75), et l'API IDFM JCDecaux
   * pour les stations en banlieue proche.
   * Retourne les N plus proches triées par distance.
   */
  async getNearbyVelibStations(
    lat: number,
    lon: number,
    radiusKm = 2,
    limit = 10,
  ): Promise<{
    stations: Array<{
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
      distance: number; // en mètres
      arrondissement: string;
    }>;
    total: number;
  }> {
    const radiusMeters = Math.round(radiusKm * 1000);

    // ─── Source 1 : Open Data Paris (Vélib' Métropole — Paris intra-muros) ───
    const parisUrl = `https://opendata.paris.fr/api/records/1.0/search/`;
    const parisParams: Record<string, string> = {
      dataset: 'velib-disponibilite-en-temps-reel',
      rows: String(Math.min(limit, 50)),
      'geofilter.distance': `${lat},${lon},${radiusMeters}`,
      sort: '-numbikesavailable',
    };

    let parisStations: Array<{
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
      distance: number;
      arrondissement: string;
    }> = [];

    try {
      const parisResponse = await firstValueFrom(
        this.httpService.get<ParisApiResponse>(parisUrl, {
          params: parisParams,
        }),
      );
      const parisData = parisResponse.data;

      parisStations = (parisData.records ?? []).map((record) => {
        const f = record.fields ?? {};
        const coords = f.coordonnees_geo ?? [lat, lon];
        const stationDistance = this.haversineDistance(
          lat,
          lon,
          Number(coords[0]),
          Number(coords[1]),
        );
        return {
          id: f.stationcode ?? String(record.recordid ?? ''),
          name: f.name ?? "Station Vélib'",
          position: { lat: Number(coords[0]), lon: Number(coords[1]) },
          available_bikes: f.numbikesavailable ?? 0,
          available_ebikes: f.ebike ?? 0,
          available_mechanical: f.mechanical ?? 0,
          available_bike_stands: f.numdocksavailable ?? 0,
          capacity: f.capacity ?? 0,
          is_renting: f.is_renting === 'OUI',
          is_returning: f.is_returning === 'OUI',
          distance: Math.round(stationDistance),
          arrondissement: f.nom_arrondissement_communes ?? 'Paris',
        };
      });
    } catch (error) {
      this.logger.warn(
        `Paris Open Data API error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    // ─── Source 2 : API JCDecaux IDFM (stations petite couronne / IDF hors Paris) ───
    let suburbStations: typeof parisStations = [];

    try {
      const jcdecauxData = await firstValueFrom(
        this.httpService.get<unknown>(
          `${this.dataApiUrl}/catalog/datasets/jcdecaux-bike-stations-data/records`,
          {
            params: {
              limit: String(Math.min(limit, 50)),
              where: `distance(position, geom'POINT(${lon} ${lat})', ${radiusMeters})`,
            },
          },
        ),
      );

      const raw = jcdecauxData.data as JcdecauxApiResponse;
      const records =
        raw.results ??
        (raw.records?.map((r) => r.fields) as JcdecauxStation[] | undefined) ??
        [];

      suburbStations = records
        .filter((s) => {
          if (!s.position || typeof s.position.lat !== 'number') return false;
          return (
            this.haversineDistance(lat, lon, s.position.lat, s.position.lng) <=
            radiusMeters
          );
        })
        .map((s) => {
          const stationDistance = this.haversineDistance(
            lat,
            lon,
            s.position!.lat,
            s.position!.lng,
          );
          const avail = s.mainStands?.availabilities ??
            s.totalStands?.availabilities ?? {
              bikes: 0,
              electricalBikes: 0,
              mechanicalBikes: 0,
              stands: 0,
            };
          return {
            id: String(s.number ?? s.name ?? 'unknown'),
            name: s.name ?? "Station Vélib'",
            position: {
              lat: s.position!.lat,
              lon: s.position!.lng,
            },
            available_bikes: avail.bikes ?? 0,
            available_ebikes: avail.electricalBikes ?? 0,
            available_mechanical: avail.mechanicalBikes ?? 0,
            available_bike_stands: avail.stands ?? 0,
            capacity:
              s.mainStands?.capacity ??
              s.totalStands?.capacity ??
              (avail.bikes ?? 0) + (avail.stands ?? 0),
            is_renting: s.status === 'OPEN',
            is_returning: s.status === 'OPEN',
            distance: Math.round(stationDistance),
            arrondissement: s.contractName ?? 'Île-de-France',
          };
        });
    } catch (error) {
      this.logger.warn(
        `JCDecaux fallback API error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    // Fusionner les sources, dédupliquer par id, trier par distance
    const seen = new Set<string>();
    const merged = [...parisStations, ...suburbStations]
      .filter((s) => {
        if (seen.has(s.id)) return false;
        seen.add(s.id);
        return true;
      })
      .sort((a, b) => a.distance - b.distance)
      .slice(0, limit);

    return {
      stations: merged,
      total: merged.length,
    };
  }

  /**
   * Calcule la distance entre deux points GPS en mètres (formule de Haversine)
   */
  private haversineDistance(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const R = 6371000; // Rayon de la Terre en mètres
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  // ─── Recherche d'adresses et de lieux ────────────────────────────────

  /**
   * Adresses franciliennes et lieux (musées, hôpitaux, stades…), les plus
   * ressemblants d'abord. Une source en panne n'empêche pas l'autre de répondre.
   */
  async geocode(
    query: string,
    limit = 5,
  ): Promise<{ total_count: number; results: FoundPlace[] }> {
    const key = query.trim().toLowerCase();
    const known = this.places.get(key);
    if (known) return pick(known, limit);

    const search = (params: Record<string, string>) =>
      firstValueFrom(
        this.httpService.get<GeoApiResponse>(`${GEOCODING_URL}/search`, {
          params: {
            q: query,
            depcode: REGION_DEPARTMENTS.join(','),
            // À ressemblance égale, le plus proche du centre de Paris d'abord.
            lat: '48.8566',
            lon: '2.3522',
            ...params,
          },
          timeout: 5000,
        }),
      ).then(({ data }) => data?.features ?? []);

    const [addresses, places] = await Promise.allSettled([
      search({ index: 'address', limit: '10' }),
      search({ index: 'poi', limit: '15' }),
    ]);
    for (const result of [addresses, places]) {
      if (result.status === 'rejected') {
        this.logger.warn(`Géocodage indisponible : ${String(result.reason)}`);
      }
    }
    const found = [
      ...(places.status === 'fulfilled' ? places.value : [])
        .filter(isUsefulPlace)
        .slice(0, 3)
        .map(toPlace),
      ...(addresses.status === 'fulfilled' ? addresses.value : []).map(
        toAddress,
      ),
      // Le plus ressemblant d'abord ; à égalité, le lieu avant la rue.
    ].sort((a, b) => b.score - a.score);
    if (addresses.status === 'fulfilled' && places.status === 'fulfilled') {
      if (this.places.size >= MAX_PLACES) {
        this.places.delete(this.places.keys().next().value as string);
      }
      this.places.set(key, found);
    }
    return pick(found, limit);
  }

  // ─── Reverse Geocoding — Coordonnées → adresse ──────────────────────

  /**
   * Géocodage inverse : convertit des coordonnées (lat, lon) en adresse lisible.
   * Géoplateforme (IGN), même service que la recherche.
   */
  async reverseGeocode(
    lat: number,
    lon: number,
  ): Promise<{
    label: string;
    type: string;
    city: string;
    postcode: string;
    context?: string;
    geometry: GeoFeature['geometry'];
    housenumber?: string;
    street?: string;
    /** Faux hors d'Île-de-France : aucun trajet n'y est proposé. */
    inRegion: boolean;
  }> {
    const url = `${GEOCODING_URL}/reverse`;

    try {
      const response = await firstValueFrom(
        this.httpService.get<GeoApiResponse>(url, {
          params: { lat: String(lat), lon: String(lon) },
        }),
      );

      const features = response.data?.features ?? [];
      if (features.length === 0) {
        return {
          label: `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
          type: 'coordinates',
          city: '',
          postcode: '',
          geometry: {},
          inRegion: inRegion(lat, lon),
        };
      }

      const f = features[0];
      const postcode = first(f.properties?.postcode);
      const city = first(f.properties?.city);
      return {
        label: f.properties?.label ?? '',
        type: f.properties?.type ?? '',
        city,
        postcode,
        context: f.properties?.context ?? '',
        geometry: f.geometry ?? {},
        housenumber: f.properties?.housenumber ?? '',
        street: f.properties?.street ?? '',
        inRegion: REGION_DEPARTMENTS.includes(postcode.slice(0, 2)),
      };
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.logger.error(
        `Reverse geocoding API error: ${err.message}`,
        err.stack,
      );
      // Fallback : retourner les coordonnées brutes
      return {
        label: `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
        type: 'coordinates',
        city: '',
        postcode: '',
        geometry: {},
        inRegion: inRegion(lat, lon),
      };
    }
  }
}
