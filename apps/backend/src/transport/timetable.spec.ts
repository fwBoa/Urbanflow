import { SearchOptions, Timetable, TimetableRoute } from './timetable';

/**
 * Petit réseau d'est en ouest, un arrêt tous les deux kilomètres environ :
 *   A ─ métro 1 ─ B ─ métro 1 ─ C, puis C' ─ RER A ─ D après 3 min à pied.
 */
const LAT = 48.85;
const at = (lon: number) => ({ lat: LAT, lon });
const POINT = { a: at(2.3), b: at(2.33), c: at(2.36), d: at(2.4) };
const h = (hours: number, minutes = 0) => hours * 3600 + minutes * 60;

const stop = (id: string, point: { lat: number; lon: number }, over = {}) => ({
  id,
  name: id,
  ...point,
  accessible: true,
  ...over,
});
const METRO: TimetableRoute = { id: 'IDFM:C01371', code: '1', type: 1 };
const RER: TimetableRoute = { id: 'IDFM:C01742', code: 'A', type: 2 };
const BUS: TimetableRoute = { id: 'IDFM:C01100', code: '62', type: 3 };

type Call = [stopId: string, time: number, flags?: number];

function network(
  trips: Array<[TimetableRoute, Call[], boolean?]>,
  stops = [
    stop('A', POINT.a),
    stop('B', POINT.b),
    stop('C', POINT.c),
    stop('C2', POINT.c),
    stop('D', POINT.d),
  ],
): Timetable {
  const timetable = new Timetable(
    stops,
    [METRO, RER, BUS],
    [
      ['C', 'C2', 180],
      ['C2', 'C', 180],
    ],
  );
  for (const [route, calls, accessible = true] of trips) {
    timetable.addTrip(
      route.id,
      `vers ${calls[calls.length - 1][0]}`,
      accessible,
      calls.map(([stopId, time, flags = 0]) => ({
        stopId,
        arrival: time,
        departure: time,
        flags,
      })),
    );
  }
  return timetable.finish();
}

const search = (timetable: Timetable, over: Partial<SearchOptions> = {}) =>
  timetable.search({
    from: POINT.a,
    to: POINT.d,
    departure: h(8),
    ...over,
  });

const lines = (found: ReturnType<Timetable['search']>) =>
  found.map((item) => item.rides.map((ride) => ride.route.code).join('>'));

describe('Timetable', () => {
  const metro = (minute: number): [TimetableRoute, Call[]] => [
    METRO,
    [
      ['A', h(8, minute)],
      ['B', h(8, minute + 4)],
      ['C', h(8, minute + 8)],
    ],
  ];
  const rer = (minute: number): [TimetableRoute, Call[]] => [
    RER,
    [
      ['C2', h(8, minute)],
      ['D', h(8, minute + 6)],
    ],
  ];

  it('enchaîne deux lignes avec la correspondance à pied', () => {
    const [found] = search(network([metro(5), rer(20)]));
    expect(found.rides.map((ride) => ride.route.code)).toEqual(['1', 'A']);
    expect(found.rides[0].calls.map((call) => call.stop.id)).toEqual([
      'A',
      'B',
      'C',
    ]);
    expect(found.changes).toEqual([180]);
    expect(found.arrival).toBe(h(8, 26) + found.egress);
  });

  it('laisse partir le train quand la correspondance est trop courte', () => {
    // Le métro arrive à 8 h 13 : 3 minutes à pied, le RER de 8 h 15 est perdu.
    const [found] = search(network([metro(5), rer(15), rer(30)]));
    expect(found.rides[1].departure).toBe(h(8, 30));
  });

  it('fait partir plus tard plutôt qu’attendre à la correspondance', () => {
    const [found] = search(network([metro(5), metro(15), rer(30)]));
    expect(found.rides[0].departure).toBe(h(8, 15));
  });

  it('propose les départs suivants, sans ceux qui n’apportent rien', () => {
    const found = search(network([metro(5), metro(15), rer(20), rer(30)]));
    expect(found.map((item) => item.rides[1].departure)).toEqual([
      h(8, 20),
      h(8, 30),
    ]);
  });

  it('propose une autre ligne à côté de la plus rapide', () => {
    const bus: [TimetableRoute, Call[]] = [
      BUS,
      [
        ['A', h(8, 10)],
        ['D', h(8, 40)],
      ],
    ];
    expect(lines(search(network([metro(5), rer(20), bus])))).toEqual([
      '1>A',
      '62',
    ]);
  });

  it('évite une ligne sur demande', () => {
    const allows = (route: TimetableRoute) => route.code !== 'A';
    expect(search(network([metro(5), rer(20)]), { allows })).toEqual([]);
  });

  it('respecte les montées et descentes interdites', () => {
    const noBoarding = network([
      [
        METRO,
        [
          ['A', h(8, 5), 1],
          ['D', h(8, 20)],
        ],
      ],
    ]);
    const noAlighting = network([
      [
        METRO,
        [
          ['A', h(8, 5)],
          ['D', h(8, 20), 2],
        ],
      ],
    ]);
    expect(search(noBoarding)).toEqual([]);
    expect(search(noAlighting)).toEqual([]);
  });

  it('prend l’express même s’il double un omnibus parti avant', () => {
    const direct = (start: number, end: number): [TimetableRoute, Call[]] => [
      RER,
      [
        ['A', h(8, start)],
        ['D', h(8, end)],
      ],
    ];
    const [found] = search(network([direct(5, 50), direct(10, 25)]));
    expect(found.rides[0].departure).toBe(h(8, 10));
  });

  it('en fauteuil, écarte courses et arrêts inaccessibles', () => {
    const trip = (minute: number): Call[] => [
      ['A', h(8, minute)],
      ['D', h(8, minute + 10)],
    ];
    const timetable = network([
      [METRO, trip(5), false],
      [METRO, trip(15), true],
    ]);
    const [found] = search(timetable, { wheelchair: true });
    expect(found.rides[0].departure).toBe(h(8, 15));

    const closed = network(
      [[METRO, trip(5)]],
      [stop('A', POINT.a), stop('D', POINT.d, { accessible: false })],
    );
    expect(search(closed, { wheelchair: true })).toEqual([]);
    expect(search(closed)).toHaveLength(1);
  });

  it('ne renvoie rien loin de tout arrêt ou après le dernier passage', () => {
    const timetable = network([metro(5), rer(20)]);
    expect(search(timetable, { from: { lat: 48.9, lon: 2.3 } })).toEqual([]);
    expect(search(timetable, { departure: h(9) })).toEqual([]);
  });
});
