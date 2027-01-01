"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { hasGeolocConsent, withGeolocConsent } from "@/lib/consent";
import { useDeviceHeading } from "./useDeviceHeading";

export interface GeolocationState {
  lat: number | null;
  lon: number | null;
  accuracy: number | null;
  /** Date de la mesure : distingue une position fraîche d'une ancienne. */
  timestamp: number | null;
  heading: number | null;      // Direction en degrés (0-360)
  speed: number | null;         // Vitesse en m/s
  loading: boolean;
  error: string | null;
  permission: "granted" | "denied" | "prompt" | "unknown";
  watching: boolean;            // watchPosition actif ?
  /** On ne sait pas encore où centrer l'écran : ni position, ni refus. */
  pending: boolean;
}

/** Une position de moins de deux minutes sert d'un écran à l'autre. */
const FRESH_MS = 2 * 60_000;
/** Passé ce délai sans réponse du GPS, l'écran s'affiche sans position. */
const PATIENCE_MS = 4000;
/** Au-delà, la position approximative ne dit plus dans quelle ville on est. */
const MAX_APPROX_M = 1500;

/** Dernière position précise, en mémoire seulement : elle disparaît avec la page. */
let lastFix: { position: GeolocationPosition; at: number } | null = null;

const remember = (position: GeolocationPosition) => {
  lastFix = { position, at: Date.now() };
};
const recentFix = () =>
  lastFix && Date.now() - lastFix.at < FRESH_MS && hasGeolocConsent() ? lastFix.position : null;

function fromFix({ coords, timestamp }: GeolocationPosition) {
  return {
    lat: coords.latitude,
    lon: coords.longitude,
    accuracy: coords.accuracy,
    timestamp,
    heading: coords.heading,
    speed: coords.speed,
    error: null,
    permission: "granted" as const,
    pending: false,
  };
}

/** Une trentaine de mètres : inutile de redemander les mêmes arrêts. */
const samePlace = (s: GeolocationState, { coords }: GeolocationPosition) =>
  s.lat !== null &&
  s.lon !== null &&
  Math.abs(s.lat - coords.latitude) < 0.0003 &&
  Math.abs(s.lon - coords.longitude) < 0.0004;

/**
 * Hook pour accéder à la géolocalisation du navigateur.
 * Supporte getCurrentPosition (ponctuel) et watchPosition (suivi continu).
 *
 * Le heading exposé combine `position.coords.heading` (GPS) avec la boussole
 * de l'appareil (DeviceOrientationEvent) comme fallback — ce qui est
 * indispensable sur iOS/Safari où le GPS heading est souvent null.
 *
 * `approximate` montre d'abord la position approximative de l'appareil, connue
 * presque aussitôt, puis l'affine. Pour centrer une carte, pas pour partir d'un
 * point précis.
 *
 * Usage:
 *   const { lat, lon, heading, loading, error, watching, locate, startWatch, stopWatch } = useGeolocation();
 */
