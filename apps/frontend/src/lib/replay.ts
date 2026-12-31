import type { TripPoint } from "@/lib/openTrip";

interface SavedTrip {
  id: string;
  from: string;
  to: string;
  origin?: TripPoint;
  destination?: TripPoint;
}

/** Adresse qui recalcule un trajet enregistré, au départ de maintenant. */
export function replayHref({ id, from, to, origin, destination }: SavedTrip): string {
  if (origin && destination) {
    const params = new URLSearchParams({
      originLat: String(origin.lat),
      originLon: String(origin.lon),
      destLat: String(destination.lat),
      destLon: String(destination.lon),
    });
    if (to && to !== "Arrivée") params.set("destLabel", to);
    return `/trip/${id}?${params}`;
  }
  // Anciens enregistrements sans coordonnées : on préremplit la recherche.
  const params = new URLSearchParams();
  if (from && from !== "Départ") params.set("originLabel", from);
  if (to && to !== "Arrivée") params.set("destLabel", to);
  return params.size > 0 ? `/search?${params}` : "/search";
}
