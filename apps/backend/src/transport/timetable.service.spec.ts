import type { GtfsDbService } from './gtfs-db.service';
import type { GtfsParserService } from './gtfs-parser.service';
import { TimetableService } from './timetable.service';

describe('TimetableService', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 11, n, 12));
  const setup = () => {
    const db = {
      version: 0,
      getBoardableStops: jest.fn().mockResolvedValue([]),
      getTimetableRoutes: jest.fn().mockResolvedValue([]),
      getTransferTimes: jest.fn().mockResolvedValue([]),
      eachTrip: jest.fn().mockResolvedValue(undefined),
    };
    const parser = {
      isLoaded: jest.fn().mockResolvedValue(true),
      getActiveServiceIds: jest.fn().mockResolvedValue(new Set(['s'])),
      parisClock: (date: Date) => ({
        day: date.toISOString().slice(0, 10),
        seconds: 0,
      }),
    };
    const service = new TimetableService(
      parser as unknown as GtfsParserService,
      db as unknown as GtfsDbService,
    );
    return { db, parser, service };
  };

  it('ne lit chaque journée qu’une fois, même demandée deux fois ensemble', async () => {
    const { db, service } = setup();
    await Promise.all([service.forDay(day(30)), service.forDay(day(30))]);
    await service.forDay(day(31));
    expect(db.eachTrip).toHaveBeenCalledTimes(2);
  });

  it('relit les horaires après un rechargement', async () => {
    const { db, service } = setup();
    await service.forDay(day(30));
    db.version++;
    await service.forDay(day(30));
    expect(db.eachTrip).toHaveBeenCalledTimes(2);
  });

  it('réessaie après un échec', async () => {
    const { db, service } = setup();
    db.eachTrip.mockRejectedValueOnce(new Error('base arrêtée'));
    await expect(service.forDay(day(30))).rejects.toThrow('base arrêtée');
    await expect(service.forDay(day(30))).resolves.toBeDefined();
  });

  it('attend que les horaires soient chargés pour se préparer', async () => {
    const { db, parser, service } = setup();
    parser.isLoaded.mockResolvedValueOnce(false);
    await service.prepare();
    expect(db.eachTrip).not.toHaveBeenCalled();
    await service.prepare();
    expect(db.eachTrip).toHaveBeenCalledTimes(1);
  });
});
