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
}

/**
 * Hook pour accéder à la géolocalisation du navigateur.
 * Supporte getCurrentPosition (ponctuel) et watchPosition (suivi continu).
 *
 * Le heading exposé combine `position.coords.heading` (GPS) avec la boussole
 * de l'appareil (DeviceOrientationEvent) comme fallback — ce qui est
 * indispensable sur iOS/Safari où le GPS heading est souvent null.
 *
 * Usage:
 *   const { lat, lon, heading, loading, error, watching, locate, startWatch, stopWatch } = useGeolocation();
 */
export function useGeolocation(): GeolocationState & {
  locate: () => void;
  startWatch: () => void;
  stopWatch: () => void;
} {
  const [state, setState] = useState<GeolocationState>({
    lat: null,
    lon: null,
    accuracy: null,
    timestamp: null,
    heading: null,
    speed: null,
    loading: false,
    error: null,
    permission: "unknown",
    watching: false,
  });

  const { heading: deviceHeading } = useDeviceHeading();

  const watchIdRef = useRef<number | null>(null);
  /** Un suivi arrêté pendant la demande d'accord ne doit pas démarrer après. */
  const watchWantedRef = useRef(false);

  const refuse = useCallback(() => {
    setState((s) => ({ ...s, error: "Position non autorisée.", permission: "prompt" }));
  }, []);

  // ─── Position ponctuelle (getCurrentPosition) ──────────────────────
  const readPosition = useCallback(() => {
    if (!navigator.geolocation) {
      setState((s) => ({
        ...s,
        error: "La géolocalisation n'est pas supportée par ce navigateur.",
        permission: "denied",
      }));
      return;
    }

    setState((s) => ({ ...s, loading: true, error: null }));

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setState({
          lat: position.coords.latitude,
          lon: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: position.timestamp,
          heading: position.coords.heading,
          speed: position.coords.speed,
          loading: false,
          error: null,
          permission: "granted",
          watching: false,
        });
      },
      (err) => {
        let message = "Impossible d'obtenir la position.";
        if (err.code === err.PERMISSION_DENIED) message = "Permission de géolocalisation refusée.";
        else if (err.code === err.POSITION_UNAVAILABLE) message = "Position indisponible.";
        else if (err.code === err.TIMEOUT) message = "Délai de géolocalisation dépassé.";
        setState((s) => ({
          ...s,
          loading: false,
          error: message,
          permission: err.code === err.PERMISSION_DENIED ? "denied" : "prompt",
        }));
      },
      { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 }
    );
  }, []);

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
        setState({
          lat: position.coords.latitude,
          lon: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: position.timestamp,
          heading: position.coords.heading,
          speed: position.coords.speed,
          loading: false,
          error: null,
          permission: "granted",
          watching: true,
        });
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
    if (!hasGeolocConsent()) return;

    if (navigator.permissions) {
      navigator.permissions
        .query({ name: "geolocation" as PermissionName })
        .then((result) => {
          if (result.state === "granted") {
            locate();
          }
          setState((s) => ({ ...s, permission: result.state }));
        })
        .catch(() => {});
    }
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
