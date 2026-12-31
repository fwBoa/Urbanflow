/**
 * Moteur de guidage : où en est l'utilisateur, avec ou sans GPS.
 */
import {
  buildLegs,
  co2Label,
  currentStop,
  distanceLabel,
  lateness,
  locate,
  nextTurn,
  projectOnPath,
  remainingMinutes,
  type Fix,
  type GuidanceInput,
  type RideLeg,
  type WalkLeg,
} from "@/lib/guidance";
import type { JourneySegment } from "@/services/api";

const seg = (over: Partial<JourneySegment>): JourneySegment => ({
  type: "walking",
  durationMinutes: 5,
  distanceKm: 0.4,
  co2Ggrams: 0,
  instruction: "",
  ...over,
});

// Tracé plein nord : 0,001° de latitude vaut environ 111 m.
const walk = seg({
  fromStop: "Départ",
  toStop: "Bibliothèque",
  departureTime: "08:42:00",
  arrivalTime: "08:47:00",
  geojson: [
    [2.37, 48.83],
    [2.37, 48.834],
  ],
  steps: [
    { name: "Rue Neuve-Tolbiac", meters: 200, turn: 0 },
    { name: "Avenue de France", meters: 200, turn: 88 },
  ],
});
const wait = seg({ durationMinutes: 1, distanceKm: 0, fromStop: "", toStop: "" });
const metro = seg({
  type: "transit",
  mode: "Métro",
  lineName: "14",
  lineColor: "#62259D",
  fromStop: "Bibliothèque",
  toStop: "Châtelet",
  durationMinutes: 8,
  distanceKm: 6,
  numStops: 4,
  direction: "Pleyel",
  departureTime: "08:48:00",
  arrivalTime: "08:56:00",
  geojson: [
    [2.37, 48.834],
    [2.35, 48.86],
  ],
  stops: [
    { name: "Bibliothèque", time: "08:48:00" },
    { name: "Cour Saint-Émilion", time: "08:49:00" },
    { name: "Bercy", time: "08:51:00" },
    { name: "Gare de Lyon", time: "08:53:00" },
    { name: "Châtelet", time: "08:56:00" },
  ],
});
const lastWalk = seg({
  fromStop: "Châtelet",
  toStop: "Rivoli",
  durationMinutes: 4,
  distanceKm: 0.3,
  departureTime: "08:56:00",
  arrivalTime: "09:00:00",
  geojson: [
    [2.35, 48.86],
    [2.35, 48.863],
  ],
});
const legs = buildLegs([walk, wait, metro, lastWalk]);
const H = (h: number, m: number) => h * 60 + m;
const fix = (lat: number, lon: number, accuracy = 10): Fix => ({ lat, lon, accuracy });
const at = (over: Partial<GuidanceInput>) =>
  locate({
    legs,
    legIndex: 0,
    now: H(8, 43),
    legStartedAt: H(8, 42),
    fix: null,
    destination: { lat: 48.863, lon: 2.35 },
    ...over,
  });

describe("buildLegs", () => {
  it("rattache l'attente au véhicule sans la compter comme marche", () => {
    expect(legs.map((l) => [l.kind, l.minutes])).toEqual([
      ["walk", 5],
      ["ride", 8],
      ["walk", 4],
    ]);
    expect((legs[1] as RideLeg).wait).toBe(1);
  });

  it("repère les correspondances entre deux véhicules", () => {
    const withTransfer = buildLegs([walk, metro, lastWalk, metro]);
    expect(withTransfer.map((l) => l.kind === "walk" && l.transfer)).toEqual([
      false,
      false,
      true,
      false,
    ]);
  });
});

