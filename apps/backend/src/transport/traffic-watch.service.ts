import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { GtfsRtService } from './gtfs-rt.service';
import { NavitiaService } from './navitia.service';

/**
 * Surveille le réseau pour prévenir les abonnés, même si personne n'ouvre
 * l'application. Toutes les 10 minutes de 5 h à 1 h : au plus 126 appels par
 * jour, sur les 1 000 autorisés.
 */
@Injectable()
export class TrafficWatchService {
  private readonly logger = new Logger(TrafficWatchService.name);

  constructor(
    private readonly navitia: NavitiaService,
    private readonly gtfsRt: GtfsRtService,
  ) {}

  @Cron('0 */10 0,5-23 * * *', { timeZone: 'Europe/Paris' })
  async refresh(): Promise<void> {
    if (!this.navitia.isAvailable()) return;
    try {
      this.gtfsRt.emitNewAlerts(await this.navitia.getAlerts());
    } catch (error) {
      this.logger.warn(
        `Traffic refresh failed: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
}
