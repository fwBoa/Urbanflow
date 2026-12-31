"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import type { TripPoint } from "@/lib/openTrip";
import { addFavorite, getFavorites, removeFavorite } from "@/services/favorites";
import type { FavoriteJourney } from "@/services/favorites";

export interface FavoriteDraft {
  from: string;
  to: string;
  mode: string;
  modeColor: string;
  duration: string;
  co2: number;
  departureTime?: string;
  origin: TripPoint | null;
  destination: TripPoint | null;
}

const near = (a?: TripPoint, b?: TripPoint | null): boolean =>
  Boolean(a && b && Math.abs(a.lat - b.lat) < 0.001 && Math.abs(a.lon - b.lon) < 0.001);

/** Un favori relie deux lieux : la ligne empruntée peut changer d'un jour à l'autre. */
function matches(favorite: FavoriteJourney, draft: FavoriteDraft): boolean {
  if (favorite.type === "line") return false;
  if (favorite.origin && favorite.destination && draft.origin && draft.destination) {
    return near(favorite.origin, draft.origin) && near(favorite.destination, draft.destination);
  }
  return favorite.from === draft.from && favorite.to === draft.to;
}

export function useTripFavorite(draft: FavoriteDraft | null) {
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const [favorites, setFavorites] = useState<FavoriteJourney[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    getFavorites().then((list) => {
      if (active) setFavorites(list);
    });
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  const match = draft ? favorites.find((f) => matches(f, draft)) : undefined;

  const toggle = useCallback(async () => {
    if (!draft || busy) return;
    if (!isAuthenticated) {
      const back = window.location.pathname + window.location.search;
      router.push(`/login?redirect=${encodeURIComponent(back)}`);
      return;
    }
    setFailed(false);
    setBusy(true);
    try {
      if (match) {
        setFavorites(await removeFavorite(match.id));
      } else {
        const added = await addFavorite({
          ...draft,
          origin: draft.origin ?? undefined,
          destination: draft.destination ?? undefined,
        });
        setFavorites((list) => [...list, added]);
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [draft, busy, isAuthenticated, match, router]);

  return { favorite: Boolean(match), toggle, failed };
}
