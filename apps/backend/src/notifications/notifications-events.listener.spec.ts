import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NotificationsEventsListener } from './notifications-events.listener';
import { PushService } from './push.service';
import { Notification } from './notification.entity';
import { User } from '../auth/user.entity';
import { Favorite } from '../favorites/favorite.entity';
import {
  AlertsUpdatedEvent,
  type AlertInfo,
  BroadcastNotificationEvent,
  DepartureReminderEvent,
  WeeklyDigestEvent,
} from './events';

describe('NotificationsEventsListener', () => {
  let listener: NotificationsEventsListener;
  let userRepo: Repository<User>;
  let notifRepo: Repository<Notification>;
  let favoriteRepo: Repository<Favorite>;
  let pushService: PushService;

  const users = [{ id: 'user-1' }, { id: 'user-2' }] as User[];

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsEventsListener,
        {
          provide: getRepositoryToken(User),
          useValue: {
            find: jest.fn().mockResolvedValue(users),
            findOne: jest.fn().mockImplementation((options: any) => {
              const id = options?.where?.id;
              return Promise.resolve(users.find((u) => u.id === id) ?? null);
            }),
          },
        },
        {
          provide: getRepositoryToken(Notification),
          useValue: {
            find: jest.fn().mockResolvedValue([]),
            create: jest
              .fn()
              .mockImplementation((data) => data as Notification),
            save: jest
              .fn()
              .mockImplementation((data) =>
                Array.isArray(data) ? data : [data],
              ),
          },
        },
        {
          provide: getRepositoryToken(Favorite),
          useValue: {
            find: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: PushService,
          useValue: {
            sendToUser: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    listener = module.get<NotificationsEventsListener>(
      NotificationsEventsListener,
    );
    userRepo = module.get<Repository<User>>(getRepositoryToken(User));
    notifRepo = module.get<Repository<Notification>>(
      getRepositoryToken(Notification),
    );
    favoriteRepo = module.get<Repository<Favorite>>(
      getRepositoryToken(Favorite),
    );
    pushService = module.get<PushService>(PushService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(listener).toBeDefined();
  });

  describe('handleAlertsUpdated', () => {
    const alert = (over: Partial<AlertInfo> = {}): AlertInfo => ({
      id: 'alert-a',
      headerText: 'Interruption Antony ↔ Le Guichet',
      descriptionText: 'Trafic interrompu',
      severity: 'severe',
      affectedRoutes: ['RER B'],
      affectedLines: [
        {
          name: 'RER B',
          mode: 'rer',
          code: 'B',
          lineId: 'line:IDFM:C01743',
        },
      ],
      activePeriod: [],
      ...over,
    });
    const m14 = alert({
      id: 'alert-14',
      headerText: 'Trafic ralenti',
      affectedRoutes: ['Métro 14'],
      affectedLines: [{ name: 'Métro 14', mode: 'metro', code: '14' }],
    });
    const favorites = (list: Partial<Favorite>[]) =>
      (favoriteRepo.find as jest.Mock).mockResolvedValue(list);
    const run = (...alerts: AlertInfo[]) =>
      listener.handleAlertsUpdated(new AlertsUpdatedEvent(alerts));

    it('ne prévient chacun que pour ses propres lignes', async () => {
      favorites([
        { userId: 'user-1', type: 'line', lineId: 'C01743', mode: 'B' },
        { userId: 'user-2', type: 'journey', mode: 'Métro 14 + RER A' },
      ]);
      await run(alert(), m14);

      expect(pushService.sendToUser).toHaveBeenCalledTimes(2);
      expect(pushService.sendToUser).toHaveBeenCalledWith('user-1', {
        title: 'Perturbation — RER B',
        body: 'Trafic interrompu',
        actionUrl: '/lines/C01743',
      });
      expect(pushService.sendToUser).toHaveBeenCalledWith(
        'user-2',
        expect.objectContaining({ title: 'Perturbation — Métro 14' }),
      );
      expect(notifRepo.create).toHaveBeenCalledTimes(2);
    });

    it('regroupe plusieurs lignes dans un seul push', async () => {
      favorites([
        { userId: 'user-1', type: 'journey', mode: 'RER B + Métro 14' },
      ]);
      await run(alert(), m14);
      expect(pushService.sendToUser).toHaveBeenCalledTimes(1);
      expect(pushService.sendToUser).toHaveBeenCalledWith('user-1', {
        title: 'Perturbations sur 2 de vos lignes',
        body: 'RER B · Métro 14',
        actionUrl: '/alerts',
      });
    });

    it('ne confond pas la ligne 1 et la ligne 14', async () => {
      favorites([{ userId: 'user-1', type: 'journey', mode: 'Métro 1' }]);
      await run(m14);
      expect(pushService.sendToUser).not.toHaveBeenCalled();
    });

    it('ne dérange pas pour une simple information ou une perturbation à venir', async () => {
      favorites([
        { userId: 'user-1', type: 'line', lineId: 'C01743', mode: 'B' },
      ]);
      await run(alert({ severity: 'info' }), alert({ active: false }));
      expect(notifRepo.create).not.toHaveBeenCalled();
    });

    it('ne répète jamais une perturbation déjà signalée', async () => {
      favorites([
        { userId: 'user-1', type: 'line', lineId: 'C01743', mode: 'B' },
      ]);
      (notifRepo.find as jest.Mock).mockResolvedValue([
        { externalAlertId: 'alert-a' },
      ]);
      await run(alert());
      expect(notifRepo.save).not.toHaveBeenCalled();
      expect(pushService.sendToUser).not.toHaveBeenCalled();
    });

    it('respecte le refus des notifications', async () => {
      favorites([
        { userId: 'user-1', type: 'line', lineId: 'C01743', mode: 'B' },
      ]);
      (userRepo.find as jest.Mock).mockResolvedValue([]);
      await run(alert());
      expect(pushService.sendToUser).not.toHaveBeenCalled();
    });
  });
  describe('handleBroadcast', () => {
    it('creates notifications and pushes for admin broadcast', async () => {
      const event = new BroadcastNotificationEvent(
        'Maintenance',
        'Service indisponible ce soir',
        'system',
      );

      await listener.handleBroadcast(event);

      expect(notifRepo.create).toHaveBeenCalledTimes(2);
      expect(notifRepo.save).toHaveBeenCalled();
      expect(pushService.sendToUser).toHaveBeenCalledTimes(2);
      expect(pushService.sendToUser).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({
          title: 'Maintenance',
          body: 'Service indisponible ce soir',
          actionUrl: '/notifications',
        }),
      );
    });
  });

  describe('handleDepartureReminder', () => {
    it('persists notification and pushes when user enabled', async () => {
      const event = new DepartureReminderEvent(
        'user-1',
        'fav-1',
        'M1',
        'A',
        'B',
        new Date().toISOString(),
      );

      await listener.handleDepartureReminder(event);

      expect(notifRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          type: 'favorite_alert',
          actionUrl: '/favorites',
        }),
      );
      expect(pushService.sendToUser).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ title: 'Départ dans 15 min' }),
      );
    });

    it('does nothing when user has disabled notifications', async () => {
      (userRepo.findOne as jest.Mock).mockResolvedValue(null);

      const event = new DepartureReminderEvent(
        'user-1',
        'fav-1',
        'M1',
        'A',
        'B',
        new Date().toISOString(),
      );

      await listener.handleDepartureReminder(event);

      expect(notifRepo.create).not.toHaveBeenCalled();
      expect(pushService.sendToUser).not.toHaveBeenCalled();
    });
  });

  describe('handleWeeklyDigest', () => {
    it('persists weekly digest and pushes to enabled user', async () => {
      const event = new WeeklyDigestEvent('user-1', 3, 2100);

      await listener.handleWeeklyDigest(event);

      expect(notifRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          type: 'info',
          actionUrl: '/profile',
        }),
      );
      expect(pushService.sendToUser).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({
          title: 'Votre semaine : 3 trajets',
          body: '2,1 kg de CO₂ évités par rapport à la voiture.',
        }),
      );
    });

    it('does nothing when user has disabled notifications', async () => {
      (userRepo.findOne as jest.Mock).mockResolvedValue(null);

      const event = new WeeklyDigestEvent('user-1', 3, 2100);

      await listener.handleWeeklyDigest(event);

      expect(notifRepo.create).not.toHaveBeenCalled();
      expect(pushService.sendToUser).not.toHaveBeenCalled();
    });
  });
});
