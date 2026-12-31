import { act, fireEvent, render, screen } from "@testing-library/react";
import Welcome from "@/components/welcome/Welcome";
import { hasGeolocConsent } from "@/lib/consent";
import { blend, samplePath, toPath, type Point } from "@/lib/line";
import { finishOpening } from "@/lib/opening";
import { saveShortcut } from "@/lib/shortcuts";

let position = { lat: null as number | null, lon: null as number | null, loading: false, error: null as string | null };
const locate = jest.fn();
const journey = {
  departureTime: "2026-12-31T17:00:00",
  arrivalTime: "2026-12-31T17:10:00",
  durationMinutes: 10,
  transfers: 0,
  segments: [],
};

jest.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: false }) }));
jest.mock("@/hooks/useGeolocation", () => ({ useGeolocation: () => ({ ...position, locate }) }));
jest.mock("@/hooks/useTripPreview", () => ({ useTripPreview: () => ({ journey, loading: false }) }));
jest.mock("@/hooks/useTransport", () => ({
  useNearbyStops: () => ({ stops: [], loading: false, error: null }),
  useDepartures: () => ({ departures: [], loading: false, error: null }),
  useStopSearch: () => ({ stops: [] }),
  useGeocode: () => ({ results: [] }),
}));

const open = async () => {
  const onDone = jest.fn();
  document.documentElement.setAttribute("data-welcome", "");
  const view = render(<Welcome onLeave={jest.fn()} onDone={onDone} />);
  await act(async () => finishOpening(null));
  return { onDone, ...view };
};
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

beforeEach(() => {
  localStorage.clear();
  position = { lat: null, lon: null, loading: false, error: null };
  locate.mockClear();
});

describe("Première utilisation", () => {
  it("montre un trajet avant de demander quoi que ce soit", async () => {
    await open();
    expect(screen.getByRole("heading", { name: "Votre trajet tient sur une ligne" })).toHaveFocus();
    expect(screen.getByText("17:10")).toBeInTheDocument();
    expect(screen.queryByText("Utiliser ma position")).toBeNull();
    expect(localStorage.getItem("urbanflow_consent")).toBeNull();
  });

  it("n'interroge le téléphone qu'après accord", async () => {
    await open();
    await press("Continuer");
    expect(locate).not.toHaveBeenCalled();
    await press("Utiliser ma position");
    expect(hasGeolocConsent()).toBe(true);
    expect(locate).toHaveBeenCalledTimes(1);
  });

  it("laisse continuer sans position", async () => {
    await open();
    await press("Continuer");
    await press("Continuer sans");
    expect(hasGeolocConsent()).toBe(false);
    expect(screen.getByRole("heading", { name: "Rentrez en un geste" })).toBeInTheDocument();
  });

  it("explique quand la position est refusée par le téléphone", async () => {
    position.error = "Permission de géolocalisation refusée.";
    await open();
    await press("Continuer");
    expect(screen.getByText(/Position indisponible/)).toBeInTheDocument();
    await press("Continuer");
    expect(screen.getByRole("heading", { name: "Rentrez en un geste" })).toBeInTheDocument();
  });

  it("propose de terminer dès qu'une adresse est gardée", async () => {
    const { onDone } = await open();
    await press("Continuer");
    await press("Continuer sans");
    expect(screen.getByRole("button", { name: "Plus tard" })).toBeInTheDocument();
    act(() => saveShortcut("home", { lat: 48.88, lon: 2.33, label: "Rue Lepic" }));
    await press("Terminer");
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(document.documentElement).not.toHaveAttribute("data-welcome");
  });

  it("se passe d'un geste, et ne revient pas à la prochaine ouverture", async () => {
    const { onDone } = await open();
    await press("Passer");
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("urbanflow_consent")).not.toBeNull();
    expect(hasGeolocConsent()).toBe(false);
  });
});

describe("La ligne", () => {
  const from: Point[] = [[0, 0], [10, 0], [20, 0]];
  const to: Point[] = [[0, 100], [10, 100], [20, 100]];

  it("part et arrive exactement sur ses deux formes", () => {
    expect(blend(from, to, 0)).toEqual(from);
    expect(blend(from, to, 1)).toEqual(to);
  });

  it("avance par la tête", () => {
    const [tail, , head] = blend(from, to, 0.4);
    expect(head[1]).toBeGreaterThan(tail[1]);
  });

  it("tient dans une place sans hauteur, quand le téléphone est couché", () => {
    const createElementNS = document.createElementNS.bind(document);
    jest.spyOn(document, "createElementNS").mockImplementation((ns: string | null, name: string) =>
      Object.assign(createElementNS(ns, name), {
        getTotalLength: () => 0,
        getPointAtLength: () => {
          throw new Error("tracé vide");
        },
      }),
    );
    expect(samplePath("M-Infinity 0")).toEqual([]);
    jest.restoreAllMocks();
  });

  it("s'écrit comme un tracé SVG", () => {
    expect(toPath(from)).toBe("M0.0 0.0L10.0 0.0L20.0 0.0");
    expect(toPath([])).toBe("");
  });
});
