import { Test, TestingModule } from '@nestjs/testing';
import { HttpException } from '@nestjs/common';
import { TransportController } from './transport.controller';
import { PrimService } from './prim.service';
import { GtfsParserService } from './gtfs-parser.service';
import { JourneyService } from './journey.service';
import { OsrmService } from './osrm.service';
import { GtfsRtService, RealtimeAlert } from './gtfs-rt.service';
import { NavitiaService } from './navitia.service';

describe('TransportController', () => {
  let controller: TransportController;

  const mockGtfsParser = {
    isLoaded: jest.fn().mockResolvedValue(true),
    getLastLoadTime: jest.fn().mockResolvedValue(new Date().toISOString()),
    getStats: jest.fn().mockResolvedValue({ stops: 100, routes: 20 }),
    downloadAndLoad: jest.fn().mockResolvedValue(undefined),
    findStopsNearby: jest.fn().mockResolvedValue([]),
    getRoutesForStops: jest.fn().mockResolvedValue(
      new Map([
        [
          'stop-1',
          [
            {
              route_id: 'R1',
              route_short_name: 'M1',
              route_long_name: 'Métro 1',
              route_type: 1,
              route_color: 'FF0000',
            },
          ],
        ],
      ]),
    ),
    getShapeById: jest.fn().mockResolvedValue([]),
    getStopDepartures: jest.fn().mockResolvedValue([]),
    searchStopsByName: jest.fn().mockResolvedValue([]),
    getStopModes: jest.fn().mockResolvedValue([{ mode: 1, name: 'Métro 1' }]),
    getStopLines: jest.fn().mockResolvedValue([{ mode: 1, name: 'Métro 1' }]),
  };

  const mockPrimService = {
    getLinesByMode: jest
      .fn()
      .mockResolvedValue({ metro: [{ id: 'M1', name: 'Métro 1' }] }),
    getNearbyVelibStations: jest.fn().mockResolvedValue([]),
    geocode: jest.fn().mockResolvedValue({ total_count: 0, results: [] }),
    reverseGeocode: jest.fn().mockResolvedValue({}),
  };

  const mockJourneyService = {
    findJourney: jest.fn().mockResolvedValue([]),
  };

  const mockOsrmService = {
    getRoute: jest.fn().mockResolvedValue({ routes: [] }),
  };

  const mockGtfsRtService = {
    getAlerts: jest.fn().mockResolvedValue([]),
    emitNewAlerts: jest.fn(),
  };

  const mockNavitiaService = {
    isAvailable: jest.fn().mockReturnValue(true),
    getAlerts: jest.fn().mockResolvedValue([]),
    findJourneys: jest.fn().mockResolvedValue([]),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TransportController],
      providers: [
        { provide: PrimService, useValue: mockPrimService },
        { provide: GtfsParserService, useValue: mockGtfsParser },
        { provide: JourneyService, useValue: mockJourneyService },
        { provide: OsrmService, useValue: mockOsrmService },
        { provide: GtfsRtService, useValue: mockGtfsRtService },
        { provide: NavitiaService, useValue: mockNavitiaService },
      ],
    }).compile();

    controller = module.get<TransportController>(TransportController);
    jest.clearAllMocks();
  });

  describe('lines-by-mode', () => {
    it('returns lines grouped by mode', async () => {
      const result = await controller.getLinesByMode();
      expect(result).toEqual({ metro: [{ id: 'M1', name: 'Métro 1' }] });
      expect(mockPrimService.getLinesByMode).toHaveBeenCalled();
    });
  });

  describe('velib-nearby', () => {
    it('returns nearby velib stations', async () => {
      await controller.getNearbyVelibStations('48.85', '2.35', '1', '5');
      expect(mockPrimService.getNearbyVelibStations).toHaveBeenCalledWith(
        48.85,
        2.35,
        1,
        5,
      );
    });

    it('throws 400 when lat or lon is missing', async () => {
      await expect(
        controller.getNearbyVelibStations(undefined, '2.35'),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('nearby', () => {
    it('throws 503 when GTFS not loaded', async () => {
      mockGtfsParser.isLoaded.mockResolvedValueOnce(false);
      await expect(controller.getNearbyStops('48.85', '2.35')).rejects.toThrow(
        HttpException,
      );
    });

    it('throws 400 when lat or lon is missing', async () => {
      await expect(
        controller.getNearbyStops(undefined, '2.35'),
      ).rejects.toThrow(HttpException);
    });

    it('returns enriched stops', async () => {
      mockGtfsParser.findStopsNearby.mockResolvedValueOnce([
        {
          stop_id: 'stop-1',
          stop_name: 'Châtelet',
          stop_lat: 48.86,
          stop_lon: 2.35,
        },
      ]);
      const result = await controller.getNearbyStops(
        '48.85',
        '2.35',
        '0.6',
        '40',
      );
      expect(result.stops).toHaveLength(1);
      expect(mockGtfsParser.findStopsNearby).toHaveBeenLastCalledWith(
        48.85,
        2.35,
        0.6,
        40,
      );
    });
  });

  describe('gtfs-status', () => {
    it('returns status and stats when loaded', async () => {
      const result = await controller.getGtfsStatus();
      expect(result.loaded).toBe(true);
      expect(result.stats).toBeDefined();
    });
  });

  describe('shape', () => {
    it('returns shape points', async () => {
      mockGtfsParser.getShapeById.mockResolvedValueOnce([
        { shape_pt_lat: 48.85, shape_pt_lon: 2.35, shape_pt_sequence: 1 },
      ]);
      const result = await controller.getShape('shape-1');
      expect(result.points).toHaveLength(1);
    });

    it('throws 400 when shapeId is missing', async () => {
      await expect(controller.getShape(undefined)).rejects.toThrow(
        HttpException,
      );
    });
  });

  describe('stop-times', () => {
    it('returns departures', async () => {
      const result = await controller.getStopTimes('stop-1', '5');
      expect(result.departures).toEqual([]);
    });

    it('réunit les départs de plusieurs quais, du plus proche au plus tard', async () => {
      mockGtfsParser.getStopDepartures
        .mockResolvedValueOnce([{ lineName: '4', waitMinutes: 5 }])
        .mockResolvedValueOnce([{ lineName: '5', waitMinutes: 2 }]);
      const result = await controller.getStopTimes('quai-4,quai-5,quai-4', '5');
      expect(result.departures.map((d) => d.lineName)).toEqual(['5', '4']);
    });

    it('throws 400 when stopId is missing', async () => {
      await expect(controller.getStopTimes(undefined)).rejects.toThrow(
        HttpException,
      );
    });
  });

  describe('gtfs-stops/search', () => {
    it('throws 400 when query is missing', async () => {
      await expect(controller.searchGtfsStops(undefined)).rejects.toThrow(
        HttpException,
      );
    });

    it('returns search results', async () => {
      mockGtfsParser.searchStopsByName.mockResolvedValueOnce([
        {
          stop_id: 'stop-1',
          stop_name: 'Châtelet',
          stop_lat: 48.86,
          stop_lon: 2.35,
          location_type: 1,
        },
      ]);
      const result = await controller.searchGtfsStops('Châtelet');
      expect(result.total_count).toBe(1);
    });
  });

  describe('stops (compat)', () => {
    it('returns empty results for short query', async () => {
      const result = await controller.getStops(undefined, '10');
      expect(result.total_count).toBe(0);
    });

    it('parses where parameter and returns results', async () => {
      mockGtfsParser.searchStopsByName.mockResolvedValueOnce([
        {
          stop_id: 'stop-1',
          stop_name: 'Châtelet',
          stop_lat: 48.86,
          stop_lon: 2.35,
          wheelchair_boarding: 1,
        },
      ]);
      const result = await controller.getStops(
        'search(arrname,"Châtelet")',
        '10',
      );
      expect(result.total_count).toBe(1);
    });
  });

  describe('geocode', () => {
    it('throws 400 when query is missing', async () => {
      await expect(controller.geocode(undefined)).rejects.toThrow(
        HttpException,
      );
    });

    it('ne mêle pas les arrêts aux adresses', async () => {
      await controller.geocode('Châtelet', '5');
      expect(mockPrimService.geocode).toHaveBeenCalledWith('Châtelet', 5);
      expect(mockGtfsParser.searchStopsByName).not.toHaveBeenCalled();
    });
  });

  describe('stops', () => {
    it('tient compte de la position pour départager les homonymes', async () => {
      const where = 'search(arrname,"mairie")';
      await controller.getStops(where, '10', '49.04', '2.21');
      expect(mockGtfsParser.searchStopsByName).toHaveBeenLastCalledWith(
        'mairie',
        10,
        { lat: 49.04, lon: 2.21 },
      );
      await controller.getStops(where, '10');
      expect(mockGtfsParser.searchStopsByName).toHaveBeenLastCalledWith(
        'mairie',
        10,
        undefined,
      );
    });
  });

  describe('reverse-geocode', () => {
    it('throws 400 when lat or lon is missing', async () => {
      await expect(
        controller.reverseGeocode(undefined, '2.35'),
      ).rejects.toThrow(HttpException);
    });

    it('returns reverse geocode result', async () => {
      await controller.reverseGeocode('48.85', '2.35');
      expect(mockPrimService.reverseGeocode).toHaveBeenCalledWith(48.85, 2.35);
    });
  });

  describe('realtime-alerts', () => {
    it('returns navitia alerts when available', async () => {
      mockNavitiaService.getAlerts.mockResolvedValueOnce([
        { id: 'alert-1', message: 'Incident' },
      ]);
      const result = await controller.getRealtimeAlerts();
      expect(result).toHaveLength(1);
    });

    it("répond 503 plutôt qu'une liste vide quand tout échoue", async () => {
      mockNavitiaService.getAlerts.mockRejectedValueOnce(new Error('fail'));
      await expect(controller.getRealtimeAlerts()).rejects.toMatchObject({
        status: 503,
      });
    });

    it('refuse un identifiant de ligne invalide', async () => {
      await expect(
        controller.getRealtimeAlerts('../journeys'),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('journey', () => {
    it('throws 400 when coordinates are missing', async () => {
      await expect(controller.findJourney('48.85')).rejects.toThrow(
        HttpException,
      );
    });

    it('signale comme estimé tout trajet calculé sans horaires', async () => {
      mockGtfsParser.findStopsNearby.mockResolvedValue([]);
      const result = await controller.findJourney('48.0', '2.0', '48.1', '2.1');
      expect(result.length).toBeGreaterThan(0);
      expect(result.every((j) => j.isFallback)).toBe(true);
    });

    it('répond aux aperçus sans interroger PRIM', async () => {
      mockNavitiaService.findJourneys.mockClear();
      mockJourneyService.findJourney.mockResolvedValueOnce([]);
      const far = ['48.85', '2.35', '48.86', '2.36'] as const;
      const none = undefined;
      const result = await controller.findJourney(
        ...far,
        none,
        none,
        none,
        none,
        'C01742,bidon',
        'true',
      );
      expect(result).toEqual([]);
      expect(mockNavitiaService.findJourneys).not.toHaveBeenCalled();
      expect(mockJourneyService.findJourney).toHaveBeenLastCalledWith(
        expect.objectContaining({ avoidLines: ['C01742'] }),
      );
    });

    it('calcule sur place quand le quota est atteint', async () => {
      mockNavitiaService.findJourneys.mockRejectedValueOnce(new Error('Quota'));
      mockJourneyService.findJourney.mockResolvedValueOnce([
        { segments: [], scheduled: true },
      ]);
      const [journey] = await controller.findJourney(
        '48.85',
        '2.35',
        '48.86',
        '2.36',
      );
      expect(journey.scheduled).toBe(true);
    });

    it('refuse une position ou une date illisible', async () => {
      await expect(
        controller.findJourney('abc', '2.3', '48.8', '2.3'),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        controller.findJourney('48.8', '2.3', '48.9', '2.3', 'hier'),
      ).rejects.toMatchObject({ status: 400 });
    });

    it('returns navitia journeys when available', async () => {
      mockNavitiaService.findJourneys.mockResolvedValueOnce([
        {
          durationMinutes: 20,
          transfers: 0,
          distanceKm: 5,
          co2Ggrams: 10,
          segments: [
            {
              type: 'transit',
              lineName: 'RER A',
            },
          ],
          departureTime: new Date().toISOString(),
          arrivalTime: new Date().toISOString(),
        },
      ]);
      const result = await controller.findJourney(
        '48.8566',
        '2.3522',
        '48.86',
        '2.35',
      );
      expect(Array.isArray(result)).toBe(true);
      expect(result[0].durationMinutes).toBe(20);
    });

    it('falls back to GTFS RAPTOR when navitia returns nothing', async () => {
      mockNavitiaService.findJourneys.mockResolvedValueOnce([]);
      mockJourneyService.findJourney.mockResolvedValueOnce([
        {
          durationMinutes: 25,
          transfers: 1,
          distanceKm: 5,
          co2Ggrams: 12,
          segments: [{ type: 'transit', lineName: 'M1' }],
          departureTime: new Date().toISOString(),
          arrivalTime: new Date().toISOString(),
        },
      ]);
      const result = await controller.findJourney(
        '48.8566',
        '2.3522',
        '48.86',
        '2.35',
      );
      expect(result).toHaveLength(1);
    });
  });

  describe('alert matching', () => {
    const journey = {
      durationMinutes: 20,
      transfers: 0,
      distanceKm: 5,
      co2Ggrams: 10,
      departureTime: new Date().toISOString(),
      arrivalTime: new Date().toISOString(),
      segments: [{ type: 'transit' as const, mode: 'rer', lineName: 'RER A' }],
    };

    it('matches alert for the same line', () => {
      const alerts: RealtimeAlert[] = [
        {
          id: 'a1',
          headerText: 'Incident',
          severity: 'warning',
          affectedRoutes: ['RER A'],
          activePeriod: [],
        },
      ];
      const matched = (controller as any).matchAlertsForJourney(
        journey,
        alerts,
      );
      expect(matched).toHaveLength(1);
    });

    it('does not match RER A with Tram T3a (code collision)', () => {
      const alerts: RealtimeAlert[] = [
        {
          id: 'a1',
          headerText: 'Incident tram',
          severity: 'warning',
          affectedRoutes: ['Tram T3a'],
          activePeriod: [],
        },
      ];
      const matched = (controller as any).matchAlertsForJourney(
        journey,
        alerts,
      );
      expect(matched).toHaveLength(0);
    });

    // Non-régression : les segments Navitia exposent un mode capitalisé
    // (« RER », « Métro ») — sans normalisation, 'RER' !== 'rer' et les
    // alertes disparaissent des trajets (bug constaté en prod).
    it('matches alert quand le mode du segment est le libellé Navitia capitalisé', () => {
      const journeyNavitiaLabel = {
        ...journey,
        segments: [{ type: 'transit' as const, mode: 'RER', lineName: 'A' }],
      };
      const alerts: RealtimeAlert[] = [
        {
          id: 'a1',
          headerText: 'RER A : La Défense -> St-Germain-en-L. trafic perturbé.',
          severity: 'warning',
          affectedRoutes: ['RER A'],
          activePeriod: [],
        },
      ];
      const matched = (controller as any).matchAlertsForJourney(
        journeyNavitiaLabel,
        alerts,
      );
      expect(matched).toHaveLength(1);
    });

    // Non-régression : un code de ligne à 1 caractère (« A ») doit matcher
    // quand le mode coïncide — le garde ≥ 2 caractères privait RER A et
    // Métro 1-9 de leurs alertes sur les cartes favoris/réseau (bug prod).
    it('matches alert pour un code court quand le mode coïncide', () => {
      const matched = (controller as any).alertMatchesLine(
        {
          id: 'a1',
          headerText: 'RER A : trafic perturbé.',
          severity: 'warning',
          affectedRoutes: ['RER A'],
          activePeriod: [],
        },
        'A',
        'rer',
      );
      expect(matched).toBe(true);
    });

    it('does not match code court quand le mode diffère', () => {
      const matched = (controller as any).alertMatchesLine(
        {
          id: 'a1',
          headerText: 'Tram T3a : travaux.',
          severity: 'warning',
          affectedRoutes: ['Tram T3a'],
          activePeriod: [],
        },
        'A',
        'rer',
      );
      expect(matched).toBe(false);
    });

    // Non-régression : le matching par identifiant technique doit unifier
    // « C01742 » (GTFS, favoris/réseau) avec « line:IDFM:C01742 » (Navitia).
    it('matches alert par affectedLines[].lineId sans préfixe line:IDFM:', () => {
      const matched = (controller as any).alertMatchesLine(
        {
          id: 'a1',
          headerText: 'RER A : trafic perturbé.',
          severity: 'warning',
          affectedRoutes: ['RER A'],
          affectedLines: [
            {
              name: 'RER A',
              mode: 'rer',
              code: 'A',
              color: 'EB2132',
              lineId: 'line:IDFM:C01742',
            },
          ],
          activePeriod: [],
        },
        'RER A',
        'rer',
        'C01742',
      );
      expect(matched).toBe(true);
    });

    it('does not match Métro 1 with Bus 1 (same code, different mode)', () => {
      const metroJourney = {
        ...journey,
        segments: [
          { type: 'transit' as const, mode: 'metro', lineName: 'Métro 1' },
        ],
      };
      const alerts: RealtimeAlert[] = [
        {
          id: 'a1',
          headerText: 'Incident bus',
          severity: 'warning',
          affectedRoutes: ['Bus 1'],
          activePeriod: [],
        },
      ];
      const matched = (controller as any).matchAlertsForJourney(
        metroJourney,
        alerts,
      );
      expect(matched).toHaveLength(0);
    });

    it('matches alert by exact code when mode is missing', () => {
      const shortCodeJourney = {
        ...journey,
        segments: [{ type: 'transit' as const, mode: 'rer', lineName: 'B' }],
      };
      const alerts: RealtimeAlert[] = [
        {
          id: 'a1',
          headerText: 'Incident',
          severity: 'warning',
          affectedRoutes: ['RER B'],
          activePeriod: [],
        },
      ];
      const matched = (controller as any).matchAlertsForJourney(
        shortCodeJourney,
        alerts,
      );
      expect(matched).toHaveLength(1);
    });
  });

  describe('route', () => {
    it('throws 400 when coordinates are missing', async () => {
      await expect(controller.getRoute('48.85')).rejects.toThrow(HttpException);
    });

    it('returns OSRM route', async () => {
      const result = await controller.getRoute(
        '48.85',
        '2.35',
        '48.86',
        '2.36',
        'bike',
      );
      expect(result).toEqual({ routes: [] });
      expect(mockOsrmService.getRoute).toHaveBeenCalledWith(
        48.85,
        2.35,
        48.86,
        2.36,
        'bike',
      );
    });

    it('throws 503 when OSRM returns nothing', async () => {
      mockOsrmService.getRoute.mockResolvedValueOnce(null);
      await expect(
        controller.getRoute('48.85', '2.35', '48.86', '2.36'),
      ).rejects.toThrow(HttpException);
    });
  });
});
