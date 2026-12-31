import { CarbonService } from './carbon.service';
import type { GtfsParserService } from './gtfs-parser.service';
import { JourneyService } from './journey.service';
import type { PrimService } from './prim.service';
import { Timetable, TimetableRoute } from './timetable';
import type { TimetableService } from './timetable.service';

const HOME = { lat: 48.85, lon: 2.3 };
const WORK = { lat: 48.85, lon: 2.4 };
const HUB = { lat: 48.85, lon: 2.36 };
const h = (hours: number, minutes = 0) => hours * 3600 + minutes * 60;

const ROUTES: TimetableRoute[] = [
  { id: 'IDFM:C01371', code: '1', type: 1, color: '#FFCE00' },
  { id: 'IDFM:C01742', code: 'A', type: 2, color: '#EB2132' },
];

type Trip = [route: number, calls: Array<[string, number]>];

function timetable(trips: Trip[]): Timetable {
  const stop = (id: string, name: string, point: typeof HOME) => ({
    id,
    name,
    ...point,
    accessible: true,
  });
  const day = new Timetable(
    [
      stop('home', 'Porte Maillot', HOME),
      stop('hub', 'Nation', HUB),
      stop('hub2', 'Nation', HUB),
      stop('work', 'Vincennes', WORK),
    ],
    ROUTES,
    [['hub', 'hub2', 240]],
  );
  for (const [route, calls] of trips) {
    day.addTrip(
      ROUTES[route].id,
      calls[calls.length - 1][0],
      true,
      calls.map(([stopId, time]) => ({
        stopId,
        arrival: time,
        departure: time,
        flags: 0,
      })),
    );
  }
  return day.finish();
}

describe('JourneyService', () => {
  const stations = jest.fn();
  const setup = (days: Record<string, Trip[]>, clock: string) => {
    const date = new Date(`${clock}Z`);
    const service = new JourneyService(
      {
        parisClock: (d: Date) => ({
          day: d.toISOString().slice(0, 10),
          seconds: h(d.getUTCHours(), d.getUTCMinutes()),
        }),
      } as unknown as GtfsParserService,
      {
        forDay: (d: Date) =>
          Promise.resolve(timetable(days[d.toISOString().slice(0, 10)] ?? [])),
      } as unknown as TimetableService,
      new CarbonService(),
      { getNearbyVelibStations: stations } as unknown as PrimService,
    );
    return (over = {}) =>
      service.findJourney({
        origin: HOME,
        destination: WORK,
        departureTime: date.toISOString(),
        ...over,
      });
  };
  const day = '2026-12-31';
  const usual: Trip[] = [
    [
      0,
      [
        ['home', h(8, 5)],
        ['hub', h(8, 15)],
      ],
    ],
    [
      1,
      [
        ['hub2', h(8, 25)],
        ['work', h(8, 32)],
      ],
    ],
  ];

  it('décrit chaque étape, correspondance et attente comprises', async () => {
    const [journey] = await setup({ [day]: usual }, `${day}T08:00`)();
    expect(
      journey.segments.map((s) => [s.type, s.lineName, s.fromStop, s.toStop]),
    ).toEqual([
      ['walking', undefined, 'Votre position', 'Porte Maillot'],
      ['transit', '1', 'Porte Maillot', 'Nation'],
      ['walking', undefined, 'Nation', 'Nation'],
      ['transit', 'A', 'Nation', 'Vincennes'],
      ['walking', undefined, 'Vincennes', 'Destination'],
    ]);
    expect(journey).toMatchObject({
      transfers: 1,
      scheduled: true,
      departureTime: '08:04:00',
      arrivalTime: '08:33:00',
      durationMinutes: 29,
    });
    const rer = journey.segments[3];
    expect(rer).toMatchObject({
      mode: 'RER',
      lineId: 'C01742',
      lineColor: '#EB2132',
      waitTimeMinutes: 6,
      numStops: 1,
      departureTime: '08:25:00',
    });
    expect(rer.stops).toEqual([
      { name: 'Nation', time: '08:25:00' },
      { name: 'Vincennes', time: '08:32:00' },
    ]);
    expect(rer.geojson).toEqual([
      [HUB.lon, HUB.lat],
      [WORK.lon, WORK.lat],
    ]);
  });

  it('retrouve après minuit les trains partis la veille au soir', async () => {
    const night: Trip[] = [
      [
        1,
        [
          ['home', h(24, 40)],
          ['work', h(24, 55)],
        ],
      ],
    ];
    const [journey] = await setup(
      { '2026-12-30': night, [day]: [] },
      `${day}T00:20`,
    )();
    expect(journey).toMatchObject({
      departureTime: '00:39:00',
      arrivalTime: '00:56:00',
    });
    expect(journey.segments[1].departureTime).toBe('00:40:00');
  });

  it('respecte les modes choisis et les lignes à éviter', async () => {
    const find = setup({ [day]: usual }, `${day}T08:00`);
    expect(await find({ modes: ['metro', 'bus'] })).toEqual([]);
    expect(await find({ avoidLines: ['C01742'] })).toEqual([]);
    expect(await find({ modes: ['metro', 'rer'] })).toHaveLength(1);
  });

  it('propose de marcher quand c’est aussi rapide', async () => {
    const near = { lat: 48.85, lon: 2.307 };
    const journeys = await setup(
      { [day]: usual },
      `${day}T08:00`,
    )({
      destination: near,
    });
    expect(journeys).toHaveLength(1);
    expect(journeys[0].segments.map((s) => s.type)).toEqual(['walking']);
  });

  it('ne propose le Vélib’ que sur demande, avec un vélo et une borne', async () => {
    const station = (id: string, point: typeof HOME, over = {}) => ({
      stations: [
        {
          id,
          name: id,
          position: point,
          is_renting: true,
          is_returning: true,
          available_bikes: 3,
          available_bike_stands: 4,
          ...over,
        },
      ],
    });
    const find = setup({ [day]: usual }, `${day}T08:00`);
    await find();
    expect(stations).not.toHaveBeenCalled();

    stations
      .mockResolvedValueOnce(station('départ', HOME))
      .mockResolvedValueOnce(station('arrivée', WORK));
    const [bike] = await find({ modes: ['velib'] });
    expect(bike.segments.map((s) => s.type)).toEqual([
      'walking',
      'velib',
      'walking',
    ]);

    stations
      .mockResolvedValueOnce(station('départ', HOME, { available_bikes: 0 }))
      .mockResolvedValueOnce(station('arrivée', WORK));
    expect(await find({ modes: ['velib'] })).toEqual([]);
  });
});