export function useGeolocation({ approximate = false } = {}): GeolocationState & {
  locate: () => void;
  startWatch: () => void;
  stopWatch: () => void;
} {
  const [state, setState] = useState<GeolocationState>(() => {
    const known = recentFix();
    return {
      lat: null,
      lon: null,
      accuracy: null,
      timestamp: null,
      heading: null,
      speed: null,
      loading: false,
      error: null,
      permission: "unknown",
      pending: true,
      ...(known && fromFix(known)),
      watching: false,
    };
  });

  const { heading: deviceHeading } = useDeviceHeading();

  const watchIdRef = useRef<number | null>(null);
  /** Un suivi arrêté pendant la demande d'accord ne doit pas démarrer après. */
  const watchWantedRef = useRef(false);

  const refuse = useCallback(() => {
    setState((s) => ({ ...s, error: "Position non autorisée.", permission: "prompt", pending: false }));
  }, []);

  // ─── Position ponctuelle (getCurrentPosition) ──────────────────────
  const readPosition = useCallback(() => {
    if (!navigator.geolocation) {
      setState((s) => ({
        ...s,
        error: "La géolocalisation n'est pas supportée par ce navigateur.",
        permission: "denied",
        pending: false,
      }));
      return;
    }

    setState((s) => ({ ...s, loading: true, error: null }));

    let precise = false;
    let approximated = false;
    if (approximate) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (precise || position.coords.accuracy > MAX_APPROX_M) return;
          approximated = true;
          // Une position déjà affichée est plus sûre que celle-ci.
          setState((s) => (s.lat === null ? { ...s, ...fromFix(position) } : s));
        },
        () => {},
        { enableHighAccuracy: false, timeout: 5000, maximumAge: 5 * 60_000 },
      );
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        precise = true;
        remember(position);
        setState((s) => ({
          ...s,
          ...fromFix(position),
          ...(samePlace(s, position) && { lat: s.lat, lon: s.lon }),
          loading: false,
          watching: false,
        }));
      },
      (err) => {
        let message = "Impossible d'obtenir la position.";
        if (err.code === err.PERMISSION_DENIED) message = "Permission de géolocalisation refusée.";
        else if (err.code === err.POSITION_UNAVAILABLE) message = "Position indisponible.";
        else if (err.code === err.TIMEOUT) message = "Délai de géolocalisation dépassé.";
        setState((s) => ({
          ...s,
          loading: false,
          pending: false,
          error: approximated ? null : message,
          permission: err.code === err.PERMISSION_DENIED ? "denied" : "prompt",
        }));
      },
      { enableHighAccuracy: true, timeout: 30000, maximumAge: 10_000 }
    );
  }, [approximate]);

  const locate = useCallback(() => withGeolocConsent(readPosition, refuse), [readPosition, refuse]);

  // ─── Suivi continu (watchPosition) ─────────────────────────────────
  const beginWatch = useCallback(() => {
    if (!navigator.geolocation || !watchWantedRef.current) return;

    // Arrêter un watch existant
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }

    setState((s) => ({ ...s, loading: true, error: null, watching: true }));

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        remember(position);
        setState({ ...fromFix(position), loading: false, watching: true });
      },
      (err) => {
        let message = "Suivi GPS interrompu.";
        if (err.code === err.PERMISSION_DENIED) message = "Permission de géolocalisation refusée.";
        setState((s) => ({
          ...s,
          loading: false,
          error: message,
          watching: false,
          permission: err.code === err.PERMISSION_DENIED ? "denied" : s.permission,
        }));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
    );
  }, []);

  const startWatch = useCallback(() => {
    watchWantedRef.current = true;
    withGeolocConsent(beginWatch, refuse);
  }, [beginWatch, refuse]);

  const stopWatch = useCallback(() => {
    watchWantedRef.current = false;
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setState((s) => ({ ...s, watching: false }));
  }, []);

  // ─── Auto-locate si permission déjà accordée ET consentement RGPD ───
  useEffect(() => {
    // ─── RGPD: Ne pas auto-localiser sans consentement explicite ───
    const settle = () => setState((s) => (s.pending ? { ...s, pending: false } : s));
    if (!hasGeolocConsent()) {
      settle();
      return;
    }
    // Une position obtenue pendant cette visite : l'appareil a déjà dit oui, même
    // si Safari continue d'annoncer « prompt ».
    if (recentFix()) {
      locate();
      return;
    }
    if (!navigator.permissions) {
      settle();
      return;
    }
    const patience = setTimeout(settle, PATIENCE_MS);
    navigator.permissions
      .query({ name: "geolocation" as PermissionName })
      .then((result) => {
        if (result.state === "granted") locate();
        else settle();
        setState((s) => ({ ...s, permission: result.state }));
      })
      .catch(settle);
    return () => clearTimeout(patience);
  }, [locate]);

  // ─── Nettoyage au démontage ────────────────────────────────────────
  useEffect(() => {
    return () => {
      watchWantedRef.current = false;
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  return {
    ...state,
    // Fallback sur la boussole de l'appareil quand le GPS ne fournit pas de heading.
    heading: state.heading ?? deviceHeading,
    locate,
    startWatch,
    stopWatch,
  };
}
