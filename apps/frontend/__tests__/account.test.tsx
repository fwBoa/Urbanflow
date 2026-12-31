import { act, fireEvent, render, screen } from "@testing-library/react";
import ConsentBanner from "@/components/ConsentBanner";
import { milestoneProgress } from "@/components/MilestoneLine";
import { hasGeolocConsent, saveGeolocConsent, withGeolocConsent } from "@/lib/consent";
import { dayLabel } from "@/lib/days";
import { safeRedirect } from "@/lib/redirect";

jest.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: false }) }));
let pathname = "/";
jest.mock("next/navigation", () => ({ usePathname: () => pathname }));

beforeEach(() => {
  pathname = "/";
  localStorage.clear();
  global.fetch = jest.fn().mockResolvedValue({ ok: true });
});

describe("Accord pour la position", () => {
  it("pose la question à la première visite, sauf sur les pages légales", () => {
    pathname = "/privacy";
    const { rerender } = render(<ConsentBanner />);
    expect(screen.queryByRole("dialog")).toBeNull();
    pathname = "/";
    rerender(<ConsentBanner />);
    expect(screen.getByRole("dialog", { name: "Bienvenue sur UrbanFlow" })).toBeInTheDocument();
  });

  it("après un refus, repose la question quand on demande sa position", async () => {
    saveGeolocConsent(false, false);
    render(<ConsentBanner />);
    expect(screen.queryByRole("dialog")).toBeNull();

    const run = jest.fn();
    const refused = jest.fn();
    act(() => withGeolocConsent(run, refused));
    await act(async () => {
      fireEvent.click(screen.getByText("Autoriser la position"));
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(refused).not.toHaveBeenCalled();
    expect(hasGeolocConsent()).toBe(true);
  });

  it("fermer vaut refus, et l'action en attente est abandonnée", async () => {
    saveGeolocConsent(false, false);
    render(<ConsentBanner />);
    const run = jest.fn();
    const refused = jest.fn();
    act(() => withGeolocConsent(run, refused));
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Fermer"));
    });
    expect(run).not.toHaveBeenCalled();
    expect(refused).toHaveBeenCalledTimes(1);
  });
});

describe("Retour après connexion", () => {
  it("n'accepte qu'une page de l'application", () => {
    expect(safeRedirect("/favorites?x=1")).toBe("/favorites?x=1");
    for (const target of ["//evil.fr", "/\\evil.fr", "https://evil.fr", "javascript:alert(1)", "", null]) {
      expect(safeRedirect(target)).toBe("/");
    }
  });
});

describe("Paliers", () => {
  it("place chaque palier à sa station", () => {
    expect([0, 1, 10, 25, 80].map(milestoneProgress)).toEqual([0, 0, 0.5, 1, 1]);
    expect(milestoneProgress(4)).toBeCloseTo(1 / 6);
  });
});

describe("Jours", () => {
  const now = new Date(2026, 11, 31, 0, 30);
  const at = (...parts: [number, number, number, number]) => dayLabel(new Date(...parts).toISOString(), now);

  it("compte en jours civils, pas en tranches de 24 heures", () => {
    expect(at(2026, 11, 31, 0)).toBe("Aujourd'hui");
    expect(at(2026, 11, 30, 23)).toBe("Hier");
    expect(at(2026, 11, 28, 9)).toBe("Lundi");
    expect(at(2026, 11, 12, 9)).toBe("12 décembre");
    expect(at(2025, 11, 12, 9)).toBe("12 décembre 2025");
  });
});
