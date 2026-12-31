import type { ConfigService } from '@nestjs/config';
import { GtfsDbService } from './gtfs-db.service';

describe('GtfsDbService.getRoutesForStops', () => {
  const row = (stop: string, line: string) => ({
    stop_id: stop,
    route_id: line,
    route_short_name: line,
    route_type: 1,
  });
  let db: GtfsDbService;
  let query: jest.SpyInstance;

  beforeEach(() => {
    db = new GtfsDbService({ get: jest.fn() } as unknown as ConfigService);
    query = jest.spyOn(db, 'query');
  });

  const names = async (ids: string[]) => {
    const routes = await db.getRoutesForStops(ids);
    return ids.map((id) => routes.get(id)?.map((r) => r.route_short_name));
  };

  it('lit tous les arrêts en une seule requête', async () => {
    query.mockResolvedValue({ rows: [row('A', '1'), row('B', '4')] });
    expect(await names(['A', 'B', 'C'])).toEqual([['1'], ['4'], []]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('ne relit que les arrêts encore inconnus', async () => {
    query.mockResolvedValueOnce({ rows: [row('A', '1')] });
    await names(['A']);
    query.mockResolvedValueOnce({ rows: [row('B', '4')] });
    expect(await names(['A', 'B'])).toEqual([['1'], ['4']]);
    expect(query.mock.calls[1][1]).toEqual([['B']]);
    await names(['A', 'B']);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('ne retient rien si les horaires changent pendant la lecture', async () => {
    query.mockImplementationOnce(() => {
      db.invalidateLoadedCache();
      return Promise.resolve({ rows: [row('A', 'ancienne')] });
    });
    expect(await names(['A'])).toEqual([['ancienne']]);
    query.mockResolvedValueOnce({ rows: [row('A', 'nouvelle')] });
    expect(await names(['A'])).toEqual([['nouvelle']]);
  });
});
