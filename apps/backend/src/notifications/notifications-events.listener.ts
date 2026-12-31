import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { User } from '../auth/user.entity';
import { Favorite } from '../favorites/favorite.entity';
import { Notification } from './notification.entity';
import { PushService } from './push.service';
import {
  AlertsUpdatedEvent,
  AlertInfo,
  BroadcastNotificationEvent,
  DepartureReminderEvent,
  WeeklyDigestEvent,
  BadgeUnlockedEvent,
} from './events';

function formatCo2(grams: number): string {
  return grams >= 1000
    ? `${(grams / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} kg`
    : `${Math.round(grams)} g`;
}

/**
 * Consommateur d'événements métier pour les notifications.
 *
 * Pour `alerts.updated` (GTFS-RT) :
 *  1. Filtre les utilisateurs cibles : notifications activées ET favori sur
 *     une ligne affectée par l'alerte.
 *  2. Persiste une notification in-app par utilisateur concerné (dédoublonnage
 *     via `externalAlertId` sur 24 h).
 *  3. Envoie une notification push asynchrone aux utilisateurs cibles.
 *
 * Pour `broadcast.notification` (admin) : notifie tous les utilisateurs abonnés.
 *
 * Cette approche événementielle découple le polling GTFS-RT du push et
 * permet de traiter les envois en arrière-plan sans bloquer la requête
 * HTTP initiale.
 */
