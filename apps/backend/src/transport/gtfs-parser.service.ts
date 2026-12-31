import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import type { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { GtfsDbService } from './gtfs-db.service';
import { extractZip, listZip } from './gtfs-zip';
import { inRegion } from './region';
import { parseStopTowns, STOP_TOWNS_URL } from './stop-towns';

/**
 * Types GTFS — Structures de données pour les fichiers GTFS statiques
 * Référence : https://gtfs.org/documentation/schedule/reference/
 */
export interface GtfsAgency {
  agency_id: string;
  agency_name: string;
  agency_url: string;
  agency_timezone: string;
  agency_lang?: string;
  agency_phone?: string;
  agency_fare_url?: string;
  agency_email?: string;
}

export interface GtfsStop {
  stop_id: string;
  stop_code?: string;
  stop_name: string;
  /** Commune, ajoutée au chargement. */
  stop_town?: string;
  stop_desc?: string;
  stop_lat: number;
  stop_lon: number;
  zone_id?: string;
  stop_url?: string;
  location_type?: number; // 0=Stop, 1=Station, 2=Entrance/Exit
  parent_station?: string;
  stop_timezone?: string;
  wheelchair_boarding?: number;
  platform_code?: string;
}

export interface GtfsRoute {
  route_id: string;
  agency_id?: string;
  route_short_name: string;
  route_long_name: string;
  route_desc?: string;
  route_type: number; // 0=Tram, 1=Subway, 2=Rail, 3=Bus, 4=Ferry, 5=Cable car, 6=Gondola, 7=Funicular
  route_url?: string;
  route_color?: string;
  route_text_color?: string;
  route_sort_order?: number;
}

export interface GtfsTrip {
  route_id: string;
  service_id: string;
  trip_id: string;
  trip_headsign?: string;
  trip_short_name?: string;
  direction_id?: number; // 0=Outbound, 1=Inbound
  shape_id?: string;
  wheelchair_accessible?: number;
  bikes_allowed?: number;
}

export interface GtfsStopTime {
  trip_id: string;
  arrival_time: string; // HH:MM:SS
  departure_time: string; // HH:MM:SS
  stop_id: string;
  stop_sequence: number;
  stop_headsign?: string;
  pickup_type?: number;
  drop_off_type?: number;
  continuous_pickup?: number;
  continuous_drop_off?: number;
  shape_dist_traveled?: number;
  timepoint?: number;
}

export interface GtfsCalendar {
  service_id: string;
  monday: number;
  tuesday: number;
  wednesday: number;
  thursday: number;
  friday: number;
  saturday: number;
  sunday: number;
  start_date: string; // YYYYMMDD
  end_date: string; // YYYYMMDD
}

export interface GtfsCalendarDate {
  service_id: string;
  date: string; // YYYYMMDD
  exception_type: number; // 1=Added, 2=Removed
}

export interface GtfsShape {
  shape_id: string;
  shape_pt_lat: number;
  shape_pt_lon: number;
  shape_pt_sequence: number;
  shape_dist_traveled?: number;
}

export interface GtfsTransfer {
  from_stop_id: string;
  to_stop_id: string;
  transfer_type: number; // 0=Recommended, 1=Timed, 2=Min transfer time, 3=Not possible
  min_transfer_time?: number; // seconds
}

/** Taille des envois à la base, en caractères. */
const COPY_BATCH = 65_536;
/** Rayon élargi quand aucun arrêt n'est à portée immédiate. */
const WIDE_RADIUS_KM = 2;

/** RER et trains : « NATO » ou « JUJU » ne disent rien au voyageur. */
const MISSION_CODE = /^[A-Z]{4}$/;

/**
 * Service de chargement et de lecture des données GTFS statiques.
 *
 * Stockage : PostgreSQL (tables gtfs_*). Les ~6,8 M stop_times vivent en base,
 * Node ne conserve rien en mémoire — l'ancien index en Maps (2-3 Go de heap)
 * qui OOM-killait le backend sur la VM Docker 3,8 Go a été supprimé.
 *
 * Chargement : streaming des fichiers GTFS → `COPY ... FROM STDIN` (pg-copy-streams).
 * Toute l'Île-de-France est chargée : environ 53 000 arrêts et 12 M de passages.
 * Lectures : requêtes SQL paramétrées via GtfsDbService (le moteur RAPTOR
 * consomme getNextDepartures / getTripStopTimes / getTransfersFrom, etc.).
 * shapes.txt (126 Mo) reste chargé paresseusement depuis le disque.
 */
@Injectable()
export class GtfsParserService implements OnApplicationBootstrap {
  private readonly logger = new Logger(GtfsParserService.name);
  private readonly dataDir: string;
  private loading = false;
  /** Cache LRU borné des shapes lues paresseusement sur disque (évite la fuite mémoire). */
  private readonly shapeCache = new Map<string, GtfsShape[]>();
  private readonly SHAPE_CACHE_MAX = 100;

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly gtfsDb: GtfsDbService,
  ) {
    this.dataDir = path.join(process.cwd(), 'data', 'gtfs');
  }

  /**
   * Auto-load GTFS data at startup
   * Downloads the PRIM GTFS ZIP if not cached, then loads it into PostgreSQL.
   */
  onApplicationBootstrap() {
    this.logger.log(
      'GtfsParserService initializing — GTFS auto-load lancé en arrière-plan (non bloquant).',
    );
    // Non bloquant : on NE await pas downloadAndLoad() pour que app.listen() s'exécute
    // immédiatement. Les endpoints PRIM (métro/bus/vélib/alertes) — qui ne dépendent pas
    // du GTFS — sont ainsi disponibles dès le boot. Les endpoints GTFS (journey, nearby,
    // stop-times…) renvoient 503 "chargement en cours" jusqu'à ce que PG soit peuplé
    // (voir garde isLoaded() dans le controller).
    //
    // `force=false` : rien n'est rechargé si PG est déjà `loaded=TRUE` (données
    // persistées dans le volume `postgres_data`). Ce contrôle a besoin du pool pg,
    // ouvert par `GtfsDbService.onModuleInit` : d'où `onApplicationBootstrap`, qui
    // passe après tous les `onModuleInit`. Avant, le contrôle échouait et chaque
    // redémarrage rechargeait 6,6 millions de passages.
    // Le cron et le reload admin passent `force=true` pour rafraîchir à volonté.
    void this.downloadAndLoad(false).catch((error) => {
      this.logger.warn(
        `GTFS background load failed: ${error instanceof Error ? error.message : error}. ` +
          `GTFS-dependent endpoints stay unavailable; PRIM endpoints remain up.`,
      );
    });
  }

  /**
   * Rechargement périodique du GTFS (tous les jours à 3h du matin)
   * Évite que les données deviennent obsolètes après une mise à jour PRIM.
   * `force=true` : on rafraîchit toujours (le garde skip-if-loaded de `loadFromZip`
   * est réservé au boot).
   */
  @Cron('0 3 * * *')
  async reloadGtfsCron(): Promise<void> {
    this.logger.log('[Cron] Rechargement nocturne du GTFS...');
    try {
      await this.downloadAndLoad(true);
      this.logger.log('[Cron] GTFS rechargé avec succès.');
    } catch (error) {
      this.logger.error(
        `[Cron] Échec du rechargement GTFS : ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  /** Un téléchargement ou un chargement est en cours. */
  isLoading(): boolean {
    return this.loading;
  }

  /**
   * Download GTFS ZIP from PRIM and load it into PostgreSQL.
   */
  async downloadAndLoad(force = false): Promise<void> {
    if (this.loading) {
      this.logger.log('GTFS download already in progress, skipping...');
      return;
    }
    this.loading = true;

    try {
      const apiKey = this.configService.get<string>('PRIM_API_KEY', '');
      if (!apiKey) {
        this.logger.warn(
          'PRIM_API_KEY is not set. The PRIM API GTFS source will be unavailable (register at https://prim.iledefrance-mobilites.fr/).',
        );
      }

      // Try multiple GTFS sources in order
      const gtfsSources: Array<{
        name: string;
        url: string;
        headers: Record<string, string>;
      }> = [
        // Direct FTP OpenDataSoft — URL fonctionnelle (transport.data.gouv.fr)
        {
          name: 'OpenDataSoft FTP (IDFM)',
          url: 'https://eu.ftp.opendatasoft.com/stif/GTFS/IDFM-gtfs.zip',
          headers: {},
        },
        // PRIM API (direct) — endpoint obsolète, gardé en fallback
        {
          name: 'PRIM API (direct - obsolete)',
          url: 'https://prim.iledefrance-mobilites.fr/v1/gtfs/static/download',
          headers: { apikey: apiKey },
        },
      ];

      // Ensure data directory exists
      const zipDir = path.join(this.dataDir, 'downloads');
      if (!fs.existsSync(zipDir)) {
        fs.mkdirSync(zipDir, { recursive: true });
      }

      const zipPath = path.join(zipDir, 'idfm-gtfs-static.zip');

      // Check if we have a recent AND valid cache (less than 8 hours old + fichiers requis présents)
      if (fs.existsSync(zipPath)) {
        const stats = fs.statSync(zipPath);
        const ageMs = Date.now() - stats.mtimeMs;
        const maxAgeMs = 8 * 60 * 60 * 1000; // 8 hours
        if (ageMs < maxAgeMs && stats.size > 1000000) {
          // Validation structurelle : tous les fichiers requis présents et de taille cohérente
          const validation = await this.validateGtfsZip(zipPath);
          if (validation.valid) {
            this.logger.log(
              `Using cached GTFS ZIP (${Math.round(ageMs / 60000)} minutes old, ${(validation.size / 1024 / 1024).toFixed(1)} MB)`,
            );
            await this.loadFromZip(zipPath, force);
            return;
          }
          this.logger.warn(
            `Cached GTFS ZIP is structurally invalid (missing/empty: ${validation.missing.join(', ')}), re-downloading...`,
          );
          // Cache invalide → on supprime pour forcer le re-téléchargement
          try {
            fs.unlinkSync(zipPath);
          } catch {
            /* ignore */
          }
        } else {
          this.logger.log(
            `Cached GTFS ZIP is ${Math.round(ageMs / 3600000)} hours old, re-downloading...`,
          );
        }
      }

      // Try each source
      let downloaded = false;
      for (const source of gtfsSources) {
        try {
          this.logger.log(`Trying GTFS source: ${source.name}...`);
          const response = await firstValueFrom(
            this.httpService.get<Readable>(source.url, {
              responseType: 'stream',
              headers: source.headers,
              signal: AbortSignal.timeout(180000), // 3 minutes (161 Mo)
              maxRedirects: 5,
            }),
          );
          // Écrit à côté puis renommé : un téléchargement coupé ne remplace
          // jamais le dernier fichier complet.
          const partial = `${zipPath}.part`;
          await pipeline(response.data, fs.createWriteStream(partial));
          const { size } = fs.statSync(partial);
          if (size > 1000000) {
            fs.renameSync(partial, zipPath);
            this.logger.log(
              `GTFS ZIP downloaded from ${source.name} (${(size / 1024 / 1024).toFixed(1)} MB)`,
            );
            downloaded = true;
            break;
          }
          this.logger.warn(
            `GTFS ZIP from ${source.name} too small (${size} bytes), trying next source...`,
          );
        } catch (err) {
          this.logger.warn(
            `Failed to download from ${source.name}: ${err instanceof Error ? err.message : err}`,
          );
        }
      }

      if (!downloaded) {
        throw new Error('All GTFS download sources failed');
      }

      // Load the data
      await this.loadFromZip(zipPath, force);
    } catch (error) {
      this.logger.error(
        `Failed to download GTFS: ${error instanceof Error ? error.message : error}`,
      );
      throw error;
    } finally {
      this.loading = false;
    }
  }

  /**
   * Valide qu'un fichier GTFS ZIP contient les fichiers requis
   * @returns true si tous les fichiers essentiels sont présents
   */
  private async validateGtfsZip(zipPath: string): Promise<{
    valid: boolean;
    missing: string[];
    size: number;
  }> {
    const REQUIRED_FILES = [
      'stops.txt',
      'routes.txt',
      'trips.txt',
      'stop_times.txt',
      'calendar.txt',
    ];
    const OPTIONAL_FILES = [
      'calendar_dates.txt',
      'transfers.txt',
      'shapes.txt',
    ];
    const MIN_FILE_SIZES: Record<string, number> = {
      'stops.txt': 50_000, // >50KB (au moins quelques milliers d'arrêts)
      'routes.txt': 5_000, // >5KB
      'trips.txt': 50_000, // >50KB
      'stop_times.txt': 1_000_000, // >1MB (fichier massif typique IDFM ~700MB)
    };

    try {
      const stats = fs.statSync(zipPath);
      if (stats.size < 1_000_000) {
        return { valid: false, missing: REQUIRED_FILES, size: stats.size };
      }
      const sizes = await listZip(zipPath);
      const missing: string[] = [];
      for (const req of REQUIRED_FILES) {
        const size = sizes.get(req);
        if (size === undefined) {
          missing.push(req);
        } else if (size < (MIN_FILE_SIZES[req] ?? 0)) {
          this.logger.warn(
            `GTFS ${req} trop petit (${size} bytes, attendu > ${MIN_FILE_SIZES[req]})`,
          );
          missing.push(req);
        }
      }
      void OPTIONAL_FILES; // conservé pour lisibilité (shapes = lazy disque)
      return { valid: missing.length === 0, missing, size: stats.size };
    } catch {
      return { valid: false, missing: REQUIRED_FILES, size: 0 };
    }
  }

  /** Commune par arrêt. En cas d'échec, celles du chargement précédent sont gardées. */
  private async fetchStopTowns(): Promise<Map<string, string>> {
    try {
      const { data } = await firstValueFrom(
        this.httpService.get<string>(STOP_TOWNS_URL, {
          responseType: 'text',
          timeout: 60_000,
        }),
      );
      const towns = parseStopTowns(data);
      this.logger.log(`Communes connues pour ${towns.size} arrêts.`);
      return towns;
    } catch (error) {
      this.logger.warn(
        `Communes des arrêts indisponibles : ${error instanceof Error ? error.message : error}`,
      );
      return new Map();
    }
  }

  // ─── Colonnes GTFS → colonnes table (mapping par nom d'en-tête) ───
  // Les colonnes GENERATED (stop_name_norm, *_seconds) sont exclues du COPY.
  private static readonly ALLOWED_GTFS_FILES = new Set([
    'agency.txt',
    'routes.txt',
    'trips.txt',
    'calendar.txt',
    'calendar_dates.txt',
    'stops.txt',
    'stop_times.txt',
    'transfers.txt',
    'shapes.txt',
  ]);

  private static readonly COLS_AGENCIES = [
    'agency_id',
    'agency_name',
    'agency_url',
    'agency_timezone',
    'agency_lang',
    'agency_phone',
    'agency_fare_url',
    'agency_email',
  ];
  private static readonly COLS_TRIPS = [
    'route_id',
    'service_id',
    'trip_id',
    'trip_headsign',
    'trip_short_name',
    'direction_id',
    'shape_id',
    'wheelchair_accessible',
    'bikes_allowed',
  ];
  private static readonly COLS_ROUTES = [
    'route_id',
    'agency_id',
    'route_short_name',
    'route_long_name',
    'route_desc',
    'route_type',
    'route_url',
    'route_color',
    'route_text_color',
    'route_sort_order',
  ];
  private static readonly COLS_CALENDAR = [
    'service_id',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
    'start_date',
    'end_date',
  ];
  private static readonly COLS_CALENDAR_DATES = [
    'service_id',
    'date',
    'exception_type',
  ];
  private static readonly COLS_STOPS = [
    'stop_id',
    'stop_code',
    'stop_name',
    'stop_desc',
    'stop_lat',
    'stop_lon',
    'location_type',
    'parent_station',
    'stop_timezone',
    'wheelchair_boarding',
    'platform_code',
  ];
  /** Absentes de stops.txt : calculées ici, unaccent() n'étant pas IMMUTABLE. */
  private static readonly COLS_STOPS_ADDED = [
    'stop_name_norm',
    'stop_town',
    'stop_town_norm',
  ];
  private static readonly COLS_STOP_TIMES = [
    'trip_id',
    'arrival_time',
    'departure_time',
    'stop_id',
    'stop_sequence',
    'stop_headsign',
    'pickup_type',
    'drop_off_type',
    'shape_dist_traveled',
    'timepoint',
  ];
  private static readonly COLS_TRANSFERS = [
    'from_stop_id',
    'to_stop_id',
    'transfer_type',
    'min_transfer_time',
  ];

  /**
   * Charge un fichier GTFS ZIP, l'extrait et streamed les fichiers dans PostgreSQL
   * via COPY.
   * Node ne conserve que validStopIds (~12k strings) en mémoire — pas d'index Maps.
   */
  async loadFromZip(zipPath: string, force = false): Promise<void> {
    // Garde skip-if-loaded RÉSERVÉ au boot (force=false). Les données GTFS
    // persistent dans le volume `postgres_data` : si un précédent chargement a
    // réussi (loaded=TRUE), on évite le COPY de ~24 min à chaque redémarrage.
    // Le pool pg est prêt : downloadAndLoad part de onApplicationBootstrap. Le
    // cron et le reload admin passent force=true pour rafraîchir à volonté.
    if (!force) {
      try {
        if ((await this.isLoaded()) && (await this.gtfsDb.isUpToDate())) {
          this.logger.log(
            'GTFS déjà chargé en PostgreSQL (loaded=TRUE) — rechargement ignoré.',
          );
          return;
        }
      } catch (error) {
        this.logger.warn(
          `isLoaded() check failed (${error instanceof Error ? error.message : error}) — rechargement complet.`,
        );
      }
    }
    this.logger.log(`Loading GTFS data from ${zipPath} into PostgreSQL...`);
    const startTime = Date.now();

    try {
      // Extraire le ZIP — ou réutiliser les fichiers déjà extraits si le ZIP n'a pas
      // changé (fichiers présents sur le volume).
      const extractDir = path.join(this.dataDir, 'extracted');
      const markerPath = path.join(extractDir, '.extracted_from');
      let reuseExtracted = false;
      try {
        const zipStat = fs.statSync(zipPath);
        const marker = fs.readFileSync(markerPath, 'utf8');
        const [m, s] = marker.split('|');
        if (
          String(zipStat.mtimeMs) === m &&
          String(zipStat.size) === s &&
          fs.existsSync(path.join(extractDir, 'stops.txt'))
        ) {
          reuseExtracted = true;
        }
      } catch {
        /* marqueur absent → extraction nécessaire */
      }
      if (reuseExtracted) {
        this.logger.log(
          'Reusing already-extracted GTFS files (ZIP unchanged).',
        );
      } else {
        this.logger.log('Extracting GTFS ZIP…');
        await extractZip(
          zipPath,
          extractDir,
          GtfsParserService.ALLOWED_GTFS_FILES,
        );
        try {
          const zipStat = fs.statSync(zipPath);
          fs.writeFileSync(markerPath, `${zipStat.mtimeMs}|${zipStat.size}`);
        } catch {
          /* échec d'écriture du marqueur non bloquant */
        }
      }

      const towns = await this.fetchStopTowns();
      const client = await this.gtfsDb.getClient();

      try {
        // Schéma canonical (tables live) + préparation du staging `gtfs_*_next`.
        // Les lectures restent sur les tables live pendant tout le chargement :
        // loaded reste TRUE, aucun 503, aucun lock sur les tables live.
        await this.gtfsDb.ensureSchema();
        await this.gtfsDb.prepareStaging();

        // Fichiers petits (sans filtre). On sélectionne par nom de colonne
        // (le CSV source peut contenir des colonnes supplémentaires qu'on ignore).
        // Cible : tables staging `gtfs_*_next`.
        await this.streamCopy(
          client,
          'agency.txt',
          GtfsParserService.COLS_AGENCIES,
          'gtfs_agencies_next',
          (c, idx) => GtfsParserService.COLS_AGENCIES.map((h) => c[idx[h]]),
        );
        // Dernier arrêt des trains désignés par un code de mission.
        const missions = new Map<
          string,
          { sequence: number; stopId: string }
        >();
        await this.streamCopy(
          client,
          'trips.txt',
          GtfsParserService.COLS_TRIPS,
          'gtfs_trips_next',
          (c, idx) => {
            if (MISSION_CODE.test(c[idx['trip_headsign']])) {
              missions.set(c[idx['trip_id']], { sequence: -1, stopId: '' });
            }
            return GtfsParserService.COLS_TRIPS.map((h) => c[idx[h]]);
          },
        );
        await this.streamCopy(
          client,
          'routes.txt',
          GtfsParserService.COLS_ROUTES,
          'gtfs_routes_next',
          (c, idx) => GtfsParserService.COLS_ROUTES.map((h) => c[idx[h]]),
        );
        await this.streamCopy(
          client,
          'calendar.txt',
          GtfsParserService.COLS_CALENDAR,
          'gtfs_calendar_next',
          (c, idx) => GtfsParserService.COLS_CALENDAR.map((h) => c[idx[h]]),
        );
        await this.streamCopy(
          client,
          'calendar_dates.txt',
          GtfsParserService.COLS_CALENDAR_DATES,
          'gtfs_calendar_dates_next',
          (c, idx) =>
            GtfsParserService.COLS_CALENDAR_DATES.map((h) => c[idx[h]]),
        );

        const stopIds = new Set<string>();
        const stopNames = new Map<string, string>();
        await this.streamCopy(
          client,
          'stops.txt',
          [
            ...GtfsParserService.COLS_STOPS,
            ...GtfsParserService.COLS_STOPS_ADDED,
          ],
          'gtfs_stops_next',
          (cols, idx) => {
            const stopId = cols[idx['stop_id']];
            const name = cols[idx['stop_name']] ?? '';
            stopNames.set(stopId, name);
            const lat = parseFloat(cols[idx['stop_lat']]);
            const lon = parseFloat(cols[idx['stop_lon']]);
            if (isNaN(lat) || isNaN(lon)) return null; // arrêt sans coords → écarté
            stopIds.add(stopId);
            const town = towns.get(stopId) ?? '';
            return [
              ...GtfsParserService.COLS_STOPS.map((h) => cols[idx[h]]),
              this.normalizeForSearch(name),
              town,
              this.normalizeForSearch(town),
            ];
          },
        );
        await this.gtfsDb.completeStagingTowns();

        await this.streamCopy(
          client,
          'stop_times.txt',
          GtfsParserService.COLS_STOP_TIMES,
          'gtfs_stop_times_next',
          (cols, idx) => {
            const stopId = cols[idx['stop_id']];
            const mission = missions.get(cols[idx['trip_id']]);
            const sequence = Number(cols[idx['stop_sequence']]);
            if (mission && sequence > mission.sequence) {
              mission.sequence = sequence;
              mission.stopId = stopId;
            }
            // Transport à la demande : des créneaux, sans heure de passage.
            const timed =
              cols[idx['arrival_time']] && cols[idx['departure_time']];
            return timed && stopIds.has(stopId)
              ? GtfsParserService.COLS_STOP_TIMES.map((h) => cols[idx[h]])
              : null;
          },
          'stop_times',
        );

        await this.streamCopy(
          client,
          'transfers.txt',
          GtfsParserService.COLS_TRANSFERS,
          'gtfs_transfers_next',
          (cols, idx) =>
            stopIds.has(cols[idx['from_stop_id']]) &&
            stopIds.has(cols[idx['to_stop_id']])
              ? GtfsParserService.COLS_TRANSFERS.map((h) => cols[idx[h]])
              : null,
        );

        // PK sur le staging AVANT les agrégats : buildStopAggregates utilise
        // ON CONFLICT (stop_id, mode) / (stop_id, mode, name) qui exige les PK
        // sur gtfs_stop_modes_next / gtfs_stop_lines_lines. Les PK sur les
        // tables chargées (stops/trips/routes…) accélèrent aussi les JOIN des
        // agrégats. Index secondaires + comptes + bascule atomique ensuite.
        // Sur erreur → cleanupStaging() dans le catch externe : live intact.
        await this.gtfsDb.addStagingPrimaryKeys();
        await this.gtfsDb.setStagingHeadsigns(
          [...missions].flatMap(([tripId, { stopId }]) => {
            const terminus = stopNames.get(stopId);
            return terminus ? [[tripId, terminus]] : [];
          }),
        );
        await this.gtfsDb.buildStopAggregates('_next');
        await this.gtfsDb.createStagingIndexes();
        const counts = await this.gtfsDb.computeCounts('_next');
        await this.gtfsDb.swapAndFinalize(counts);

        const meta = await this.gtfsDb.getMeta();
        const elapsed = Date.now() - startTime;
        this.logger.log(
          `GTFS data loaded in ${elapsed}ms — ` +
            `${meta?.stops ?? 0} stops, ${meta?.routes ?? 0} routes, ${meta?.trips ?? 0} trips, ${meta?.stop_times ?? 0} stop_times`,
        );
      } finally {
        client.release();
      }
    } catch (error: unknown) {
      // Rechargement atomique échoué : on nettoie le staging résiduel. Les
      // tables live restent intactes (la bascule a été roulée back ou n'a jamais
      // eu lieu) et loaded reste TRUE → aucun 503, aucune perte de données.
      const err = error instanceof Error ? error : new Error(String(error));
      try {
        await this.gtfsDb.cleanupStaging();
      } catch (cleanupErr) {
        this.logger.warn(
          `cleanupStaging failed (ignored): ${cleanupErr instanceof Error ? cleanupErr.message : cleanupErr}`,
        );
      }
      this.logger.error(`Failed to load GTFS data: ${err.message}`, err.stack);
      throw err;
    }
  }

  /**
   * Stream un fichier GTFS CSV → COPY dans une table, ligne par ligne (faible
   * empreinte mémoire). `pickRow` reçoit (cols, headerIdx) et retourne soit
   * le tableau des champs dans l'ordre des colonnes cibles, soit null pour
   * écarter la ligne. La lecture suit le rythme de la base.
   */
  private async streamCopy(
    client: Parameters<GtfsDbService['copyFromStream']>[0],
    fileName: string,
    targetCols: string[],
    table: string,
    pickRow: (
      cols: string[],
      headerIdx: Record<string, number>,
    ) => string[] | null,
    progressName?: string,
  ): Promise<void> {
    // Défense en profondeur : whitelisting des noms de fichiers GTFS attendus,
    // puis path.basename pour éliminer toute composante de chemin et vérification
    // que le chemin résolu reste dans le répertoire extrait.
    if (!GtfsParserService.ALLOWED_GTFS_FILES.has(fileName)) {
      this.logger.warn(`Refusing to read unexpected GTFS file: ${fileName}`);
      return;
    }
    const safeName = path.basename(fileName);
    const extractedDir = path.join(this.dataDir, 'extracted');
    // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal
    const filePath = path.join(extractedDir, safeName);
    // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal
    const resolvedFile = path.resolve(filePath);
    const resolvedDir = path.resolve(extractedDir);
    if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
      this.logger.warn(
        `Refusing to read GTFS file outside data dir: ${filePath}`,
      );
      return;
    }
    if (!fs.existsSync(filePath)) {
      this.logger.warn(`GTFS file not found: ${filePath}`);
      return;
    }

    const colList = targetCols.join(', ');
    const copySql = `COPY ${table}(${colList}) FROM STDIN WITH (FORMAT csv, HEADER false, NULL '')`;
    const ingest = this.gtfsDb.copyFromStream(client, copySql);
    // Une ligne refusée par la base arrête la lecture : écrire encore dans ce
    // flux ferait tomber toute l'API.
    let failure: Error | null = null;
    const copied = new Promise<void>((resolve) => {
      ingest.once('finish', resolve);
      ingest.once('error', (error: Error) => {
        failure = error;
        resolve();
      });
    });

    const input = fs.createReadStream(filePath, { encoding: 'utf-8' });
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    const headerIdx: Record<string, number> = {};
    let headerParsed = false;
    let scanned = 0;
    let kept = 0;
    let batch = '';
    // La lecture attend la base : rien ne s'accumule en mémoire.
    const flush = async () => {
      const ready = ingest.write(batch);
      batch = '';
      if (!ready) {
        await Promise.race([
          new Promise((resolve) => ingest.once('drain', resolve)),
          copied,
        ]);
      }
    };

    try {
      for await (const rawLine of lines) {
        if (failure) break;
        const line = rawLine.trim();
        if (!line) continue;
        if (!headerParsed) {
          headerParsed = true;
          line
            .split(',')
            .map((h) => h.trim().replace(/"/g, ''))
            .forEach((h, i) => (headerIdx[h] = i));
          continue;
        }

        scanned++;
        const out = pickRow(this.parseCsvLine(line), headerIdx);
        if (out) {
          kept++;
          batch += out.map((v) => this.csvEscape(v)).join(',') + '\n';
          if (batch.length > COPY_BATCH) await flush();
        }
        if (progressName && scanned % 2_000_000 === 0) {
          this.logger.log(
            `${progressName}: ${scanned.toLocaleString('fr-FR')} lignes parcourues, ` +
              `${kept.toLocaleString('fr-FR')} conservées…`,
          );
        }
      }
      if (!failure) {
        if (batch) await flush();
        ingest.end();
      }
      await copied;
    } finally {
      input.destroy();
    }
    if (failure) throw failure as Error;
    if (progressName) {
      this.logger.log(
        `${progressName}: ${scanned.toLocaleString('fr-FR')} lignes parcourues, ` +
          `${kept.toLocaleString('fr-FR')} conservées (terminé).`,
      );
    }
  }

  /**
   * Parse une ligne CSV en gérant les guillemets
   */
  private parseCsvLine(line: string): string[] {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (const char of line) {
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        result.push(current);
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current);

    return result;
  }

  /**
   * Échappe une valeur pour COPY en mode CSV. Une valeur vide/non définie → ''
   * (champ vide non quoté → NULL avec NULL ''). Sinon, quoting standard RFC 4180.
   */
  private csvEscape(value: string | undefined | null): string {
    if (value == null || value === '') return '';
    if (/[",\n\r]/.test(value)) {
      return '"' + value.replace(/"/g, '""') + '"';
    }
    return value;
  }

  // ─── Méta de chargement (isLoaded / getStats / getLastLoadTime) ───

  /** Vérifie si les données GTFS sont chargées en base (cache 5 s côté GtfsDbService). */
  async isLoaded(): Promise<boolean> {
    return this.gtfsDb.isLoaded();
  }

  /** Date du dernier chargement. */
  async getLastLoadTime(): Promise<Date | null> {
    return (await this.gtfsDb.getMeta())?.last_load_time ?? null;
  }

  /** Statistiques filtrées (parité avec l'ancien index en mémoire). */
  async getStats(): Promise<{
    stops: number;
    routes: number;
    trips: number;
    agencies: number;
  } | null> {
    const meta = await this.gtfsDb.getMeta();
    if (!meta) return null;
    return {
      stops: meta.stops,
      routes: meta.routes,
      trips: meta.trips,
      agencies: meta.agencies,
    };
  }

  // ─── Lectures (délèguent à GtfsDbService) ────────────────────────────

  /**
   * Recherche d'arrêts par nom (insensible casse/accents). Les quais sont
   * regroupés sous leur gare parente (voir GtfsDbService.searchStopsByName).
   */
  async searchStopsByName(
    query: string,
    limit = 20,
    near?: { lat: number; lon: number },
  ): Promise<GtfsStop[]> {
    const normalizedQuery = this.normalizeForSearch(query);
    if (!normalizedQuery) return [];
    return this.gtfsDb.searchStopsByName(normalizedQuery, limit, near);
  }

  /**
   * Modes (route_type GTFS) desservant un arrêt, triés par priorité
   * (train > métro > tram > bus > autres). Tableau vide si arrêt inconnu.
   */
  async getStopModes(stopId: string): Promise<number[]> {
    const modes = await this.gtfsDb.getStopModes(stopId);
    return modes.sort(routeTypePriority);
  }

  /**
   * Lignes desservant un arrêt, triées par priorité de mode puis par nom.
   */
  async getStopLines(
    stopId: string,
  ): Promise<{ mode: number; name: string }[]> {
    const lines = await this.gtfsDb.getStopLines(stopId);
    return lines.sort(
      (a, b) =>
        routeTypePriority(a.mode, b.mode) || a.name.localeCompare(b.name),
    );
  }

  /**
   * Arrêts à proximité, les plus proches d'abord. Là où ils sont espacés, on
   * regarde plus loin plutôt que de répondre qu'il n'y a rien.
   */
  async findStopsNearby(
    lat: number,
    lon: number,
    radiusKm = 0.5,
    limit = 8,
  ): Promise<GtfsStop[]> {
    if (!inRegion(lat, lon)) return [];
    const stops = await this.stopsWithin(lat, lon, radiusKm, limit);
    return stops.length > 0 || radiusKm >= WIDE_RADIUS_KM
      ? stops
      : this.stopsWithin(lat, lon, WIDE_RADIUS_KM, limit);
  }

  private async stopsWithin(
    lat: number,
    lon: number,
    radiusKm: number,
    limit: number,
  ): Promise<GtfsStop[]> {
    // Bbox carrée autour du point (le filtre haversine circulaire final est en Node).
    const latDeg = radiusKm / 111;
    const lonDeg = radiusKm / (111 * Math.cos((lat * Math.PI) / 180));
    const candidates = await this.gtfsDb.findStopsNearbyBbox(
      lat - latDeg,
      lat + latDeg,
      lon - lonDeg,
      lon + lonDeg,
    );

    // 1. Quais embarquables (location_type=0) dans le rayon, par distance.
    //    On ignore les stations parentes (1) et les entrées/sorties (2) qui
    //    n'ont aucun stop_time et saturent inutilement le limit.
    const nearbyPlatforms: { stop: GtfsStop; distance: number }[] = [];
    for (const stop of candidates) {
      if (stop.location_type !== 0) continue;
      const distance = this.haversineKm(lat, lon, stop.stop_lat, stop.stop_lon);
      if (distance <= radiusKm) nearbyPlatforms.push({ stop, distance });
    }
    nearbyPlatforms.sort((a, b) => a.distance - b.distance);

    // 2. Expansion par gare : pour chaque station parente représentée dans le
    //    rayon, exposer TOUS ses quais (métro/RER/bus) — sinon le limit coupe
    //    les quais d'une ligne dont le quai est au-delà des N plus proches.
    //    Ex : à Gare du Nord, le quai métro 4 (IDFM:22149) est noyé sous les
    //    entrées/alias sans stop_times ; sans expansion, RAPTOR ne voit que le
    //    bus. L'expansion garantit que toutes les lignes de la gare snapée
    //    sont interrogées.
    const parentIds = new Set<string>();
    for (const p of nearbyPlatforms) {
      if (p.stop.parent_station) parentIds.add(p.stop.parent_station);
    }
    const expanded = await this.gtfsDb.findPlatformsByParentStations([
      ...parentIds,
    ]);

    // 3. Union : quais expandés + quais standalone (bus de rue sans parent).
    const result = new Map<string, GtfsStop>();
    for (const p of nearbyPlatforms) {
      if (!p.stop.parent_station) result.set(p.stop.stop_id, p.stop);
    }
    for (const s of expanded) result.set(s.stop_id, s);

    // 4. Tri par distance au point demandé, puis limite.
    const all = [...result.values()].map((stop) => ({
      stop,
      distance: this.haversineKm(lat, lon, stop.stop_lat, stop.stop_lon),
    }));
    all.sort((a, b) => a.distance - b.distance);
    return all.slice(0, limit).map((r) => r.stop);
  }

  /** Lignes desservant chaque arrêt (distinct sur route). */
  async getRoutesForStops(
    stopIds: string[],
  ): Promise<Map<string, GtfsRoute[]>> {
    return this.gtfsDb.getRoutesForStops(stopIds);
  }

  /**
   * Prochains départs pour aujourd'hui, filtrés par services actifs
   * (service_id valide aujourd'hui), dédoublonnés par (ligne + headsign).
   */
  async getStopDepartures(
    stopId: string,
    date: Date,
    limit = 5,
  ): Promise<
    Array<{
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
    }>
  > {
    const deps = (
      await Promise.all(
        this.serviceDays(date).map(async ({ day, seconds }) =>
          this.gtfsDb.getStopDepartures(
            stopId,
            seconds,
            [...(await this.getActiveServiceIds(day))],
            limit,
          ),
        ),
      )
    )
      .flat()
      .sort((a, b) => a.waitMinutes - b.waitMinutes);

    // Trois passages par direction : l'attente suivante compte autant que
    // la première quand on s'apprête à rater un métro.
    const kept = new Map<string, number>();
    return deps
      .filter((dep) => {
        const key = `${dep.lineName}|${dep.headsign}`;
        const count = (kept.get(key) ?? 0) + 1;
        kept.set(key, count);
        return count <= 3;
      })
      .slice(0, limit);
  }

  /** Dernier passage de la journée, par ligne et direction. */
  async getLastDepartures(
    stopId: string,
    date: Date,
  ): Promise<
    Array<{ lineName: string; headsign: string; departureTime: string }>
  > {
    // Entre minuit et 4 h, « ce soir » désigne encore la journée d'hier.
    const [{ day }] = this.serviceDays(date).slice(-1);
    return this.gtfsDb.getLastDepartures(stopId, [
      ...(await this.getActiveServiceIds(day)),
    ]);
  }

  /**
   * Journées de service à consulter. Un métro de 0 h 40 appartient à la veille
   * et s'y note 24:40 : sans elle, les derniers départs disparaissaient.
   */
  private serviceDays(date: Date): Array<{ day: Date; seconds: number }> {
    const seconds = this.timeToSeconds(this.formatTime(date));
    const days = [{ day: date, seconds }];
    if (date.getHours() < 4) {
      const yesterday = new Date(date);
      yesterday.setDate(yesterday.getDate() - 1);
      days.push({ day: yesterday, seconds: seconds + 86_400 });
    }
    return days;
  }

  /**
   * Services actifs pour une date (calendrier + exceptions).
   * Fuseau Europe/Paris : les GTFS IDFM (calendar + calendar_dates) sont en
   * heure locale Paris. `date.getDay()` / `toISOString()` dépendent du TZ du
   * conteneur (UTC par défaut en Docker) → décalage +1h/+2h qui faisait filtrer
   * les services actifs sur le mauvais jour (surtout nuit / petit matin).
   */
  async getActiveServiceIds(date: Date): Promise<Set<string>> {
    const p = this.parisParts(date);
    return this.gtfsDb.getActiveServiceIds(p.dateNum, p.dow, p.ymdCompact);
  }

  /**
   * Lazy-load des points d'une shape depuis shapes.txt sur disque.
   * Évite de charger 126 MB de shapes en mémoire au démarrage.
   */
  async getShapeById(shapeId: string): Promise<GtfsShape[]> {
    if (this.shapeCache.has(shapeId)) {
      // LRU : marquer comme récemment utilisé (déplacer en fin de Map)
      const cached = this.shapeCache.get(shapeId)!;
      this.shapeCache.delete(shapeId);
      this.shapeCache.set(shapeId, cached);
      return cached;
    }

    const shapesPath = path.join(this.dataDir, 'extracted', 'shapes.txt');
    if (!fs.existsSync(shapesPath)) {
      return [];
    }

    const points: GtfsShape[] = [];
    const rl = readline.createInterface({
      input: fs.createReadStream(shapesPath),
    });
    let headers: string[] | null = null;

    for await (const line of rl) {
      if (!line.trim()) continue;
      const cols = line.split(',');
      if (!headers) {
        headers = cols;
        continue;
      }
      const get = (name: string) =>
        cols[headers!.indexOf(name)]?.replace(/^"|"$/g, '') || '';
      if (get('shape_id') !== shapeId) continue;
      points.push({
        shape_id: shapeId,
        shape_pt_lat: parseFloat(get('shape_pt_lat')),
        shape_pt_lon: parseFloat(get('shape_pt_lon')),
        shape_pt_sequence: parseInt(get('shape_pt_sequence'), 10),
        shape_dist_traveled: get('shape_dist_traveled')
          ? parseFloat(get('shape_dist_traveled'))
          : undefined,
      });
    }

    points.sort((a, b) => a.shape_pt_sequence - b.shape_pt_sequence);
    this.shapeCache.set(shapeId, points);
    // LRU : éviction de l'entrée la plus ancienne si la borne est dépassée
    if (this.shapeCache.size > this.SHAPE_CACHE_MAX) {
      const oldest = this.shapeCache.keys().next().value as string | undefined;
      if (oldest !== undefined) this.shapeCache.delete(oldest);
    }
    this.logger.log(`Lazy-loaded shape ${shapeId}: ${points.length} points`);
    return points;
  }

  // ─── Utilitaires ─────────────────────────────────────────────────────

  /**
   * Normalise une chaîne pour la recherche : minuscules + retrait des
   * diacritiques (accents) + collapsage des espaces multiples.
   * « Châtelet » → « chatelet », « Café  de la  Mairie » → « cafe de la mairie ».
   * Permet à un utilisateur tapant sans accent de matcher les noms GTFS accentués.
   */
  private normalizeForSearch(value: string): string {
    // NFD détache les accents, retirés avec les tirets et les apostrophes :
    // « st germain en laye » trouve « Saint-Germain-en-Laye ».
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\bst\b/g, 'saint')
      .replace(/\bste\b/g, 'sainte');
  }

  /**
   * Composantes date/heure en fuseau Europe/Paris, indépendamment du TZ du
   * conteneur (Docker = UTC par défaut). Les GTFS IDFM sont en heure Paris
   * (agency_timezone) : sans cet alignement, le "maintenant" utilisé pour
   * filtrer les départs (departure_seconds >= nowSeconds) et les services
   * actifs (calendar day-of-week + calendar_dates) est décalé de +1h (hiver)
   * / +2h (été) → départs et itinéraires faux, surtout en soirée / au petit
   * matin. Utilise Intl.DateTimeFormat (TZ explicite) plutôt que getHours()/
   * getDay() (TZ conteneur) ou toISOString() (toujours UTC).
   */
  private parisParts(date: Date): {
    ymdCompact: string; // YYYYMMDD — calendar_dates.date + calendar start/end
    dateNum: number; // parseInt(ymdCompact)
    dow: number; // 0=dimanche … 6=samedi (convention JS getDay)
    hhmmss: string; // HH:MM:SS Paris
    seconds: number; // secondes depuis minuit Paris (0–86399)
  } {
    const ymd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date); // en-CA → "2026-07-06"
    const ymdCompact = ymd.replace(/-/g, '');
    // Jour de la semaine Paris insensible au TZ conteneur.
    const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Paris',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date); // en-GB → "10:48:18"
    const parts = time.split(':').map(Number);
    let h = parts[0] ?? 0;
    const m = parts[1] ?? 0;
    const s = parts[2] ?? 0;
    if (h === 24) h = 0; // certains moteurs renvoient "24" à minuit (hour12:false)
    const hhmmss = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s || 0).padStart(2, '0')}`;
    const seconds = (h || 0) * 3600 + (m || 0) * 60 + (s || 0);
    return {
      ymdCompact,
      dateNum: parseInt(ymdCompact, 10),
      dow,
      hhmmss,
      seconds,
    };
  }

  /** Jour (« 20261231 ») et secondes depuis minuit, à l'heure de Paris. */
  parisClock(date: Date): { day: string; seconds: number } {
    const { ymdCompact, seconds } = this.parisParts(date);
    return { day: ymdCompact, seconds };
  }

  /** Format a date as HH:MM:SS en fuseau Europe/Paris (cf. parisParts). */
  private formatTime(date: Date): string {
    return this.parisParts(date).hhmmss;
  }

  /** Distance haversine entre deux points GPS (en km). */
  private haversineKm(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const R = 6371; // Rayon de la Terre en km
    const dLat = this.toRad(lat2 - lat1);
    const dLon = this.toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(this.toRad(lat1)) *
        Math.cos(this.toRad(lat2)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  private toRad(deg: number): number {
    return (deg * Math.PI) / 180;
  }

  /** Convertit un temps GTFS "HH:MM:SS" en secondes depuis minuit. */
  private timeToSeconds(time: string): number {
    const parts = time.split(':').map(Number);
    return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
  }
}

/**
 * Priorité d'affichage des modes GTFS (route_type) : on met en avant les
 * modes lourds (train/RER > métro > tram > bus) pour qu'un arrêt multimodal
 * comme Châtelet soit présenté d'abord comme « train / métro » plutôt que « bus ».
 * Retourne <0 si a prioritaire, >0 si b, 0 si égal.
 */
const ROUTE_TYPE_PRIORITY: Record<number, number> = {
  2: 0, // Rail (RER / Transilien / train)
  1: 1, // Subway / Métro
  0: 2, // Tram
  3: 3, // Bus
  4: 4, // Ferry
  7: 5, // Funiculaire
  6: 6, // Gondola
  5: 7, // Cable car / Trolleybus
};

/** Tri des modes (train > métro > tram > bus > autres). */
export function routeTypePriority(a: number, b: number): number {
  const pa = ROUTE_TYPE_PRIORITY[a] ?? 99;
  const pb = ROUTE_TYPE_PRIORITY[b] ?? 99;
  return pa - pb;
}

/** Libellé français d'un route_type GTFS (aligné sur journey.service.getModeName). */
export function routeTypeLabel(routeType: number): string {
  switch (routeType) {
    case 0:
      return 'Tramway';
    case 1:
      return 'Métro';
    case 2:
      return 'Train';
    case 3:
      return 'Bus';
    case 4:
      return 'Navette fluviale';
    case 5:
      return 'Trolleybus';
    case 6:
      return 'Téléphérique';
    case 7:
      return 'Funiculaire';
    default:
      return 'Transport';
  }
}

/**
 * Clé de mode (anglaise, lower-case) d'un route_type GTFS — utilisée pour
 * choisir l'icône côté frontend (ex: getStopIcon). 'stop' par défaut.
 */
export function modeKey(routeType: number | undefined): string {
  switch (routeType) {
    case 0:
      return 'tram';
    case 1:
      return 'metro';
    case 2:
      return 'train';
    case 3:
      return 'bus';
    case 4:
      return 'ferry';
    default:
      return 'stop';
  }
}
