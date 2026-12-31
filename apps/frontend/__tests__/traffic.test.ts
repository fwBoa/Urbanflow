/**
 * État du trafic : ce qui compte d'abord, sans bruit.
 */
import { groupStops } from "@/lib/nearby";
import { placeName } from "@/lib/places";
import { alertState, alertsOfLine, lineState, periodLabel, trafficItems } from "@/lib/traffic";
import type { RealtimeAlert } from "@/services/api";

const alert = (id: string, line: string, over: Partial<RealtimeAlert> = {}): RealtimeAlert => ({
  id,
  headerText: "Trafic ralenti",
  severity: "warning",
  active: true,
  affectedRoutes: [line],
  affectedLines: [
    {
      name: line,
      mode: line.startsWith("RER") ? "rer" : line.startsWith("Métro") ? "metro" : "transilien",
      code: line.split(" ")[1],
      lineId: `line:IDFM:${line}`,
    },
  ],
  activePeriod: [],
  ...over,
});

describe("trafficItems", () => {
  it("place l'interruption avant le reste, puis le métro et le RER", () => {
    const items = trafficItems([
      alert("1", "Transilien J"),
      alert("2", "Métro 6", { headerText: "Colis suspect" }),
      alert("3", "RER B", { severity: "severe", headerText: "Interruption" }),
      alert("4", "RER A", { cause: "travaux", headerText: "Travaux de nuit" }),
    ]);
    expect(items.map((i) => [i.lines[0].name, i.state])).toEqual([
      ["RER B", "interrupted"],
      ["Métro 6", "disrupted"],
      ["Transilien J", "disrupted"],
      ["RER A", "works"],
    ]);
  });

  it("réunit une annonce publiée ligne par ligne", () => {
    const items = trafficItems([
      alert("1", "RER A", { active: false, headerText: "Alerte météo - Tempête Eric le 1er janvier" }),
      alert("2", "RER C", {
        active: false,
        headerText: "Alerte météo - Tempête Éric le 1er janvier 2027",
      }),
      alert("3", "Transilien U", {
        active: false,
        headerText: "Alerte météo - Tempête Eric interruption le 1er janvier",
      }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].lines).toHaveLength(3);
  });

  it("laisse les simples informations hors de la liste", () => {
    expect(trafficItems([alert("1", "RER A", { severity: "info" })])).toHaveLength(0);
  });
});

describe("état d'une ligne", () => {
  it("retient le plus gênant de ce qui est en cours", () => {
    const alerts = [
      alert("1", "RER A", { active: false, severity: "severe" }),
      alert("2", "RER A", { cause: "travaux" }),
      alert("3", "RER B", { severity: "severe" }),
    ];
    expect(lineState(alertsOfLine(alerts, "RER A"))).toBe("works");
    expect(lineState(alertsOfLine(alerts, "IDFM:RER B"))).toBe("interrupted");
    expect(lineState(alertsOfLine(alerts, "RER C"))).toBe("normal");
    expect(alertState(alerts[0])).toBe("upcoming");
  });
});

describe("periodLabel", () => {
  const now = new Date(2026, 11, 31, 9, 0);
  const period = (start: string, end: string) => [{ start, end }];

  it("dit quand une perturbation finit ou commence", () => {
    expect(
      periodLabel(alert("1", "RER B", { activePeriod: period("2026-12-31T00:00:00", "2027-01-01T03:00:00") }), now),
    ).toBe("Jusqu'à demain 3:00");
    expect(
      periodLabel(alert("1", "RER B", { activePeriod: period("2026-12-25T03:00:00", "2027-01-30T03:00:00") }), now),
    ).toBe("Jusqu'au 30 janvier 3:00");
    expect(
      periodLabel(
        alert("1", "Métro 6", { active: false, activePeriod: period("2026-12-31T17:00:00", "") }),
        now,
      ),
    ).toBe("Dès 17:00");
  });

  it("se tait quand la fin est inconnue", () => {
    expect(
      periodLabel(alert("1", "RER B", { activePeriod: period("2026-12-25T03:00:00", "2028-04-21T03:00:00") }), now),
    ).toBeNull();
  });
});

describe("lieux", () => {
  it("retire la commune ajoutée par Navitia", () => {
    expect(placeName("Gare de Lyon (Paris)")).toBe("Gare de Lyon");
    expect(placeName("La Défense (voie Perronet) (Puteaux)")).toBe("La Défense (voie Perronet)");
    expect(placeName(undefined)).toBe("");
  });

  it("réunit les quais d'un même arrêt, le métro d'abord", () => {
    const line = (id: string, name: string, type: number) => ({ id, name, color: "#640082", type });
    const groups = groupStops(
      [
        { id: "a", name: "Bibliothèque François Mitterrand", lat: 48.83, lon: 2.377, lines: [line("62", "62", 3)] },
        { id: "b", name: "Bibliothèque François-Mitterrand", lat: 48.83, lon: 2.376, lines: [line("14", "14", 1)] },
        { id: "c", name: "Bibliothèque François Mitterrand", lat: 48.83, lon: 2.376, lines: [line("14", "14", 1)] },
        { id: "d", name: "Quai sans ligne", lat: 48.83, lon: 2.376, lines: [] },
      ],
      { lat: 48.83, lon: 2.376 },
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].ids).toEqual(["a", "b", "c"]);
    expect(groups[0].lines.map((l) => [l.name, l.shape])).toEqual([
      ["14", "metro"],
      ["62", "bus"],
    ]);
    expect(groups[0].meters).toBeLessThan(1);
  });
});
