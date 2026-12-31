"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useGeolocation } from "@/hooks/useGeolocation";
import { blip, haptic, Immersion, speak, stopSpeaking } from "@/services/immersion";
import {
  currentStop,
  lateness,
  locate,
  MAX_ACCURACY_M,
  remainingMinutes,
  type Fix,
  type Point,
  type TripLeg,
} from "@/lib/guidance";
import { getModeLabel } from "@/lib/modeMeta";

const TICK_MS = 5_000;
/** Une position plus ancienne n'est plus fiable : on est sans doute sous terre. */
const FIX_MAX_AGE_MS = 45_000;

function clockNow(date = new Date()): number {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

function announcement(leg: TripLeg): string {
  if (leg.kind === "walk") {
    return leg.transfer ? "Correspondance. Suivez les panneaux." : `Marchez vers ${leg.to}.`;
  }
  if (leg.shape === "velib") return `Prenez un Vélib' jusqu'à ${leg.to}.`;
  const line = leg.shape === "bus" ? `bus ${leg.code}` : getModeLabel(leg.shape, leg.code);
  return `Prenez le ${line}, direction ${leg.direction}.`;
}

/** Guidage pas à pas : position, étape en cours, annonces et écran allumé. */
export function useGuidance(legs: TripLeg[], destination: Point | null, voice: boolean) {
  const geo = useGeolocation();
  const { startWatch, stopWatch } = geo;
  const [active, setActive] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [clock, setClock] = useState({ minutes: 0, at: 0 });
  const [leg, setLeg] = useState({ index: 0, startedAt: 0 });

  const fix = useMemo<Fix | null>(() => {
    const { lat, lon, accuracy, timestamp } = geo;
    if (lat === null || lon === null || accuracy === null || accuracy > MAX_ACCURACY_M) return null;
    if (timestamp !== null && clock.at - timestamp > FIX_MAX_AGE_MS) return null;
    return { lat, lon, accuracy };
  }, [geo, clock.at]);

  const state = useMemo(
    () =>
      active && legs.length > 0
        ? locate({
            legs,
            legIndex: leg.index,
            now: clock.minutes,
            legStartedAt: leg.startedAt,
            fix,
            destination,
          })
        : null,
    [active, legs, leg, clock.minutes, fix, destination],
  );

  // Ajustements dérivés du calcul, appliqués pendant le rendu : l'écran ne
  // montre jamais une étape déjà terminée.
  if (state && state.legIndex !== leg.index) {
    setLeg({ index: state.legIndex, startedAt: clock.minutes });
  }
  if (state?.arrived && !arrived) setArrived(true);

  const start = useCallback(() => {
    const now = new Date();
    setClock({ minutes: clockNow(now), at: now.getTime() });
    setLeg({ index: 0, startedAt: clockNow(now) });
    setArrived(false);
    setActive(true);
    startWatch();
  }, [startWatch]);

  const stop = useCallback(() => {
    setActive(false);
    stopWatch();
    stopSpeaking();
  }, [stopWatch]);

  /** Choix manuel d'une étape : prime sur l'estimation. */
  const goTo = useCallback((index: number) => {
    setLeg({ index, startedAt: clockNow() });
  }, []);

  const finish = useCallback(() => setArrived(true), []);

  useEffect(() => {
    if (!active) return;
    const tick = () => {
      const now = new Date();
      setClock({ minutes: clockNow(now), at: now.getTime() });
    };
    const id = setInterval(tick, TICK_MS);
    // Téléphone ressorti de la poche : l'écran doit être juste tout de suite.
    const onVisible = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active]);

  // Le système relâche le verrou dès que l'écran se masque : on le redemande.
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let disposed = false;
    const request = async () => {
      if (document.hidden) return;
      try {
        const granted = await navigator.wakeLock.request("screen");
        if (disposed) void granted.release();
        else lock = granted;
      } catch {
        // Refusé (batterie faible) : le guidage continue sans.
      }
    };
    void request();
    document.addEventListener("visibilitychange", request);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release().catch(() => {});
    };
  }, [active]);

  // ─── Annonces ────────────────────────────────────────────────────────
  const voiceRef = useRef(voice);
  useEffect(() => {
    voiceRef.current = voice;
    if (!voice) stopSpeaking();
  }, [voice]);

  const current = active ? legs[leg.index] : undefined;
  useEffect(() => {
    if (current) Immersion.segmentChange(announcement(current), voiceRef.current);
  }, [current]);

  const stopsLeft =
    current?.kind === "ride" && state && !state.waiting && current.stopCount > 0
      ? current.stopCount - currentStop(current, state.fraction)
      : null;
  const alightSoon = stopsLeft !== null && stopsLeft <= 1;
  const alightAt = alightSoon ? current?.to : undefined;
  useEffect(() => {
    if (!alightAt) return;
    haptic([120, 60, 120]);
    blip(740, 0.1);
    if (voiceRef.current) speak(`Descendez au prochain arrêt, ${alightAt}.`);
  }, [alightAt]);

  const offRoute = Boolean(state?.offRoute);
  useEffect(() => {
    if (offRoute) Immersion.offRoute(voiceRef.current);
  }, [offRoute]);

  useEffect(() => {
    if (active && arrived) Immersion.arrived(voiceRef.current);
  }, [active, arrived]);

  const remaining = state ? remainingMinutes(legs, state, clock.minutes) : 0;

  return {
    active,
    arrived,
    state,
    stopsLeft,
    now: clock.minutes,
    remaining,
    late: state ? lateness(legs, state, clock.minutes) : 0,
    fix,
    position:
      geo.lat !== null && geo.lon !== null
        ? { lat: geo.lat, lon: geo.lon, accuracy: geo.accuracy ?? undefined }
        : null,
    heading: geo.heading,
    gpsError: geo.error,
    start,
    stop,
    goTo,
    finish,
  };
}

export type Guidance = ReturnType<typeof useGuidance>;
