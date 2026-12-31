import type { TripPoint } from "@/lib/openTrip";

export interface RecentTrip {
  from: TripPoint & { label: string };
  to: TripPoint & { label: string };
}

const KEY = "urbanflow_recents";
const MAX = 6;

/**
 * Dernières recherches, gardées sur l'appareil. Elles étaient enregistrées
 * comme des trajets effectués, ce qui gonflait les statistiques du profil.
 */
export function getRecentTrips(): RecentTrip[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored)
      ? stored.filter((t): t is RecentTrip => Boolean(t?.from?.label && t?.to?.label))
      : [];
  } catch {
    return [];
  }
}

export function rememberTrip(trip: RecentTrip): void {
  try {
    const others = getRecentTrips().filter(
      (t) => t.from.label !== trip.from.label || t.to.label !== trip.to.label,
    );
    localStorage.setItem(KEY, JSON.stringify([trip, ...others].slice(0, MAX)));
  } catch {
    // Stockage indisponible : la recherche fonctionne sans historique.
  }
}

export function forgetRecentTrips(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Rien à effacer.
  }
}
