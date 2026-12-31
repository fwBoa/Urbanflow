import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { GtfsDbService } from './gtfs-db.service';
import { GtfsParserService } from './gtfs-parser.service';
import { Timetable } from './timetable';

/** Journées gardées : hier, pour les trains de nuit, aujourd'hui et demain. */
const MAX_DAYS = 3;

/**
 * Horaires du jour en mémoire. Ils servent les aperçus de favoris et prennent
 * le relais de PRIM quand son quota est atteint.
 */
@Injectable()
export class TimetableService implements OnApplicationBootstrap {
  private readonly logger = new Logger(TimetableService.name);
  private readonly days = new Map<string, Promise<Timetable>>();
  private version = -1;

  constructor(
    private readonly gtfsParser: GtfsParserService,
    private readonly gtfsDb: GtfsDbService,
  ) {}

  onApplicationBootstrap(): void {
    void this.prepare();
  }

  /** Prêt avant le premier visiteur : au démarrage, à minuit, au rechargement. */
  @Cron('*/20 * * * * *')
  async prepare(): Promise<void> {
    if (!(await this.gtfsParser.isLoaded())) return;
    await this.forDay(new Date()).catch(() => undefined);
  }

  async forDay(date: Date): Promise<Timetable> {
    if (this.version !== this.gtfsDb.version) {
      this.days.clear();
      this.version = this.gtfsDb.version;
    }
    const { day } = this.gtfsParser.parisClock(date);
    const known = this.days.get(day);
    if (known) return known;

    const loading = this.load(date, day);
    this.days.set(day, loading);
    if (this.days.size > MAX_DAYS) {
      this.days.delete([...this.days.keys()].sort()[0]);
    }
    // Un échec ne doit pas rester en mémoire : on réessaiera.
    loading.catch((error: Error) => {
      this.days.delete(day);
      this.logger.warn(`Horaires du ${day} indisponibles : ${error.message}`);
    });
    return loading;
  }

  private async load(date: Date, day: string): Promise<Timetable> {
    const started = Date.now();
    const services = await this.gtfsParser.getActiveServiceIds(date);
    const timetable = new Timetable(
      await this.gtfsDb.getBoardableStops(),
      await this.gtfsDb.getTimetableRoutes(),
      await this.gtfsDb.getTransferTimes(),
    );
    await this.gtfsDb.eachTrip([...services], (trip) =>
      timetable.addTrip(
        trip.routeId,
        trip.headsign,
        trip.accessible,
        trip.calls,
      ),
    );
    timetable.finish();
    this.logger.log(
      `Horaires du ${day} en mémoire : ${timetable.tripCount} courses en ${Date.now() - started} ms.`,
    );
    return timetable;
  }
}
