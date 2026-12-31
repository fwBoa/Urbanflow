import type { JourneyResult } from "@/services/api";

export interface TripPoint {
  lat: number;
  lon: number;
}

/**
 * Mémorise le trajet choisi et renvoie son adresse.
 *
 * L'identifiant est unique à chaque ouverture : avec un simple rang (« 0 »,
 * « 1 »), un ancien trajet encore en mémoire s'affichait à la place du bon.
 */
export function storeTrip(
  journey: JourneyResult,
  origin: TripPoint,
  destination: TripPoint & { label?: string },
  rank = 0,
): string {
  const id = `t${Date.now().toString(36)}-${rank}`;
  try {
    sessionStorage.setItem(`uf:trip:${id}`, JSON.stringify(journey));
  } catch {
    // Stockage indisponible : la page recalcule depuis les coordonnées.
  }
  const query = new URLSearchParams({
    originLat: String(origin.lat),
    originLon: String(origin.lon),
    destLat: String(destination.lat),
    destLon: String(destination.lon),
  });
  if (destination.label) query.set("destLabel", destination.label);
  return `/trip/${id}?${query}`;
}
