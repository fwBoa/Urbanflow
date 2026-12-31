import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Writable } from 'stream';
import type { ConfigService } from '@nestjs/config';
import type { HttpService } from '@nestjs/axios';
import type { GtfsDbService } from './gtfs-db.service';
import { GtfsParserService } from './gtfs-parser.service';

describe('Chargement des horaires', () => {
  let folder: string;
  let sent: string;
  let ingest: Writable;
  let service: GtfsParserService;
  const near = jest.fn();

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'horaires-'));
    fs.mkdirSync(path.join(folder, 'extracted'));
    sent = '';
    ingest = new Writable({
      highWaterMark: 16,
      write(chunk: Buffer, _encoding, done) {
        sent += chunk.toString();
        setImmediate(done);
      },
    });
    near.mockReset();
    service = new GtfsParserService(
      { get: jest.fn() } as unknown as ConfigService,
      {} as HttpService,
      {
        copyFromStream: () => ingest,
        findStopsNearbyBbox: near,
        findPlatformsByParentStations: () => Promise.resolve([]),
      } as unknown as GtfsDbService,
    );
    Object.assign(service, { dataDir: folder });
  });

  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  const copy = (lines: string[]) => {
    fs.writeFileSync(
      path.join(folder, 'extracted', 'stops.txt'),
      ['stop_id,stop_name', ...lines].join('\n'),
    );
    return (
      service as unknown as {
        streamCopy: (...args: unknown[]) => Promise<void>;
      }
    ).streamCopy(
      {},
      'stops.txt',
      ['stop_id'],
      'gtfs_stops_next',
      (cols: string[], idx: Record<string, number>) =>
        cols[idx['stop_id']] === 'x' ? null : [cols[idx['stop_id']]],
    );
  };

  it('envoie toutes les lignes gardées, dans l’ordre', async () => {
    const ids = Array.from({ length: 30_000 }, (_, i) => `arret-${i}`);
    await copy(ids.flatMap((id) => [`${id},Mairie`, 'x,écarté']));
    expect(sent.trim().split('\n')).toEqual(ids);
  });

  it('abandonne sans faire tomber l’API quand la base refuse une ligne', async () => {
    ingest = new Writable({
      write(_chunk, _encoding, done) {
        done(new Error('valeur refusée'));
      },
    });
    const ids = Array.from({ length: 30_000 }, (_, i) => `arret-${i},Mairie`);
    await expect(copy(ids)).rejects.toThrow('valeur refusée');
  });

  it('regarde plus loin quand aucun arrêt n’est à portée immédiate', async () => {
    const stop = {
      stop_id: '1',
      stop_name: 'Mairie',
      stop_lat: 48.567,
      stop_lon: 3.3,
      location_type: 0,
    };
    near.mockResolvedValue([stop]);
    expect(await service.findStopsNearby(48.5594, 3.299)).toEqual([stop]);
    expect(near).toHaveBeenCalledTimes(2);
  });

  it('ne cherche rien hors d’Île-de-France', async () => {
    expect(await service.findStopsNearby(45.764, 4.8357)).toEqual([]);
    expect(near).not.toHaveBeenCalled();
  });
});
