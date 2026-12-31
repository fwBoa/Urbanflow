"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { groupStops } from "@/lib/nearby";
import { apiService } from "@/services/api";
import { getCachedNearbyStops, cacheNearbyStops } from "@/services/offlineDb";
import type {
  PrimStop,
  NearbyVelibStation,
  JourneyResult,
  GeocodeResult,
  ReverseGeocodeResult,
  RealtimeAlert,
  StopDeparture,
  LastDeparture,
  ElevatorAlert,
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
/** Au kilomètre près : assez pour départager deux « Mairie », sans relancer à chaque pas. */
const roughly = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);

export function useStopSearch(query: string, lat: number | null = null, lon: number | null = null) {
  const nearLat = roughly(lat);
  const nearLon = roughly(lon);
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
        const near = nearLat !== null && nearLon !== null ? { lat: nearLat, lon: nearLon } : undefined;
        const data = await apiService.searchStops(q, 10, controller.signal, near);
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
    [nearLat, nearLon],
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

// ─── Vélib' proches (F4) ──────────────────────────────────────────
export function useNearbyVelib(
  lat: number | null,
  lon: number | null,
  radiusKm = 2,
  limit = 10,
  refreshMs = 0,
) {
  const [refreshStamp, setRefreshStamp] = useState(0);
  usePolling(() => setRefreshStamp((n) => n + 1), refreshMs);
  const { data: stations, loading, error } = useApiData<NearbyVelibStation[]>(
    (signal) => {
      if (lat === null || lon === null) return Promise.resolve([]);
      return apiService
        .getNearbyVelibStations(lat, lon, radiusKm, limit, signal)
        .then((d) => d.stations || []);
    },
    [],
    [lat, lon, radiusKm, limit, refreshStamp],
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
/** Le serveur garde l'état du trafic 5 minutes : inutile de demander plus souvent. */
export const ALERTS_POLL_INTERVAL = 2 * 60_000;
const NO_ALERTS: RealtimeAlert[] = [];

/** Ascenseurs en panne, demandés seulement à l'ouverture de la liste. */
export function useElevators() {
  const { data, loading, error } = useApiData<ElevatorAlert[]>(
    (signal) => apiService.getElevators(signal),
    [],
    [],
  );
  return { elevators: data, loading, error };
}

/**
 * État du trafic. En cas d'échec, `error` est renseigné : une liste vide
 * signifie seulement « rien à signaler » quand la réponse est bien arrivée.
 */
export function useRealtimeAlerts(line?: string) {
  const [fetchStamp, setFetchStamp] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const refresh = useCallback(() => setFetchStamp((s) => s + 1), []);
  const { data: alerts, loading, error } = useApiData<RealtimeAlert[] | null>(
    async (signal) => {
      const result = await apiService.getRealtimeAlerts(signal, line);
      setUpdatedAt(new Date());
      return result;
    },
    null,
    [fetchStamp, line],
  );

  usePolling(refresh, ALERTS_POLL_INTERVAL);

  return {
    alerts: alerts ?? NO_ALERTS,
    // Pendant un rafraîchissement, l'état connu reste affiché.
    loading: loading && alerts === null,
    error: loading && alerts === null ? null : error,
    updatedAt,
    refresh,
  };
}

// ─── Prochains départs par arrêt ───────────────────────────────────
/**
 * Prochains départs d'un lieu, tous quais confondus.
 *
 * @param refreshMs Rafraîchit la liste à cet intervalle (0 : jamais).
 * @param withLast Joint le dernier passage de la journée.
 */
export function useDepartures(stopIds: string[], refreshMs = 0, withLast = false) {
  const [refreshStamp, setRefreshStamp] = useState(0);
  usePolling(() => setRefreshStamp((n) => n + 1), refreshMs);
  const key = stopIds.join(",");
  const { data, loading, error } = useApiData<{
    departures: StopDeparture[];
    last: LastDeparture[];
  }>(
    async (signal) => {
      const result = await apiService.getStopTimes(key, 20, signal, withLast);
      return { departures: result.departures ?? [], last: result.lastDepartures ?? [] };
    },
    { departures: [], last: [] },
    [key, refreshStamp, withLast],
  );
  return { ...data, loading, error };
}

// ─── Nearby stops (avec cache offline IndexedDB) ───────────────────
export function useNearbyStops(lat: number | null, lon: number | null, radiusKm = 0.5, max = 6) {
  // Un même lieu compte un arrêt par quai : on en demande plus, puis on regroupe.
  const limit = 40;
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

  const groups = useMemo(
    () => (lat === null || lon === null ? [] : groupStops(stops, { lat, lon }).slice(0, max)),
    [stops, lat, lon, max],
  );
  return { stops: groups, loading, error };
}

// ─── Journey search ───────────────────────────────────────────────
export function useJourney(
  origin: { lat: number; lon: number } | null,
  destination: { lat: number; lon: number } | null,
  departureTime?: string,
  modes?: string[],
  wheelchairAccessible?: boolean,
  avoid?: string,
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
          avoid ?? "",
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
            avoid,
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
