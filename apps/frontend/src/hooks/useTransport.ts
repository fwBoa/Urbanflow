"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { apiService } from "@/services/api";
import { getCachedNearbyStops, cacheNearbyStops } from "@/services/offlineDb";
import type {
  PrimStop,
  PrimVelibStation,
  NearbyVelibStation,
  JourneyResult,
  GeocodeResult,
  ReverseGeocodeResult,
  RealtimeAlert,
  StopDeparture,
  NearbyStop,
} from "@/services/api";

// Re-export pour rétro-compat
export type { NearbyVelibStation } from "@/services/api";

// ─── Generic API data hook (DRY) ───────────────────────────────────
/**
 * Hook générique pour fetch des données API avec loading/error.
 * Factorise le pattern useState/useEffect/then/catch/finally répété
 * dans tous les hooks de données.
 */
function useApiData<T>(
  fetchFn: (signal?: AbortSignal) => Promise<T>,
  defaultValue: T,
  deps: React.DependencyList,
  initialLoading = true,
) {
  const [data, setData] = useState<T>(defaultValue);
  const [loading, setLoading] = useState(initialLoading);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // Synchronous loading state before async fetch — standard data-fetching pattern.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    fetchFn(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setError(null);
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        setError(err.message);
        setData(defaultValue);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, setData, loading, error };
}

/**
 * Re-exécute une callback à intervalle régulier, avec trois garde-fous :
 * - la page doit être **visible** (onglet en arrière-plan → pause) ;
 * - le navigateur doit être **en ligne** (offline → pause, reprise au retour) ;
 * - les appels se chevauchent jamais (si un fetch dépasse l'intervalle, le
 *   tick suivant est sauté).
 *
 * Usage : rafraîchissement léger des données temps réel (alertes) sans
 * infrastructure SSE. Intervalle typique : 60 000 ms.
 */
export function usePolling(callback: () => void, intervalMs: number) {
  const savedCallback = useRef(callback);

  // Toujours la dernière version de la callback (sans relancer l'effet).
  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    if (intervalMs <= 0) return;
    let running = false;
    const tick = () => {
      if (running || document.hidden || !navigator.onLine) return;
      running = true;
      try {
        savedCallback.current();
      } finally {
        running = false;
      }
    };
    const id = setInterval(tick, intervalMs);
    // Re-fetch immédiat au retour sur l'onglet / au retour du réseau :
    // l'utilisateur revient précisément pour voir du frais.
    const onVisible = () => {
      if (!document.hidden) tick();
    };
    const onOnline = () => tick();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [intervalMs]);
}

// ─── Lines by Mode ──────────────────────────────────────────────────
export interface LineByMode {
  id: string;
  name: string;
  shortName: string;
  color: string;
  status: string;
}

export interface LinesByMode {
  metro: LineByMode[];
  rer: LineByMode[];
  tram: LineByMode[];
  transilien: LineByMode[];
}

export function useLinesByMode() {
  const { data: linesByMode, loading, error } = useApiData<LinesByMode>(
    (signal) => apiService.getLinesByMode(signal),
    { metro: [], rer: [], tram: [], transilien: [] },
    [],
  );
  return { linesByMode, loading, error };
}

