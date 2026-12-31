/**
 * Calculs de la « ligne » d'un trajet : tronçons, horaires, échelle commune.
 */
import {
  arrivalLabel,
  clockMinutes,
  journeyLegs,
  lineCode,
  lineShape,
  modeFromRouteType,
  readableTextOn,
  timeScale,
  walkingMinutes,
} from "@/lib/journeyLine";
import { groupDepartures } from "@/lib/departures";
import type { JourneyResult, JourneySegment, StopDeparture } from "@/services/api";

const segment = (over: Partial<JourneySegment>): JourneySegment => ({
  type: "walking",
  durationMinutes: 5,
  distanceKm: 0.3,
  co2Ggrams: 0,
  instruction: "",
  ...over,
});
const journey = (over: Partial<JourneyResult>): JourneyResult => ({
  durationMinutes: 30,
  transfers: 0,
  distanceKm: 5,
  co2Ggrams: 20,
  segments: [],
  departureTime: "08:42:00",
  arrivalTime: "09:12:00",
  ...over,
});

describe("lignes", () => {
  it("distingue métro, RER, tram, bus et Vélib'", () => {
    expect(lineShape("Métro", "14")).toBe("metro");
    expect(lineShape("RER", "A")).toBe("rer");
    expect(lineShape("Tramway", "T3a")).toBe("tram");
    expect(lineShape("Bus", "62")).toBe("bus");
    expect(lineShape("Vélib'", "Vélib'")).toBe("velib");
    expect(lineShape(undefined, "A")).toBe("rer");
    expect(lineShape(undefined, "T3a")).toBe("tram");
  });

  it("extrait le code court d'une ligne", () => {
    expect(lineCode("Métro 14", "metro")).toBe("14");
    expect(lineCode("M1", "metro")).toBe("1");
    expect(lineCode("RER A", "rer")).toBe("A");
    expect(lineCode("62", "bus")).toBe("62");
  });

  it("se fie au type GTFS et non au nom : un bus « M » n'est pas un métro", () => {
    expect(modeFromRouteType(3, "M12")).toBe("bus");
    expect(modeFromRouteType(1, "14")).toBe("metro");
    expect(modeFromRouteType(2, "A")).toBe("rer");
    expect(modeFromRouteType(2, "L")).toBe("train");
  });

  it("choisit un texte lisible sur chaque couleur de ligne", () => {
    expect(readableTextOn("#62259D")).toBe("#FFFFFF");
    expect(readableTextOn("#FFCE00")).toBe("#1A1A2E");
    expect(readableTextOn("#FF1400")).toBe("#FFFFFF");
    expect(readableTextOn("#3C91DC")).toBe("#FFFFFF");
    expect(readableTextOn("#82DC73")).toBe("#1A1A2E");
  });
});

describe("journeyLegs", () => {
  it("fusionne marches et attentes consécutives", () => {
    const legs = journeyLegs([
      segment({ durationMinutes: 4 }),
      segment({ durationMinutes: 2 }),
      segment({
        type: "transit",
        mode: "Métro",
        lineName: "14",
        lineColor: "#62259D",
        durationMinutes: 8,
        waitTimeMinutes: 3,
      }),
      segment({ durationMinutes: 0 }),
    ]);
    expect(legs).toEqual([
      { kind: "walk", minutes: 9 },
      { kind: "line", minutes: 8, code: "14", color: "#62259D", shape: "metro" },
    ]);
  });

  it("compte la marche seule, sans l'attente", () => {
    const segments = [
      segment({ durationMinutes: 4 }),
      segment({ type: "transit", durationMinutes: 8, waitTimeMinutes: 3 }),
      segment({ durationMinutes: 2 }),
    ];
    expect(walkingMinutes({ segments })).toBe(6);
  });
});

describe("horaires", () => {
  it("lit les heures GTFS, y compris après minuit", () => {
    expect(clockMinutes("08:42:00")).toBe(522);
    expect(clockMinutes("25:10:00")).toBe(70);
    expect(clockMinutes("")).toBeNull();
    expect(clockMinutes("inconnu")).toBeNull();
  });

  it("déduit l'arrivée de la durée quand elle manque", () => {
    expect(arrivalLabel(journey({}))).toBe("9:12");
    expect(arrivalLabel(journey({ arrivalTime: "" }))).toBe("9:12");
    expect(arrivalLabel(journey({ departureTime: "", arrivalTime: "" }))).toBeNull();
  });

  it("place les trajets sur une échelle commune", () => {
    const scale = timeScale([
      journey({ departureTime: "08:42:00", durationMinutes: 30 }),
      journey({ departureTime: "08:52:00", durationMinutes: 30 }),
    ]);
    expect(scale?.ticks).toEqual(["8:42", "8:52", "9:02", "9:12", "9:22"]);
    expect(scale?.positions[0]).toEqual({ left: 0, width: 75 });
    expect(scale?.positions[1]).toEqual({ left: 25, width: 75 });
  });

  it("garde l'échelle correcte autour de minuit", () => {
    const scale = timeScale([
      journey({ departureTime: "23:55:00", durationMinutes: 20 }),
      journey({ departureTime: "00:05:00", durationMinutes: 10 }),
    ]);
    expect(scale?.ticks[0]).toBe("23:55");
    expect(scale?.ticks[4]).toBe("0:15");
    expect(scale?.positions[1]).toEqual({ left: 50, width: 50 });
  });
});

describe("groupDepartures", () => {
  it("réunit les passages d'une même direction et écarte ceux déjà partis", () => {
    const departure = (over: Partial<StopDeparture>): StopDeparture => ({
      tripId: "t",
      routeId: "r",
      lineName: "14",
      lineColor: "#62259D",
      routeType: 1,
      headsign: "Pleyel",
      departureTime: "08:45:00",
      arrivalTime: "08:45:00",
      waitMinutes: 3,
      ...over,
    });
    const groups = groupDepartures([
      departure({ waitMinutes: 8 }),
      departure({ waitMinutes: 3 }),
      departure({ waitMinutes: -1 }),
      departure({ headsign: "Orly", waitMinutes: 1 }),
    ]);
    expect(groups.map((g) => [g.headsign, g.waits])).toEqual([
      ["Orly", [1]],
      ["Pleyel", [3, 8]],
    ]);
  });
});
