import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, IsNull, MoreThan, Not } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Favorite } from '../favorites/favorite.entity';
import { co2SavedBy } from '../favorites/favorites.service';
import { History } from '../favorites/history.entity';
import { User } from '../auth/user.entity';
import { DepartureReminderEvent, WeeklyDigestEvent } from './events';

const MINUTE_MS = 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * MINUTE_MS;

/**
 * Cron jobs orchestrant les notifications planifiées.
 *
 * - Toutes les 5 min : un rappel par trajet favori, 15 à 20 min avant le départ.
 * - Tous les lundis à 8h : récap hebdomadaire personnalisé.
 */
@Injectable()
export class NotificationsSchedulerService {
  private readonly logger = new Logger(NotificationsSchedulerService.name);

  constructor(
    @InjectRepository(Favorite)
    private readonly favoriteRepo: Repository<Favorite>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(History)
    private readonly historyRepo: Repository<History>,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  /**
   * Rappels de départ pour les trajets favoris.
   * Utilise le champ `departureTime` du favori quand il est renseigné ;
   * sinon ignore le favori (on ne notifie pas sur une estimation).
   *
   * La fenêtre dure autant que l'intervalle entre deux passages : plus large,
   * elle enverrait plusieurs rappels pour le même départ.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sendDepartureReminders(): Promise<void> {
    const thisMinute = Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
    const windowStart = new Date(thisMinute + 15 * MINUTE_MS);
    const windowEnd = new Date(thisMinute + 20 * MINUTE_MS);

    const favoriteJourneys = await this.favoriteRepo.find({
      where: { type: 'journey', departureTime: Not(IsNull()) },
    });

    const emitted = new Set<string>();
    for (const fav of favoriteJourneys) {
      const departure = fav.departureTime;
      if (!departure) continue;
      if (departure < windowStart || departure >= windowEnd) continue;

      const dedupKey = `${fav.userId}|${fav.id}|${departure.toISOString().slice(0, 16)}`;
      if (emitted.has(dedupKey)) continue;
      emitted.add(dedupKey);

      this.eventEmitter.emit(
        'departure.reminder',
        new DepartureReminderEvent(
          fav.userId,
          fav.id,
          fav.mode,
          fav.from || 'Départ',
          fav.to || 'Arrivée',
          departure.toISOString(),
        ),
      );
    }

    if (emitted.size > 0) {
      this.logger.log(`Scheduled ${emitted.size} departure reminders`);
    }
  }

  /**
   * Récap du lundi, seulement pour qui a voyagé dans la semaine : un message
   * sans contenu, envoyé à tous, n'apprend rien à personne.
   */
  @Cron('0 8 * * 1', { timeZone: 'Europe/Paris' })
  async sendWeeklyDigests(): Promise<void> {
    const trips = await this.historyRepo.find({
      where: { tripDate: MoreThan(new Date(Date.now() - WEEK_MS)) },
    });
    if (trips.length === 0) return;

    const users = await this.userRepo.find({
      where: {
        id: In([...new Set(trips.map((trip) => trip.userId))]),
        notificationsEnabled: true,
      },
      select: ['id'],
    });
    for (const user of users) {
      const own = trips.filter((trip) => trip.userId === user.id);
      this.eventEmitter.emit(
        'weekly.digest',
        new WeeklyDigestEvent(
          user.id,
          own.length,
          own.reduce((sum, trip) => sum + co2SavedBy(trip), 0),
        ),
      );
    }

    this.logger.log(`Scheduled ${users.length} weekly digests`);
  }
}
