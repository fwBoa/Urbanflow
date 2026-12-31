import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';
import { PrimService } from './prim.service';

describe('PrimService', () => {
  let service: PrimService;
  let httpService: HttpService;

  const mockConfig = {
    get: jest.fn((key: string, fallback?: string) => {
      const values: Record<string, string> = {
        PRIM_API_URL: 'https://prim.example.com',
        PRIM_API_KEY: 'test-key',
        IDFM_DATA_API_URL: 'https://data.example.com',
      };
      return values[key] ?? fallback;
    }),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PrimService,
        { provide: HttpService, useValue: { get: jest.fn() } },
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();

    service = module.get<PrimService>(PrimService);
    httpService = module.get<HttpService>(HttpService);
  });

  it('should be defined and log initialization', () => {
    expect(service).toBeDefined();
    service.onModuleInit();
  });

  describe('getLinesByMode', () => {
    it('returns lines grouped by mode', async () => {
      const lineRecord = {
        id_line: 'line-1',
        name_line: 'Métro 1',
        shortname_line: 'M1',
        transportmode: 'metro',
        transportsubmode: '',
        status: 'active',
        colourweb_hexa: 'FF0000',
      };

      jest
        .spyOn(httpService, 'get')
        .mockReturnValue(of({ data: { results: [lineRecord] } }) as any);

      const result = await service.getLinesByMode();
      expect(result.metro).toHaveLength(1);
      expect(result.metro[0].id).toBe('line-1');
    });
  });

  describe('getNearbyVelibStations', () => {
    it('returns nearby stations sorted by distance', async () => {
      const record = {
        recordid: 'velib-1',
        fields: {
          stationcode: '10001',
          name: 'Station A',
          coordonnees_geo: [48.86, 2.36],
          numbikesavailable: 5,
          ebike: 2,
          mechanical: 3,
          numdocksavailable: 10,
          capacity: 15,
          is_renting: 'OUI',
          is_returning: 'OUI',
          nom_arrondissement_communes: 'Paris 1er',
        },
      };

      jest
        .spyOn(httpService, 'get')
        .mockReturnValue(of({ data: { records: [record] } }) as any);

      const result = await service.getNearbyVelibStations(48.85, 2.35, 1, 10);
      expect(result.stations).toHaveLength(1);
      expect(result.stations[0].id).toBe('10001');
    });

    it('returns empty stations on API error', async () => {
      jest.spyOn(httpService, 'get').mockImplementation(() => {
        throw new Error('network');
      });
      const result = await service.getNearbyVelibStations(48.85, 2.35);
      expect(result.stations).toEqual([]);
    });
  });

  describe('geocode', () => {
    const feature = {
      properties: {
        id: 'addr-1',
        label: '1 Rue de Paris',
        score: 0.9,
        type: 'housenumber',
        city: 'Paris',
        postcode: '75001',
        context: '75, Paris, Île-de-France',
      },
      geometry: { type: 'Point', coordinates: [2.35, 48.85] },
    };

    const place = (toponym: string, over = {}) => ({
      properties: {
        toponym,
        score: 0.8,
        category: ['musée'],
        city: ['Paris 3e Arrondissement', 'Paris'],
        postcode: ['75003'],
        depcode: ['75'],
        ...over,
      },
      geometry: { type: 'Point', coordinates: [2.3622, 48.8598] },
    });
    const answer = (addresses: unknown[], places: unknown[]) =>
      jest
        .spyOn(httpService, 'get')
        .mockImplementation((_url: string, config: any) =>
          of({
            data: {
              features: config.params.index === 'poi' ? places : addresses,
            },
          } as any),
        );

    it('réunit adresses et lieux, le plus ressemblant d’abord', async () => {
      answer([feature], [place('Musée National Picasso', { score: 0.95 })]);
      const { results } = await service.geocode('musée picasso');
      expect(results.map((r) => r.label)).toEqual([
        'Musée National Picasso',
        '1 Rue de Paris',
      ]);
      expect(results[0]).toMatchObject({
        type: 'place',
        city: 'Paris',
        postcode: '75003',
      });
    });

    it('écarte les gares, déjà proposées, et les châteaux d’eau', async () => {
      answer(
        [],
        [
          place('Bastille', { category: ['station de métro', 'transport'] }),
          place("Château d'eau", { category: ["château d'eau", 'réservoir'] }),
        ],
      );
      expect((await service.geocode('chateau')).results).toEqual([]);
    });

    it('cherche dans toute la région et nomme la commune', async () => {
      const get = answer(
        [],
        [place('Château de Versailles', { city: ['Versailles'] })],
      );
      const { results } = await service.geocode('chateau de versailles');
      expect(results[0].city).toBe('Versailles');
      for (const [, config] of get.mock.calls) {
        expect(config?.params).toMatchObject({
          depcode: '75,77,78,91,92,93,94,95',
        });
      }
    });

    it('garde les recherches, mais pas celles où une source a échoué', async () => {
      const get = answer([feature], []);
      await service.geocode('Rivoli');
      await service.geocode('rivoli ');
      expect(get).toHaveBeenCalledTimes(2);

      get.mockReturnValue(throwError(() => new Error('panne')));
      expect((await service.geocode('Nation')).results).toEqual([]);
      answer([feature], []);
      expect((await service.geocode('Nation')).results).toHaveLength(1);
    });
  });

  describe('reverseGeocode', () => {
    it('returns address for coordinates', async () => {
      const feature = {
        properties: {
          label: '1 Rue de Paris',
          type: 'housenumber',
          city: 'Paris',
          postcode: '75001',
          context: '75',
        },
        geometry: { type: 'Point', coordinates: [2.35, 48.85] },
      };

      jest
        .spyOn(httpService, 'get')
        .mockReturnValue(of({ data: { features: [feature] } }) as any);

      const result = await service.reverseGeocode(48.85, 2.35);
      expect(result.label).toBe('1 Rue de Paris');
      expect(result.inRegion).toBe(true);
    });

    it('signale un point hors d’Île-de-France', async () => {
      jest.spyOn(httpService, 'get').mockReturnValue(
        of({
          data: {
            features: [{ properties: { label: 'Creil', postcode: '60100' } }],
          },
        }) as any,
      );
      expect((await service.reverseGeocode(49.26, 2.47)).inRegion).toBe(false);
    });

    it('returns coordinates fallback when no feature found', async () => {
      jest
        .spyOn(httpService, 'get')
        .mockReturnValue(of({ data: { features: [] } }) as any);

      const result = await service.reverseGeocode(48.85, 2.35);
      expect(result.type).toBe('coordinates');
      expect(result.inRegion).toBe(true);
    });

    it('returns coordinates fallback on API error', async () => {
      jest.spyOn(httpService, 'get').mockImplementation(() => {
        throw new Error('network');
      });
      const result = await service.reverseGeocode(48.85, 2.35);
      expect(result.type).toBe('coordinates');
    });
  });
});
