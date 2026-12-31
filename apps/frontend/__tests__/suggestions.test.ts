import { distinctAddresses, rankStops } from "@/lib/suggestions";
import type { GeocodeResult, PrimStop } from "@/services/api";

const stop = (arrname: string, lines = 1) =>
  ({
    arrname,
    arrlines: Array.from({ length: lines }, (_, i) => ({ mode: "Bus", name: String(i) })),
  }) as PrimStop;

it("propose d'abord l'arrêt demandé, puis les plus desservis", () => {
  const stops = [
    stop("Nanterre-La-Folie", 4),
    stop("Esplanade de la Défense", 2),
    stop("La Défense - Rue Carpeaux", 1),
    stop("La Défense", 27),
    stop("La Defense", 3),
  ];
  expect(rankStops(stops, "la defense").map((s) => s.arrname)).toEqual([
    "La Défense",
    "La Défense - Rue Carpeaux",
    "Esplanade de la Défense",
    "Nanterre-La-Folie",
  ]);
});

it("ne répète pas un arrêt sous forme d'adresse", () => {
  const address = (label: string) => ({ label }) as GeocodeResult;
  expect(
    distinctAddresses(
      [address("La Défense"), address("Avenue de la Défense"), address("Avenue de la Défense")],
      [stop("La Défense")],
    ).map((a) => a.label),
  ).toEqual(["Avenue de la Défense"]);
});