// ─── Stops search ──────────────────────────────────────────────────
export function useStopSearch(query: string, limit = 10) {
  const [stops, setStops] = useState<PrimStop[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const search = useCallback(
    async (q: string) => {
      abortRef.current?.abort();
      if (!q || q.length < 2) {
        setStops([]);
        setLoading(false);
        setError(null);
        abortRef.current = null;
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        const data = await apiService.searchStops(q, limit, controller.signal);
        if (controller.signal.aborted) return;
        setStops(data.results || []);
        setError(null);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
        setStops([]);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          abortRef.current = null;
        }
      }
    },
    [limit],
  );

  useEffect(() => {
    const timer = setTimeout(() => search(query), 300);
    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [query, search]);

  return { stops, loading, error };
}

// ─── Vélib' stations (liste brute filtrée Paris) ───────────────────
export function useVelibStations(limit = 50) {
  const { data: stations, loading, error } = useApiData<PrimVelibStation[]>(
    (signal) =>
      apiService.getVelibStations(limit, 0, signal).then((d) =>
        (d.results || []).filter(
          (s) =>
            s.status === "OPEN" &&
            s.position.lat > 48.7 &&
            s.position.lat < 49.0 &&
            s.position.lon > 2.1 &&
            s.position.lon < 2.6,
        ),
      ),
    [],
    [limit],
  );
  return { stations, loading, error };
}

// ─── Vélib' proches (F4) ──────────────────────────────────────────
export function useNearbyVelib(lat: number | null, lon: number | null, radiusKm = 2, limit = 10) {
  const { data: stations, loading, error } = useApiData<NearbyVelibStation[]>(
    (signal) => {
      if (lat === null || lon === null) return Promise.resolve([]);
      return apiService
        .getNearbyVelibStations(lat, lon, radiusKm, limit, signal)
        .then((d) => d.stations || []);
    },
    [],
    [lat, lon, radiusKm, limit],
    false,
  );

  if (lat === null || lon === null) {
    return { stations: [] as NearbyVelibStation[], loading: false, error: null };
  }

  return { stations, loading, error };
}

// ─── Geocoding — Recherche d'adresses ──────────────────────────────
export function useGeocode(query: string, limit = 5) {
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const search = useCallback(
    async (q: string) => {
      abortRef.current?.abort();
      if (!q || q.length < 3) {
        setResults([]);
        setLoading(false);
        setError(null);
        abortRef.current = null;
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        const data = await apiService.geocode(q, limit, controller.signal);
        if (controller.signal.aborted) return;
        setResults(data.results || []);
        setError(null);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
        setResults([]);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          abortRef.current = null;
        }
      }
    },
    [limit],
  );

  useEffect(() => {
    const timer = setTimeout(() => search(query), 400);
    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [query, search]);

  return { results, loading, error };
}

// ─── Reverse Geocoding — Coordonnées → adresse ─────────────────────
export function useReverseGeocode() {
  const [result, setResult] = useState<ReverseGeocodeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const reverseGeocode = useCallback(async (lat: number, lon: number) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const data = await apiService.reverseGeocode(lat, lon, controller.signal);
      if (controller.signal.aborted) return null;
      setResult(data);
      return data;
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return null;
      setError(err instanceof Error ? err.message : String(err));
      setResult(null);
      return null;
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        abortRef.current = null;
      }
    }
  }, []);

  return { result, loading, error, reverseGeocode };
}

// ─── OSRM Routing — Géométrie réelle ───────────────────────────────
export function useRoute() {
  const [geometry, setGeometry] = useState<[number, number][]>([]);
  const [distance, setDistance] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const fetchRoute = useCallback(
    async (
      originLat: number,
      originLon: number,
      destLat: number,
      destLon: number,
      profile?: "foot" | "bike" | "car",
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);
      try {
        const data = await apiService.getRoute(
          {
            originLat,
            originLon,
            destLat,
            destLon,
            profile,
          },
          controller.signal,
        );
        // OSRM GeoJSON: [lon, lat] → Leaflet: [lat, lon]
        const coords = data.geometry.coordinates.map(
          (c: [number, number]) => [c[1], c[0]] as [number, number],
        );
        if (controller.signal.aborted) return [];
        setGeometry(coords);
        setDistance(data.distance);
        setDuration(data.duration);
        return coords;
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") return [];
        setError(err instanceof Error ? err.message : String(err));
        setGeometry([]);
        return [];
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          abortRef.current = null;
        }
      }
    },
    [],
  );

  return { geometry, distance, duration, loading, error, fetchRoute };
}

// ─── Realtime alerts ───────────────────────────────────────────────
// Rafraîchissement : fetch au montage + polling 60 s (page visible et
// en ligne uniquement — voir usePolling). Le backend interroge Navitia
// à chaque requête : le polling suffit à garder l'écran frais ; pas de
// SSE (complexité non justifiée pour de la data perturbation).
export const ALERTS_POLL_INTERVAL = 60_000;

export function useRealtimeAlerts() {
  const [fetchStamp, setFetchStamp] = useState(0);
  const { data: alerts, loading, error } = useApiData<RealtimeAlert[]>(
    (signal) => apiService.getRealtimeAlerts(signal),
    [],
    // Re-déclenche le fetch initial à chaque stamp de polling.
    [fetchStamp],
  );

  usePolling(() => setFetchStamp((s) => s + 1), ALERTS_POLL_INTERVAL);

  return { alerts: alerts || [], loading, error };
}

// ─── Prochains départs par arrêt ───────────────────────────────────
/**
 * @param refreshMs Rafraîchit la liste à cet intervalle (0 : jamais).
 */
