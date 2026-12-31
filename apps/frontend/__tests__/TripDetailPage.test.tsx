/**
 * Page d'un trajet : feuille de route, guidage et arrivée.
 *
 * Invariants issus de l'audit : aucun trajet inventé, un CO₂ nul reste nul,
 * et l'arrivée ne s'annonce que si l'on est arrivé.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useParams, useSearchParams } from "next/navigation";
import TripDetailPage from "@/app/trip/[id]/page";
import { apiService } from "@/services/api";
import type { JourneyResult } from "@/services/api";
import { addToHistory } from "@/services/favorites";

const mockGeo = {
  lat: null as number | null,
  lon: null as number | null,
  accuracy: null as number | null,
  timestamp: null as number | null,
  heading: null,
  error: null,
  startWatch: jest.fn(),
  stopWatch: jest.fn(),
};

jest.mock("next/navigation", () => ({
  useParams: jest.fn(),
  useSearchParams: jest.fn(),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn() }),
}));
jest.mock("@/components/AppShell", () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock("@/components/DynamicMap", () => ({
  __esModule: true,
  default: () => <div data-testid="map" />,
}));
jest.mock("@/components/FollowLineButton", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: false }),
}));
jest.mock("@/hooks/useGeolocation", () => ({ useGeolocation: () => ({ ...mockGeo }) }));
jest.mock("@/hooks/useDeviceHeading", () => ({
  useDeviceHeading: () => ({ heading: null, requestPermission: jest.fn() }),
}));
jest.mock("@/hooks/usePrefersReducedMotion", () => ({ usePrefersReducedMotion: () => true }));
jest.mock("@/services/offlineDb", () => ({
  cacheLastTrip: jest.fn().mockResolvedValue(undefined),
  getCachedLastTrip: jest.fn().mockResolvedValue(null),
}));
jest.mock("@/services/favorites", () => ({
  addToHistory: jest.fn().mockResolvedValue(undefined),
  addFavorite: jest.fn(),
  getFavorites: jest.fn().mockResolvedValue([]),
  removeFavorite: jest.fn(),
}));
jest.mock("@/services/api", () => ({
  apiService: { searchJourney: jest.fn(), getShape: jest.fn() },
}));

const searchJourney = apiService.searchJourney as jest.Mock;
const COORDS = "originLat=48.83&originLon=2.37&destLat=48.863&destLon=2.35&destLabel=Rivoli";

const pad = (n: number) => String(n).padStart(2, "0");
/** Horaire relatif à maintenant, pour un trajet encore valable. */
const inMinutes = (offset: number) => {
  const date = new Date(Date.now() + offset * 60_000);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:00`;
};

const trip = (over: Partial<JourneyResult> = {}): JourneyResult => ({
  durationMinutes: 18,
  co2Ggrams: 0,
  transfers: 0,
  distanceKm: 6.7,
  departureTime: inMinutes(0),
  arrivalTime: inMinutes(18),
  segments: [
    {
      type: "walking",
      fromStop: "Tolbiac",
      toStop: "Bibliothèque",
      durationMinutes: 5,
      distanceKm: 0.4,
      co2Ggrams: 0,
      instruction: "",
      geojson: [
        [2.37, 48.83],
        [2.37, 48.834],
      ],
    },
    {
      type: "transit",
      mode: "Métro",
      lineName: "14",
      lineColor: "#62259D",
      fromStop: "Bibliothèque",
      toStop: "Châtelet",
      direction: "Pleyel",
      durationMinutes: 9,
      distanceKm: 6,
      numStops: 4,
      co2Ggrams: 0,
      instruction: "",
      departureTime: inMinutes(5),
      arrivalTime: inMinutes(14),
    },
    {
      type: "walking",
      fromStop: "Châtelet",
      toStop: "Rivoli",
      durationMinutes: 4,
      distanceKm: 0.3,
      co2Ggrams: 0,
      instruction: "",
      geojson: [
        [2.35, 48.86],
        [2.35, 48.863],
      ],
    },
  ],
  ...over,
});

function open(query = COORDS, stored?: JourneyResult) {
  (useParams as jest.Mock).mockReturnValue({ id: "t1" });
  (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams(query));
  if (stored) sessionStorage.setItem("uf:trip:t1", JSON.stringify(stored));
  return render(<TripDetailPage />);
}

beforeEach(() => {
  sessionStorage.clear();
  jest.clearAllMocks();
  Object.assign(mockGeo, { lat: null, lon: null, accuracy: null, timestamp: null });
});

describe("feuille de route", () => {
  it("affiche le trajet choisi, étape par étape", () => {
    open(COORDS, trip());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Trajet vers Rivoli, 18 min");
    expect(screen.getByText("Marchez vers Bibliothèque")).toBeInTheDocument();
    expect(screen.getByText("Direction Pleyel")).toBeInTheDocument();
    expect(screen.getByText("4 arrêts, 9 min")).toBeInTheDocument();
    expect(searchJourney).not.toHaveBeenCalled();
  });

  it("remplace l'aperçu d'un favori par le temps réel, sur les mêmes lignes", async () => {
    const other = trip();
    other.segments = other.segments.map((s) => (s.type === "transit" ? { ...s, lineName: "7", direction: "Villejuif" } : s));
    searchJourney.mockResolvedValue([other, trip({ co2Ggrams: 21 })]);
    open(COORDS, trip({ scheduled: true, preview: true, co2Ggrams: 0 }));
    expect(screen.getByText("Direction Pleyel")).toBeInTheDocument();
    expect(await screen.findByText("21 g de CO₂")).toBeInTheDocument();
    expect(screen.getByText("Direction Pleyel")).toBeInTheDocument();
    expect(searchJourney).toHaveBeenCalledTimes(1);
  });

  it("garde l'aperçu quand le temps réel est indisponible", async () => {
    searchJourney.mockResolvedValue([trip({ scheduled: true, co2Ggrams: 99 })]);
    open(COORDS, trip({ scheduled: true, preview: true, co2Ggrams: 0 }));
    await waitFor(() => expect(searchJourney).toHaveBeenCalledTimes(1));
    expect(screen.getByText("0 g de CO₂")).toBeInTheDocument();
  });

  it("signale un trajet sans temps réel, sans le recalculer", () => {
    open(COORDS, trip({ scheduled: true }));
    expect(screen.getByText("Horaires prévus, sans le temps réel.")).toBeInTheDocument();
    expect(searchJourney).not.toHaveBeenCalled();
  });

  it("affiche 0 g de CO₂ quand le trajet n'en émet pas", () => {
    open(COORDS, trip({ co2Ggrams: 0 }));
    expect(screen.getByText("0 g de CO₂")).toBeInTheDocument();
  });

  it("recalcule le trajet d'un lien partagé", async () => {
    searchJourney.mockResolvedValue([trip()]);
    open();
    expect(screen.getByRole("status")).toHaveTextContent("Calcul de votre trajet");
    expect(await screen.findByText("Direction Pleyel")).toBeInTheDocument();
    expect(searchJourney).toHaveBeenCalledWith(
      {
        originLat: 48.83,
        originLon: 2.37,
        destLat: 48.863,
        destLon: 2.35,
      },
      expect.any(AbortSignal),
    );
  });

  it("n'invente jamais de trajet : ni pendant le calcul, ni sans résultat", async () => {
    searchJourney.mockResolvedValue([]);
    open();
    expect(screen.queryByText(/La Défense/)).not.toBeInTheDocument();
    expect(await screen.findByText("Ce trajet n'est pas disponible")).toBeInTheDocument();
    expect(screen.queryByText(/La Défense/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Réessayer"));
    await waitFor(() => expect(searchJourney).toHaveBeenCalledTimes(2));
  });

  it("propose une recherche quand le lien est incomplet", () => {
    open("");
    expect(screen.getByText("Nouvelle recherche")).toBeInTheDocument();
    expect(searchJourney).not.toHaveBeenCalled();
  });
});

describe("guidage", () => {
  const startGuidance = async () => {
    await act(async () => {
      fireEvent.click(screen.getByText("Démarrer"));
    });
  };

  it("affiche l'arrivée prévue et la première étape", async () => {
    open(COORDS, trip());
    await startGuidance();
    expect(screen.getByRole("region", { name: "Guidage" })).toBeInTheDocument();
    expect(screen.getByText("Vers Bibliothèque")).toBeInTheDocument();
    expect(screen.getByText("Arrivée")).toBeInTheDocument();
  });

  it("s'arrête sans annoncer d'arrivée ni remplir l'historique", async () => {
    open(COORDS, trip());
    await startGuidance();
    fireEvent.click(screen.getByLabelText("Arrêter le guidage"));
    expect(screen.queryByText(/vous y êtes/)).not.toBeInTheDocument();
    expect(screen.getByText("Démarrer")).toBeInTheDocument();
    expect(addToHistory).not.toHaveBeenCalled();
  });

  it("signale qu'on s'éloigne de l'itinéraire", async () => {
    Object.assign(mockGeo, { lat: 48.832, lon: 2.38, accuracy: 8, timestamp: Date.now() });
    open(COORDS, trip());
    await startGuidance();
    expect(screen.getByRole("alert")).toHaveTextContent("Vous vous éloignez de l'itinéraire");
    expect(screen.getByText("Recalculer maintenant")).toBeInTheDocument();
  });

  it("laisse corriger l'étape, puis annonce l'arrivée une fois sur place", async () => {
    const { rerender } = open(COORDS, trip());
    await startGuidance();
    fireEvent.click(screen.getByLabelText("Voir toutes les étapes"));
    fireEvent.click(screen.getAllByText("Je suis à cette étape")[1]);
    expect(screen.queryByText(/vous y êtes/)).not.toBeInTheDocument();

    Object.assign(mockGeo, { lat: 48.863, lon: 2.35, accuracy: 8, timestamp: Date.now() });
    rerender(<TripDetailPage />);
    expect(await screen.findByText(/vous y êtes/)).toBeInTheDocument();
    expect(addToHistory).toHaveBeenCalledTimes(1);
  });

  it("met à jour les horaires quand le départ prévu est passé", async () => {
    searchJourney.mockResolvedValue([trip()]);
    open(COORDS, trip({ departureTime: inMinutes(-40), arrivalTime: inMinutes(-22) }));
    await startGuidance();
    expect(searchJourney).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("region", { name: "Guidage" })).toBeInTheDocument();
  });
});
