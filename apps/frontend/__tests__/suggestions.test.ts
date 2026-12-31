import { distinctAddresses, distinctStops } from "@/lib/suggestions";
import type { GeocodeResult, PrimStop } from "@/services/api";

const stop = (arrname: string, arrtown = "") => ({ arrname, arrtown }) as PrimStop;

it("garde l'ordre du serveur, et deux arrêts de même nom dans deux communes", () => {
  const stops = [
    stop("Mairie", "Bessancourt"),
    stop("Mairie", "Taverny"),
    stop("mairie", "Bessancourt"),
    stop("Mairie de Montreuil", "Montreuil"),
  ];
  expect(distinctStops(stops).map((s) => `${s.arrname}, ${s.arrtown}`)).toEqual([
    "Mairie, Bessancourt",
    "Mairie, Taverny",
    "Mairie de Montreuil, Montreuil",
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