export function useStopTimes(stopId: string | null, limit = 5, refreshMs = 0) {
  const [refreshStamp, setRefreshStamp] = useState(0);
  usePolling(() => setRefreshStamp((n) => n + 1), refreshMs);
  const { data: result, loading, error } = useApiData<{ departures: StopDeparture[] }>(
    (signal) => {
      if (!stopId) return Promise.resolve({ departures: [] });
      return apiService.getStopTimes(stopId, limit, signal);
    },
    { departures: [] },
    [stopId, limit, refreshStamp],
    false,
  );

  if (!stopId) {
    return { departures: [] as StopDeparture[], loading: false, error: null };
  }

  return { departures: result?.departures || [], loading, error };
}

// ─── Nearby stops (avec cache offline IndexedDB) ───────────────────
export function useNearbyStops(lat: number | null, lon: number | null, radiusKm = 0.5, limit = 10) {
  const [stops, setStops] = useState<NearbyStop[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (lat === null || lon === null) {
      /* eslint-disable react-hooks/set-state-in-effect */
      setStops([]);
      setLoading(false);
      setError(null);
      /* eslint-enable react-hooks/set-state-in-effect */
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);

    const doFetch = async () => {
      try {
        // 1. Try cache first for instant offline display
        const cached = await getCachedNearbyStops(lat, lon, radiusKm, limit);
        if (cached && !cancelled && !controller.signal.aborted) {
          setStops(cached as NearbyStop[]);
        }

        // 2. Fetch from network
        const result = await apiService.getNearbyStops(lat, lon, radiusKm, limit, controller.signal);
        if (!cancelled && !controller.signal.aborted) {
          const fresh = result?.stops || [];
          setStops(fresh);
          setError(null);
          await cacheNearbyStops(lat, lon, radiusKm, limit, fresh);
        }
      } catch (err: unknown) {
        if (!cancelled && !controller.signal.aborted && !(err instanceof Error && err.name === "AbortError")) {
          setError(err instanceof Error ? err.message : String(err));
          // Keep cached data if available — already set above
        }
      } finally {
        if (!cancelled && !controller.signal.aborted) setLoading(false);
      }
    };

    doFetch();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [lat, lon, radiusKm, limit]);

  return { stops, loading, error };
}

// ─── Shape lazy load (trajectoire réelle) ──────────────────────────
export function useShape(shapeId: string | null) {
  const { data, loading, error } = useApiData<{
    shapeId: string;
    points: Array<{ lat: number; lon: number; seq: number }>;
  }>(
    (signal) => {
      if (!shapeId) return Promise.resolve({ shapeId: "", points: [] });
      return apiService.getShape(shapeId, signal);
    },
    { shapeId: "", points: [] },
    [shapeId],
    false,
  );
  return { points: data?.points || [], loading, error };
}

// ─── Journey search ───────────────────────────────────────────────
export function useJourney(
  origin: { lat: number; lon: number } | null,
  destination: { lat: number; lon: number } | null,
  departureTime?: string,
  modes?: string[],
  wheelchairAccessible?: boolean,
) {
  const modesParam = modes?.join(",");
  // Clé de la demande en cours. Les résultats la portent aussi : on ne montre
  // jamais les trajets d'une recherche précédente sous une autre destination.
  const key =
    origin && destination
      ? [
          origin.lat,
          origin.lon,
          destination.lat,
          destination.lon,
          departureTime ?? "",
          modesParam ?? "",
          Boolean(wheelchairAccessible),
        ].join("|")
      : "";
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const { data, loading, error } = useApiData<{ key: string; journeys: JourneyResult[] }>(
    (signal) => {
      if (!origin || !destination) return Promise.resolve({ key, journeys: [] });
      return apiService
        .searchJourney(
          {
            originLat: origin.lat,
            originLon: origin.lon,
            destLat: destination.lat,
            destLon: destination.lon,
            departureTime,
            modes: modesParam,
            wheelchairAccessible,
          },
          signal,
        )
        .then((d) => ({ key, journeys: Array.isArray(d) ? d : [] }));
    },
    { key: "", journeys: [] },
    [key, attempt],
    false,
  );

  if (!key) {
    return { journeys: [] as JourneyResult[], loading: false, error: null, retry };
  }

  const settled = data.key === key;
  return {
    journeys: settled ? data.journeys : [],
    loading: loading || (!settled && !error),
    error: loading ? null : error,
    retry,
  };
}