describe("locate", () => {
  it("suit la marche au GPS", () => {
    const state = at({ fix: fix(48.832, 2.37) });
    expect(state).toMatchObject({ legIndex: 0, source: "gps", offRoute: false, arrived: false });
    expect(state.fraction).toBeCloseTo(0.5, 1);
  });

  it("signale un écart à pied, jamais dans le métro", () => {
    expect(at({ fix: fix(48.832, 2.373) }).offRoute).toBe(true);
    expect(at({ legIndex: 1, now: H(8, 52), fix: fix(48.9, 2.5) }).offRoute).toBe(false);
  });

  it("tolère un écart que l'imprécision du GPS suffit à expliquer", () => {
    expect(at({ fix: fix(48.832, 2.3709, 45) }).offRoute).toBe(false);
  });

  it("passe au métro en arrivant à la station, et attend l'heure du départ", () => {
    expect(at({ now: H(8, 46), fix: fix(48.834, 2.37) })).toMatchObject({
      legIndex: 1,
      waiting: true,
    });
  });

  it("sans GPS, attend l'heure du départ avant de se croire à bord", () => {
    expect(at({ now: H(8, 46) }).legIndex).toBe(0);
    expect(at({ now: H(8, 48) })).toMatchObject({ legIndex: 1, waiting: false, source: "clock" });
  });

  it("sous terre, estime la position d'après l'horaire", () => {
    const state = at({ legIndex: 1, now: H(8, 52) });
    expect(state).toMatchObject({ legIndex: 1, source: "clock" });
    expect(state.fraction).toBeCloseTo(0.5);
  });

  it("ne fait jamais descendre l'utilisateur sur la seule foi de l'horaire", () => {
    expect(at({ legIndex: 1, now: H(9, 20) })).toMatchObject({ legIndex: 1, fraction: 1 });
  });

  it("descend quand le GPS confirme la station d'arrivée", () => {
    expect(at({ legIndex: 1, now: H(8, 56), fix: fix(48.86, 2.35) }).legIndex).toBe(2);
  });

  it("n'annonce l'arrivée qu'à destination, et sur la dernière étape", () => {
    expect(at({ legIndex: 2, now: H(9, 0), fix: fix(48.863, 2.35) }).arrived).toBe(true);
    expect(at({ legIndex: 2, now: H(9, 0), fix: fix(48.861, 2.35) }).arrived).toBe(false);
    expect(at({ legIndex: 0, fix: fix(48.863, 2.35) }).arrived).toBe(false);
    expect(at({ legIndex: 2, now: H(9, 30) }).arrived).toBe(false);
  });
});

describe("arrêts et durées", () => {
  it("compte les arrêts selon l'horaire de chacun", () => {
    const ride = legs[1] as RideLeg;
    expect(currentStop(ride, 0)).toBe(0);
    expect(currentStop(ride, 0.125)).toBe(1);
    expect(currentStop(ride, 0.5)).toBe(2);
    expect(currentStop(ride, 1)).toBe(4);
  });

  it("répartit les arrêts également quand leurs horaires sont inconnus", () => {
    const ride = { ...(legs[1] as RideLeg), stops: [] };
    expect(currentStop(ride, 0.5)).toBe(2);
    expect(currentStop(ride, 1)).toBe(4);
  });

  it("calcule le temps restant sur l'horaire, pas à la vitesse de marche", () => {
    expect(remainingMinutes(legs, { legIndex: 0, fraction: 0 }, H(8, 42))).toBe(18);
    expect(remainingMinutes(legs, { legIndex: 1, fraction: 0.5 }, H(8, 52))).toBe(8);
  });

  it("prévient quand le prochain départ ne sera pas tenu", () => {
    expect(lateness(legs, { legIndex: 0, fraction: 0.8 }, H(8, 46))).toBe(0);
    expect(lateness(legs, { legIndex: 0, fraction: 0 }, H(8, 46))).toBe(3);
  });

  it("annonce la prochaine rue et sa distance", () => {
    expect(nextTurn(legs[0] as WalkLeg, 0.2)).toEqual({
      street: "Avenue de France",
      meters: 120,
      icon: "right",
    });
    expect(nextTurn(legs[0] as WalkLeg, 0.9)).toBeNull();
  });
});

it("formate distances et CO₂, y compris zéro", () => {
  expect(distanceLabel(124)).toBe("120 m");
  expect(distanceLabel(1340)).toBe("1,3 km");
  expect(co2Label(0)).toBe("0 g");
  expect(co2Label(2380)).toBe("2,4 kg");
});

it("projette une position sur le tracé", () => {
  const result = projectOnPath({ lat: 48.832, lon: 2.37 }, [
    [48.83, 2.37],
    [48.834, 2.37],
  ]);
  expect(result?.distance).toBeLessThan(1);
  expect((result?.traveled ?? 0) / (result?.total ?? 1)).toBeCloseTo(0.5, 2);
});
