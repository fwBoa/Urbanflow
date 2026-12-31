import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';
import { NavitiaService } from './navitia.service';
import type { JourneyResult } from './journey.service';

describe('NavitiaService', () => {
  let service: NavitiaService;
  let httpService: HttpService;

  const baseUrl = 'https://prim.iledefrance-mobilites.fr';
  const apiKey = 'test-api-key';

  const mockConfigService = {
    get: jest.fn((key: string, defaultValue?: string) => {
      const values: Record<string, string> = {
        PRIM_API_URL: baseUrl,
        PRIM_API_KEY: apiKey,
      };
      return values[key] ?? defaultValue;
    }),
  };

  const mockJourneysResponse = {
    journeys: [
      {
        duration: 1200,
        nb_transfers: 1,
        departure_date_time: '20260706T104818',
        arrival_date_time: '20260706T110818',
        co2_emission: { value: 42, unit: 'gEC' },
        sections: [
          {
            type: 'public_transport',
            mode: 'walking',
            from: { name: 'Origin' },
            to: { name: 'Destination' },
            departure_date_time: '20260706T104818',
            arrival_date_time: '20260706T110818',
            duration: 600,
            geojson: {
              type: 'LineString',
              coordinates: [
                [2.35, 48.85],
                [2.36, 48.86],
              ],
            },
            display_informations: {
              code: 'M1',
              color: '007852',
              commercial_mode: 'Métro',
              direction: 'La Défense',
              headsign: 'La Défense',
            },
            stop_date_times: [
              {
                stop_point: { name: 'Origin' },
                departure_date_time: '20260706T104818',
              },
              {
                stop_point: { name: 'Destination' },
                arrival_date_time: '20260706T110818',
              },
            ],
          },
          {
            type: 'street_network',
            mode: 'walking',
            from: { name: 'Origin' },
            to: { name: 'Station' },
            departure_date_time: '20260706T104818',
            arrival_date_time: '20260706T104918',
            duration: 60,
            path: [
              { name: 'Rue A', length: 40, direction: 0 },
              { name: '', length: 12, direction: 5 },
              { name: 'Rue B', length: 30, direction: 88 },
            ],
          },
        ],
      },
    ],
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NavitiaService,
        {
          provide: HttpService,
          useValue: {
            get: jest.fn().mockReturnValue(of({ data: {} })),
          },
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<NavitiaService>(NavitiaService);
    httpService = module.get<HttpService>(HttpService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should be available when API key is set', () => {
    expect(service.isAvailable()).toBe(true);
  });

  describe('findJourneys', () => {
    it('expose les arrêts desservis et les rues à suivre', async () => {
      jest
        .spyOn(httpService, 'get')
        .mockReturnValue(of({ data: mockJourneysResponse } as any));

      const [journey] = await service.findJourneys(
        { lat: 48.85, lon: 2.35 },
        { lat: 48.86, lon: 2.36 },
      );

      expect(journey.segments[0].stops).toEqual([
        { name: 'Origin', time: '10:48:18' },
        { name: 'Destination', time: '11:08:18' },
      ]);
      expect(journey.segments[1].steps).toEqual([
        { name: 'Rue A', meters: 52, turn: 0 },
        { name: 'Rue B', meters: 30, turn: 88 },
      ]);
      expect(journey.segments[1].stops).toBeUndefined();
    });

    it('returns mapped JourneyResult array', async () => {
      jest
        .spyOn(httpService, 'get')
        .mockReturnValue(of({ data: mockJourneysResponse } as any));

      const result = await service.findJourneys(
        { lat: 48.85, lon: 2.35 },
        { lat: 48.86, lon: 2.36 },
        new Date().toISOString(),
        ['metro'],
        1,
      );

      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeGreaterThan(0);
      const journey: JourneyResult = result[0];
      expect(journey.durationMinutes).toBe(20);
      expect(journey.transfers).toBe(1);
      expect(journey.segments.length).toBeGreaterThan(0);
      expect(journey.departureTime).toBe('10:48:18');
      expect(journey.arrivalTime).toBe('11:08:18');
    });

    it('returns empty array when Navitia returns no journeys', async () => {
      jest
        .spyOn(httpService, 'get')
        .mockReturnValue(of({ data: { journeys: [] } } as any));
      const result = await service.findJourneys(
        { lat: 48.85, lon: 2.35 },
        { lat: 48.86, lon: 2.36 },
      );
      expect(result).toEqual([]);
    });

    it('throws when API key is missing', async () => {
      const noKeyModule = await Test.createTestingModule({
        providers: [
          NavitiaService,
          {
            provide: HttpService,
            useValue: { get: jest.fn() },
          },
          {
            provide: ConfigService,
            useValue: {
              get: jest.fn((key: string, defaultValue?: string) => {
                if (key === 'PRIM_API_URL')
                  return 'https://prim.iledefrance-mobilites.fr';
                return defaultValue;
              }),
            },
          },
        ],
      }).compile();
      const noKeyService = noKeyModule.get<NavitiaService>(NavitiaService);
      expect(noKeyService.isAvailable()).toBe(false);
      await expect(
        noKeyService.findJourneys(
          { lat: 48.85, lon: 2.35 },
          { lat: 48.86, lon: 2.36 },
        ),
      ).rejects.toThrow('PRIM_API_KEY not configured');
    });
  });

  describe('économie du quota', () => {
    const from = { lat: 48.85, lon: 2.35 };
    const to = { lat: 48.86, lon: 2.36 };
    const at = (minutes: number) =>
      (service as any).toNavitiaDatetime(
        new Date(Date.now() + minutes * 60_000),
      ) as string;
    const reply = (...departures: number[]) =>
      ({
        data: {
          journeys: departures.map((m) => ({
            ...mockJourneysResponse.journeys[0],
            departure_date_time: at(m),
          })),
        },
      }) as any;

    beforeEach(() => jest.useFakeTimers({ now: Date.UTC(2026, 11, 31, 11) }));
    afterEach(() => jest.useRealTimers());

    it('envoie une seule fois deux demandes simultanées', async () => {
      const get = jest
        .spyOn(httpService, 'get')
        .mockReturnValue(of(reply(1, 5, 9)));
      await Promise.all([
        service.findJourneys(from, to),
        service.findJourneys({ lat: 48.850004, lon: 2.35 }, to),
      ]);
      expect(get).toHaveBeenCalledTimes(1);
      expect(service.getUsage().calls).toBe(1);
    });

    it('ressert les départs à venir, et redemande quand il en manque', async () => {
      const get = jest
        .spyOn(httpService, 'get')
        .mockReturnValue(of(reply(1, 4, 6, 9)));
      expect(await service.findJourneys(from, to)).toHaveLength(4);
      jest.advanceTimersByTime(2 * 60_000);
      expect(await service.findJourneys(from, to)).toHaveLength(3);
      expect(get).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(2.5 * 60_000);
      await service.findJourneys(from, to);
      expect(get).toHaveBeenCalledTimes(2);
    });

    it('garde de quoi suivre le trafic jusqu’à minuit', async () => {
      const get = jest
        .spyOn(httpService, 'get')
        .mockReturnValue(of(reply(1, 5, 9)));
      // Midi à Paris : 720 minutes, soit 144 appels réservés sur 1000.
      service.getUsage();
      (service as any).usage.calls = 856;
      await expect(service.findJourneys(from, to)).rejects.toThrow('Quota');
      expect(get).not.toHaveBeenCalled();
      await expect(service.getAlerts()).resolves.toBeDefined();
    });

    it('repart de zéro le lendemain', () => {
      service.getUsage();
      (service as any).usage.calls = 1000;
      jest.advanceTimersByTime(24 * 3_600_000);
      expect(service.getUsage()).toEqual({ calls: 0, quota: 1000 });
    });

    it('s’arrête une minute quand PRIM refuse', async () => {
      const get = jest
        .spyOn(httpService, 'get')
        .mockReturnValue(throwError(() => ({ response: { status: 429 } })));
      await expect(service.findJourneys(from, to)).rejects.toBeDefined();
      await expect(service.findJourneys(from, to)).rejects.toThrow('pause');
      expect(get).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(61_000);
      get.mockReturnValue(of(reply(1, 5, 9)));
      expect(await service.findJourneys(from, to)).toHaveLength(3);
    });
  });

  describe('getAlerts', () => {
    const reports = {
      line_reports: [
        {
          line: {
            id: 'line:IDFM:C01743',
            code: 'B',
            color: '3C91DC',
            commercial_mode: { name: 'RER' },
            links: [{ type: 'disruption', id: 'd1' }],
          },
        },
      ],
      disruptions: [
        {
          id: 'd1',
          severity: { name: 'perturbée' },
          messages: [
            {
              text: 'RER B: Interruption Antony <> Le Guichet',
              channel: { types: ['title'] },
            },
          ],
        },
      ],
    };

    it('lit le réseau ferré en un seul appel, mis en cache', async () => {
      const get = jest
        .spyOn(httpService, 'get')
        .mockReturnValue(of({ data: reports } as any));
      const [alert] = await service.getAlerts();
      await service.getAlerts();
      expect(alert.affectedRoutes).toEqual(['RER B']);
      expect(alert.severity).toBe('severe');
      expect(get).toHaveBeenCalledTimes(1);
      expect(get.mock.calls[0][0]).toContain('/line_reports/line_reports');
    });

    it('garde le dernier état connu si Navitia ne répond plus', async () => {
      jest
        .spyOn(httpService, 'get')
        .mockReturnValueOnce(of({ data: reports } as any))
        .mockReturnValue(throwError(() => new Error('timeout')));
      await service.getAlerts();
      (service as any).cache.clear();
      expect(await service.getAlerts()).toHaveLength(1);
    });

    it("échoue plutôt que d'annoncer un trafic normal sans le savoir", async () => {
      jest
        .spyOn(httpService, 'get')
        .mockReturnValue(throwError(() => new Error('timeout')));
      await expect(service.getAlerts()).rejects.toThrow('timeout');
    });
  });
  describe('forbiddenUrisForModes', () => {
    it('forbids bike-sharing by default when no modes specified', async () => {
      await service.findJourneys(
        { lat: 48.85, lon: 2.35 },
        { lat: 48.86, lon: 2.36 },
      );
      expect(httpService.get).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          params: expect.objectContaining({
            forbidden_uris: ['physical_mode:Bike'],
          }),
        }),
      );
    });

    it('adds forbidden_uris for restricted modes', async () => {
      await service.findJourneys(
        { lat: 48.85, lon: 2.35 },
        { lat: 48.86, lon: 2.36 },
        undefined,
        ['metro'],
      );
      expect(httpService.get).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          params: expect.objectContaining({
            forbidden_uris: expect.arrayContaining([
              'physical_mode:Bus',
              'physical_mode:Tramway',
              'physical_mode:Rail',
              'physical_mode:RapidTransit',
            ]),
          }),
        }),
      );
    });
  });
});