@Injectable()
export class NotificationsEventsListener {
  private readonly logger = new Logger(NotificationsEventsListener.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Notification)
    private readonly notifRepo: Repository<Notification>,
    @InjectRepository(Favorite)
    private readonly favoriteRepo: Repository<Favorite>,
    private readonly pushService: PushService,
  ) {}

  @OnEvent('alerts.updated', { async: true })
  async handleAlertsUpdated({ alerts }: AlertsUpdatedEvent): Promise<void> {
    if (alerts.length === 0) return;

    // Seules les vraies perturbations en cours méritent une interruption.
    const relevant = alerts.filter(
      (a) => a.active !== false && a.severity !== 'info',
    );
    const favorites = await this.favoriteRepo.find();
    const matches = favorites
      .map((favorite) => ({
        favorite,
        alerts: relevant.filter((alert) => this.concerns(alert, favorite)),
      }))
      .filter((match) => match.alerts.length > 0);
    if (matches.length === 0) return;

    const users = await this.userRepo.find({
      where: {
        id: In([...new Set(matches.map((m) => m.favorite.userId))]),
        notificationsEnabled: true,
      },
      select: ['id'],
    });

    let created = 0;
    for (const user of users) {
      const own = matches.filter((m) => m.favorite.userId === user.id);
      const candidates = [...new Set(own.flatMap((m) => m.alerts))];
      const known = await this.notifRepo.find({
        where: {
          userId: user.id,
          externalAlertId: In(candidates.map((a) => a.id)),
        },
        select: ['externalAlertId'],
      });
      const knownIds = new Set(known.map((n) => n.externalAlertId));
      const fresh = candidates.filter((a) => !knownIds.has(a.id));
      if (fresh.length === 0) continue;

      await this.notifRepo.save(
        fresh.map((alert) =>
          this.notifRepo.create({
            userId: user.id,
            type: this.alertType(alert),
            title: alert.headerText,
            message: alert.descriptionText || alert.headerText,
            relatedLine: this.lineName(alert),
            actionUrl: this.lineUrl(alert),
            externalAlertId: alert.id,
            isRead: false,
          }),
        ),
      );
      created += fresh.length;

      const lines = [...new Set(fresh.map((a) => this.lineName(a)))].filter(
        (name): name is string => Boolean(name),
      );
      await this.pushService.sendToUser(user.id, {
        title:
          lines.length > 1
            ? `Perturbations sur ${lines.length} de vos lignes`
            : `Perturbation — ${lines[0] ?? 'vos lignes'}`,
        body:
          lines.length > 1
            ? lines.slice(0, 4).join(' · ')
            : (fresh[0].descriptionText || fresh[0].headerText).slice(0, 100),
        actionUrl: fresh.length === 1 ? this.lineUrl(fresh[0]) : '/alerts',
      });
    }
    if (created > 0) {
      this.logger.log(`Created ${created} targeted alert notifications`);
    }
  }

  private lineName(alert: AlertInfo): string | null {
    return alert.affectedLines?.[0]?.name ?? alert.affectedRoutes[0] ?? null;
  }

  private lineUrl(alert: AlertInfo): string {
    const id = alert.affectedLines?.[0]?.lineId?.replace(/^line:IDFM:/i, '');
    return id ? `/lines/${id}` : '/alerts';
  }

  /** Le favori porte-t-il sur une ligne touchée par cette alerte ? */
  private concerns(
    alert: AlertInfo,
    favorite: Pick<Favorite, 'lineId' | 'mode'>,
  ): boolean {
    const bare = (id?: string | null) =>
      (id ?? '').replace(/^line:IDFM:/i, '').toUpperCase();
    const favoriteId = bare(favorite.lineId);
    const lineIds = [
      alert.lineId,
      ...(alert.affectedLines ?? []).map((l) => l.lineId),
    ].map(bare);
    if (favoriteId && lineIds.includes(favoriteId)) return true;

    // Trajets favoris : « RER A + Métro 1 ». Comparaison sur le nom entier,
    // sinon « 1 » correspondrait aussi à « 14 ».
    const normalize = (name: string) =>
      name.toLowerCase().replace('tramway', 'tram').trim();
    const names = [
      ...alert.affectedRoutes,
      ...(alert.affectedLines ?? []).map((l) => l.name),
    ].map(normalize);
    return (favorite.mode ?? '')
      .split('+')
      .some((part) => names.includes(normalize(part)));
  }

  @OnEvent('broadcast.notification', { async: true })
  async handleBroadcast({
    title,
    message,
    type,
    lineId,
  }: BroadcastNotificationEvent): Promise<void> {
    const users = await this.userRepo.find({
      where: { notificationsEnabled: true },
      select: ['id'],
    });
    if (users.length === 0) return;

    const notifications = users.map((user) =>
      this.notifRepo.create({
        userId: user.id,
        type,
        title,
        message,
        relatedLine: lineId || null,
        actionUrl: '/notifications',
        isRead: false,
      }),
    );

    await this.notifRepo.save(notifications, { chunk: 500 });

    await Promise.all(
      users.map((user) =>
        this.pushService.sendToUser(user.id, {
          title,
          body: message,
          actionUrl: '/notifications',
        }),
      ),
    );

    this.logger.log(
      `Broadcast "${title}" to ${users.length} user(s) with push`,
    );
  }

  @OnEvent('departure.reminder', { async: true })
  async handleDepartureReminder({
    userId,
    lineName,
    from,
    to,
  }: DepartureReminderEvent): Promise<void> {
    const user = await this.userRepo.findOne({
      where: { id: userId, notificationsEnabled: true },
      select: ['id'],
    });
    if (!user) return;

    const title = 'Départ dans 15 min';
    const body = `${lineName} : ${from} → ${to}`;
    // Sans coordonnées, l'adresse du trajet n'ouvrait qu'une page vide.
    const actionUrl = '/favorites';

    await this.notifRepo.save(
      this.notifRepo.create({
        userId,
        type: 'favorite_alert',
        title,
        message: body,
        actionUrl,
        isRead: false,
      }),
    );

    await this.pushService.sendToUser(userId, {
      title,
      body,
      actionUrl,
    });

    this.logger.log(`Departure reminder sent to user ${userId}`);
  }

  @OnEvent('weekly.digest', { async: true })
  async handleWeeklyDigest({
    userId,
    trips,
    co2Saved,
  }: WeeklyDigestEvent): Promise<void> {
    const user = await this.userRepo.findOne({
      where: { id: userId, notificationsEnabled: true },
      select: ['id'],
    });
    if (!user) return;

    const title = `Votre semaine : ${trips} trajet${trips > 1 ? 's' : ''}`;
    const body =
      co2Saved > 0
        ? `${formatCo2(co2Saved)} de CO₂ évités par rapport à la voiture.`
        : 'Retrouvez vos paliers dans votre profil.';
    const actionUrl = '/profile';

    await this.notifRepo.save(
      this.notifRepo.create({
        userId,
        type: 'info',
        title,
        message: body,
        actionUrl,
        isRead: false,
      }),
    );

    await this.pushService.sendToUser(userId, {
      title,
      body,
      actionUrl,
    });

    this.logger.log(`Weekly digest sent to user ${userId}`);
  }

  /**
   * Badge débloqué : notification in-app + push de célébration.
   * Émis par BadgesService après persistance du unlock — l'utilisateur
   * concerné est le seul destinataire, pas de filtre nécessaire.
   */
  @OnEvent('badge.unlocked', { async: true })
  async handleBadgeUnlocked({
    userId,
    label,
  }: BadgeUnlockedEvent): Promise<void> {
    const title = `Nouveau palier : ${label}`;
    const body = 'À retrouver dans votre profil.';
    const actionUrl = '/profile';

    await this.notifRepo.save(
      this.notifRepo.create({
        userId,
        type: 'info',
        title,
        message: body,
        actionUrl,
        isRead: false,
      }),
    );

    // Le push part même si les notifications temps réel sont désactivées :
    // un déblocage de badge est sollicité par l'usage, pas du spam.
    await this.pushService.sendToUser(userId, {
      title,
      body,
      actionUrl,
    });

    this.logger.log(`Badge unlocked notification sent to user ${userId}`);
  }

  private alertType(
    alert: AlertInfo,
  ): 'disruption' | 'delay' | 'info' | 'favorite_alert' | 'system' {
    switch (alert.severity) {
      case 'severe':
        return 'disruption';
      case 'warning':
        return 'delay';
      default:
        return 'info';
    }
  }
}
