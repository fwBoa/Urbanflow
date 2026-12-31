"use client";

import { useCallback, useEffect, useState } from "react";
import { apiService } from "@/services/api";
import type { JourneyResult } from "@/services/api";
import type { TripPoint } from "@/lib/openTrip";
import { cacheLastTrip, getCachedLastTrip } from "@/services/offlineDb";

/** Modes proposés par défaut : tout sauf le Vélib', qui se demande. */
const DEFAULT_MODES = "metro,rer,tram,bus,transilien";

function readStored(tripId: string | null): JourneyResult | null {
  if (!tripId || typeof window === "undefined") return null;
  try {
    const stored = sessionStorage.getItem(`uf:trip:${tripId}`);
    const trip = stored ? (JSON.parse(stored) as JourneyResult) : null;
    return trip?.segments?.length ? trip : null;
  } catch {
    return null;
  }
}

/** Modes du trajet choisi, pour qu'un recalcul n'en propose pas d'autres. */
export function tripModes(trip: JourneyResult): string {
  const modes = new Set<string>();
  for (const segment of trip.segments) {
    if (segment.type === "velib") modes.add("velib");
    if (segment.type !== "transit") continue;
    const mode = (segment.mode ?? "").toLowerCase();
    if (mode.includes("rer")) modes.add("rer");
    else if (/m[ée]tro/.test(mode)) modes.add("metro");
    else if (/transilien|train/.test(mode)) modes.add("transilien");
    else if (mode.includes("tram")) modes.add("tram");
    else if (mode.includes("bus")) modes.add("bus");
  }
  return modes.size > 0 ? [...modes].join(",") : DEFAULT_MODES;
}

const linesOf = (trip: JourneyResult) =>
  trip.segments.flatMap((s) => (s.type === "transit" ? [s.lineName] : [])).join();

/**
 * Trajet affiché : celui choisi dans les résultats, sinon recalculé depuis
 * l'adresse de la page. À défaut des deux, `missing` : jamais de faux trajet.
 */
export function useTrip(
  tripId: string | null,
  origin: TripPoint | null,
  destination: TripPoint | null,
  label?: string,
) {
  const [trip, setTrip] = useState<JourneyResult | null>(() => readStored(tripId));
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(false);
  const canCompute = Boolean(origin && destination);

  const save = useCallback(
    (next: JourneyResult) => {
      setTrip(next);
      setOffline(false);
      try {
        if (tripId) sessionStorage.setItem(`uf:trip:${tripId}`, JSON.stringify(next));
      } catch {
        // Stockage plein : le trajet reste affiché jusqu'au rechargement.
      }
    },
    [tripId],
  );

  // Garde une copie consultable hors ligne, d'où que vienne le trajet.
  useEffect(() => {
    if (!trip || offline || !origin || !destination) return;
    void cacheLastTrip(origin.lat, origin.lon, destination.lat, destination.lon, trip, label);
  }, [trip, offline, origin, destination, label]);

  useEffect(() => {
    if (trip || failed || !origin || !destination) return;
    const controller = new AbortController();
    apiService
      .searchJourney(
        {
          originLat: origin.lat,
          originLon: origin.lon,
          destLat: destination.lat,
          destLon: destination.lon,
        },
        controller.signal,
      )
      .then((results) => {
        if (controller.signal.aborted) return;
        if (results?.[0]?.segments?.length) save(results[0]);
        else setFailed(true);
      })
      .catch(async () => {
        if (controller.signal.aborted) return;
        const cached = (await getCachedLastTrip(
          origin.lat,
          origin.lon,
          destination.lat,
          destination.lon,
        )) as JourneyResult | null;
        if (controller.signal.aborted) return;
        if (cached?.segments?.length) {
          setTrip(cached);
          setOffline(true);
        } else {
          setFailed(true);
        }
      });
    return () => controller.abort();
  }, [trip, failed, origin, destination, save]);

  // Ouvert depuis un favori, le trajet s'affiche d'après les horaires prévus. Le
  // temps réel le remplace dès qu'il arrive, par les mêmes lignes si possible.
  const isPreview = trip?.preview ?? false;
  const previewLines = trip && isPreview ? linesOf(trip) : "";
  useEffect(() => {
    if (!isPreview || !origin || !destination) return;
    const controller = new AbortController();
    apiService
      .searchJourney(
        {
          originLat: origin.lat,
          originLon: origin.lon,
          destLat: destination.lat,
          destLon: destination.lon,
        },
        controller.signal,
      )
      .then((results) => {
        const live = results.filter((j) => !j.scheduled && !j.isFallback);
        const next = live.find((j) => linesOf(j) === previewLines) ?? live[0];
        if (next && !controller.signal.aborted) save(next);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [isPreview, previewLines, origin, destination, save]);

  return {
    trip,
    setTrip: save,
    offline,
    loading: !trip && canCompute && !failed,
    missing: !trip && (!canCompute || failed),
    retry: canCompute ? () => setFailed(false) : null,
  };
}
