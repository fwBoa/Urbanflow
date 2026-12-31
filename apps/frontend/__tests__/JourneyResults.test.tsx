/**
 * Résultats de recherche : chaque état (attente, erreur, vide, trajets)
 * s'affiche une seule fois et propose une suite.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import JourneyResults from "@/components/journey/JourneyResults";
import type { JourneyResult } from "@/services/api";

const trip = (over: Partial<JourneyResult>): JourneyResult => ({
  durationMinutes: 35,
  transfers: 1,
  distanceKm: 14,
  co2Ggrams: 55,
  departureTime: "08:42:00",
  arrivalTime: "09:17:00",
  segments: [
    { type: "walking", durationMinutes: 6, distanceKm: 0.4, co2Ggrams: 0, instruction: "" },
    {
      type: "transit",
      mode: "Métro",
      lineName: "14",
      lineColor: "#62259D",
      durationMinutes: 29,
      distanceKm: 13,
      co2Ggrams: 55,
      instruction: "",
    },
  ],
  ...over,
});

const handlers = {
  onSelect: jest.fn(),
  onRetry: jest.fn(),
  onLater: jest.fn(),
  onChangeTime: jest.fn(),
  onEdit: jest.fn(),
};
const base = {
  journeys: [] as JourneyResult[],
  loading: false,
  error: null,
  sort: "fast" as const,
  nightClosed: false,
  ...handlers,
};

beforeEach(() => jest.clearAllMocks());

it("affiche une seule impasse, avec de quoi repartir", () => {
  render(<JourneyResults {...base} />);
  expect(screen.getAllByText("Pas de trajet à cette heure")).toHaveLength(1);
  fireEvent.click(screen.getByText("Changer l'heure"));
  expect(handlers.onChangeTime).toHaveBeenCalled();
});

it("permet de réessayer après une erreur, sans la confondre avec « aucun trajet »", () => {
  render(<JourneyResults {...base} error="HTTP 500" />);
  expect(screen.queryByText("Pas de trajet à cette heure")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Réessayer"));
  expect(handlers.onRetry).toHaveBeenCalled();
});

it("n'annonce rien d'autre pendant le calcul", () => {
  render(<JourneyResults {...base} loading />);
  expect(screen.getByRole("status")).toHaveTextContent("Recherche des meilleurs trajets");
});

it("donne l'arrivée, la marche et les lignes aux lecteurs d'écran", () => {
  render(<JourneyResults {...base} journeys={[trip({})]} />);
  const row = screen.getAllByRole("button")[0];
  expect(row).toHaveTextContent("9:17");
  expect(row).toHaveTextContent("Départ 8:42, 35 min, 6 min à pied");
  expect(row).toHaveTextContent("Métro 14");
});

it("trie par durée puis par CO₂, et ouvre le trajet choisi", () => {
  const fast = trip({ durationMinutes: 30, arrivalTime: "09:12:00", co2Ggrams: 80 });
  const green = trip({ durationMinutes: 45, arrivalTime: "09:27:00", co2Ggrams: 0 });
  const { rerender } = render(<JourneyResults {...base} journeys={[green, fast]} />);
  expect(screen.getAllByRole("button")[0]).toHaveTextContent("Le plus rapide");

  rerender(<JourneyResults {...base} sort="eco" journeys={[green, fast]} />);
  const first = screen.getAllByRole("button")[0];
  expect(first).toHaveTextContent("Le moins de CO₂");
  expect(first).toHaveTextContent("0 g de CO₂");
  fireEvent.click(first);
  expect(handlers.onSelect).toHaveBeenCalledWith(green, 0);
});

it("écarte une marche de plusieurs heures, sauf s'il n'y a rien d'autre", () => {
  const walk = trip({
    durationMinutes: 226,
    co2Ggrams: 0,
    segments: [
      { type: "walking", durationMinutes: 226, distanceKm: 14, co2Ggrams: 0, instruction: "" },
    ],
  });
  const { rerender } = render(<JourneyResults {...base} journeys={[trip({}), walk]} />);
  expect(screen.queryByText(/3 h 46/)).not.toBeInTheDocument();
  rerender(<JourneyResults {...base} journeys={[walk]} />);
  expect(screen.getByText(/3 h 46/)).toBeInTheDocument();
});

it("propose de partir plus tard", () => {
  render(<JourneyResults {...base} journeys={[trip({})]} />);
  fireEvent.click(screen.getByText("Partir plus tard"));
  expect(handlers.onLater).toHaveBeenCalled();
});
