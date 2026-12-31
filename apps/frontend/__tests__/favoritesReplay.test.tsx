/**
 * Favoris et historique : rejouer un trajet, distinguer « vide » de « en
 * panne », et ne jamais annoncer un effacement qui n'a pas eu lieu.
 */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import FavoritesPage from "@/app/favorites/page";
import { replayHref } from "@/lib/replay";
import * as service from "@/services/favorites";

const pushMock = jest.fn();
const router = { push: pushMock, replace: jest.fn() };

jest.mock("next/navigation", () => ({ useRouter: () => router }));
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: true, loading: false }),
}));
jest.mock("@/hooks/useTripPreview", () => ({
  useTripPreview: () => ({ journey: null, loading: false }),
}));
jest.mock("@/services/favorites", () => ({
  fetchFavorites: jest.fn(),
  fetchHistory: jest.fn(),
  removeFavorite: jest.fn(),
  clearHistory: jest.fn(),
  addFavorite: jest.fn(),
}));

const mocked = service as jest.Mocked<typeof service>;

const trip = {
  id: "fav-j1",
  type: "journey" as const,
  from: "Châtelet",
  to: "Musée Picasso",
  mode: "RER A + Métro 1",
  modeColor: "#E3051C",
  duration: "22 min",
  co2: 120,
  origin: { lat: 48.858, lon: 2.347 },
  destination: { lat: 48.86, lon: 2.36 },
  createdAt: "2026-09-02T10:00:00Z",
};
const line = {
  ...trip,
  id: "fav-line-1",
  type: "line" as const,
  lineId: "C01742",
  from: "",
  to: "",
  mode: "RER A",
  origin: undefined,
  destination: undefined,
};
const done = { ...trip, id: "h1", from: "Gare de Lyon", to: "Place d'Italie", date: "2026-09-01T08:00:00Z" };

beforeEach(() => {
  jest.clearAllMocks();
  mocked.fetchFavorites.mockResolvedValue([]);
  mocked.fetchHistory.mockResolvedValue([]);
});

const openHistory = () => fireEvent.click(screen.getByRole("button", { name: "Historique" }));

describe("Favoris", () => {
  it("rejoue un trajet favori depuis ses coordonnées", async () => {
    mocked.fetchFavorites.mockResolvedValue([trip]);
    render(<FavoritesPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Musée Picasso Depuis Châtelet/ }));
    expect(pushMock).toHaveBeenCalledWith(expect.stringContaining("/trip/fav-j1?originLat=48.858"));
  });

  it("mène à la page de la ligne suivie", async () => {
    mocked.fetchFavorites.mockResolvedValue([line]);
    render(<FavoritesPage />);
    const link = await screen.findByRole("link", { name: "RER A" });
    expect(link.getAttribute("href")).toMatch(/^\/lines\/C01742/);
  });

  it("propose d'annuler un retrait", async () => {
    mocked.fetchFavorites.mockResolvedValue([trip]);
    mocked.removeFavorite.mockResolvedValue([]);
    mocked.addFavorite.mockResolvedValue({ ...trip, id: "fav-j2" });
    render(<FavoritesPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Retirer des favoris/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Annuler" }));
    expect(await screen.findByText("Musée Picasso")).toBeInTheDocument();
  });

  it("ne dit pas « aucun favori » quand le serveur ne répond pas", async () => {
    mocked.fetchFavorites.mockRejectedValue(new Error("HTTP 500"));
    render(<FavoritesPage />);
    expect(await screen.findByText("Vos favoris ne répondent pas")).toBeInTheDocument();
    expect(screen.queryByText(/Aucun favori/)).toBeNull();
  });
});

describe("Historique", () => {
  it("garde les trajets cochés avant d'effacer", async () => {
    mocked.fetchHistory.mockResolvedValue([done]);
    mocked.addFavorite.mockResolvedValue({ ...trip, id: "fav-j3" });
    mocked.clearHistory.mockResolvedValue();
    render(<FavoritesPage />);
    openHistory();
    fireEvent.click(await screen.findByText("Effacer l'historique"));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByText("Garder et effacer"));
    await waitFor(() => expect(mocked.clearHistory).toHaveBeenCalled());
    expect(mocked.addFavorite).toHaveBeenCalledWith(expect.objectContaining({ to: "Place d'Italie" }));
  });

  it("signale un effacement qui a échoué", async () => {
    mocked.fetchHistory.mockResolvedValue([done]);
    mocked.clearHistory.mockRejectedValue(new Error("HTTP 500"));
    render(<FavoritesPage />);
    openHistory();
    fireEvent.click(await screen.findByText("Effacer l'historique"));
    fireEvent.click(await screen.findByText("Effacer"));
    expect(await screen.findByText(/n'a pas été effacé/)).toBeInTheDocument();
  });

  it("préremplit la recherche pour un ancien trajet sans coordonnées", () => {
    expect(replayHref({ id: "h1", from: "Gare de Lyon", to: "Place d'Italie" })).toMatch(
      /^\/search\?originLabel=Gare\+de\+Lyon&destLabel=Place/,
    );
  });
});
