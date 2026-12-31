"use client";

import { useEffect, useState } from "react";
import { apiService } from "@/services/api";
import type { JourneyResult } from "@/services/api";
import type { TripPoint } from "@/lib/openTrip";

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; journey: JourneyResult | null }>();

/**
 * Trajet qui arrive le plus tôt en partant maintenant, d'après les horaires
 * prévus. Le temps réel est demandé à l'ouverture du trajet.
 */
export function useTripPreview(
  origin?: TripPoint,
  destination?: TripPoint,
): { journey: JourneyResult | null; loading: boolean } {
  const key =
    origin && destination
      ? [origin.lat, origin.lon, destination.lat, destination.lon].join("|")
      : "";
  const [result, setResult] = useState<{ key: string; journey: JourneyResult | null } | null>(null);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const [originLat, originLon, destLat, destLon] = key.split("|").map(Number);

    const load = async (): Promise<JourneyResult | null> => {
      const cached = cache.get(key);
      if (cached && Date.now() - cached.at < TTL_MS) return cached.journey;
      const found = await apiService.searchJourney(
        { originLat, originLon, destLat, destLon, scheduled: true },
        controller.signal,
      );
      // Un trajet estimé n'a pas d'horaire : on ne promet pas d'arrivée. Le
      // serveur trie les autres par heure d'arrivée.
      const journey = found.find((j) => !j.isFallback) ?? null;
      cache.set(key, { at: Date.now(), journey });
      return journey;
    };

    load()
      .catch(() => null)
      .then((journey) => {
        if (!controller.signal.aborted) setResult({ key, journey });
      });
    return () => controller.abort();
  }, [key]);

  const settled = result?.key === key;
  return { journey: settled ? result.journey : null, loading: Boolean(key) && !settled };
}
