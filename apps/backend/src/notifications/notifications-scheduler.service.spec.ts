import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Repository } from 'typeorm';
import { NotificationsSchedulerService } from './notifications-scheduler.service';
import { Favorite } from '../favorites/favorite.entity';
import { History } from '../favorites/history.entity';
import { User } from '../auth/user.entity';
import { DepartureReminderEvent, WeeklyDigestEvent } from './events';

describe('NotificationsSchedulerService', () => {
  let service: NotificationsSchedulerService;
  let favoriteRepo: Repository<Favorite>;
  let userRepo: Repository<User>;
  let historyRepo: Repository<History>;
  let eventEmitter: EventEmitter2;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsSchedulerService,
        {
          provide: getRepositoryToken(Favorite),
          useValue: {
            find: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: getRepositoryToken(User),
          useValue: {
            find: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: getRepositoryToken(History),
          useValue: { find: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: EventEmitter2,
          useValue: {
            emit: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<NotificationsSchedulerService>(
      NotificationsSchedulerService,
    );
    favoriteRepo = module.get<Repository<Favorite>>(
      getRepositoryToken(Favorite),
    );
    userRepo = module.get<Repository<User>>(getRepositoryToken(User));
    historyRepo = module.get(getRepositoryToken(History));
    eventEmitter = module.get<EventEmitter2>(EventEmitter2);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('sendDepartureReminders', () => {
    it('emits a reminder for each journey favorite in the 15-20 min window', async () => {
      // départ dans 17 min.
      const departureTime = new Date(Date.now() + 17 * 60 * 1000);
      (favoriteRepo.find as jest.Mock).mockResolvedValue([
        {
          userId: 'user-1',
          id: 'fav-1',
          mode: 'M1',
          type: 'journey',
          from: 'A',
          to: 'B',
          departureTime,
        },
        {
          userId: 'user-2',
          id: 'fav-2',
          mode: 'RER A',
          type: 'journey',
          from: 'C',
          to: 'D',
          departureTime,
        },
      ]);

      await service.sendDepartureReminders();

      expect(eventEmitter.emit).toHaveBeenCalledTimes(2);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        'departure.reminder',
        expect.any(DepartureReminderEvent),
      );
    });

    it('skips journey favorites outside the reminder window', async () => {
      // départ dans 1h => hors fenêtre 15-20 min
      const departureTime = new Date(Date.now() + 60 * 60 * 1000);
      (favoriteRepo.find as jest.Mock).mockResolvedValue([
        {
          userId: 'user-1',
          id: 'fav-1',
          mode: 'M1',
          type: 'journey',
          from: 'A',
          to: 'B',
          departureTime,
        },
      ]);

      await service.sendDepartureReminders();

      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('does not duplicate reminders for the same favorite and minute', async () => {
      const departureTime = new Date(Date.now() + 17 * 60 * 1000);
      (favoriteRepo.find as jest.Mock).mockResolvedValue([
        {
          userId: 'user-1',
          id: 'fav-1',
          mode: 'M1',
          type: 'journey',
          from: 'A',
          to: 'B',
          departureTime,
        },
        {
          userId: 'user-1',
          id: 'fav-1',
          mode: 'M1',
          type: 'journey',
          from: 'A',
          to: 'B',
          departureTime,
        },
      ]);

      await service.sendDepartureReminders();

      expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
    });

    it('reminds once per departure, whatever its minute', async () => {
      const start = Date.parse('2027-01-04T07:00:00.000Z');
      (favoriteRepo.find as jest.Mock).mockResolvedValue(
        Array.from({ length: 30 }, (_, i) => ({
          userId: 'user-1',
          id: `fav-${i}`,
          mode: 'H',
          type: 'journey',
          from: 'A',
          to: 'B',
          departureTime: new Date(start + (30 * 60 + i * 61) * 1000),
        })),
      );

      jest.useFakeTimers();
      for (let pass = 0; pass <= 12; pass++) {
        // Le planificateur se réveille quelques millisecondes après l'heure.
        jest.setSystemTime(start + pass * 5 * 60 * 1000 + (pass % 3) * 40);
        await service.sendDepartureReminders();
      }
      jest.useRealTimers();

      const reminded = (eventEmitter.emit as jest.Mock).mock.calls.map(
        ([, event]: [string, DepartureReminderEvent]) => event.journeyId,
      );
      expect(reminded).toHaveLength(30);
      expect(new Set(reminded).size).toBe(30);
    });
  });

  describe('sendWeeklyDigests', () => {
    const trip = (userId: string) => ({
      userId,
      co2: 100,
      originLat: 48.83,
      originLon: 2.37,
      destLat: 48.89,
      destLon: 2.23,
    });

    it('compte les trajets et le CO₂ de chacun', async () => {
      (historyRepo.find as jest.Mock).mockResolvedValue([
        trip('user-1'),
        trip('user-1'),
        trip('user-2'),
      ]);
      (userRepo.find as jest.Mock).mockResolvedValue([
        { id: 'user-1' },
        { id: 'user-2' },
      ]);

      await service.sendWeeklyDigests();

      const digests = (eventEmitter.emit as jest.Mock).mock.calls.map(
        ([, event]) => event as WeeklyDigestEvent,
      );
      expect(digests.map((d) => [d.userId, d.trips])).toEqual([
        ['user-1', 2],
        ['user-2', 1],
      ]);
      expect(digests[0].co2Saved).toBeCloseTo(digests[1].co2Saved * 2);
      expect(digests[1].co2Saved).toBeGreaterThan(1000);
    });

    it("n'écrit à personne sans trajet dans la semaine", async () => {
      await service.sendWeeklyDigests();
      expect(userRepo.find).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });
  });
});
