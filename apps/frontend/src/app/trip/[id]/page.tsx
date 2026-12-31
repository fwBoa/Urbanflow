"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Heart, Navigation, RotateCw, Share } from "lucide-react";
import AppShell from "@/components/AppShell";
import DynamicMap from "@/components/DynamicMap";
import OfflineBanner from "@/components/OfflineBanner";
import { readVoice, saveVoice } from "@/lib/voice";
import type { MapPolyline } from "@/components/MapComponent";
import ArrivalScreen from "@/components/guidance/ArrivalScreen";
import GuidanceView from "@/components/guidance/GuidanceView";
import RouteLoader from "@/components/journey/RouteLoader";
import RouteTimeline from "@/components/journey/RouteTimeline";
import { journeyToSegments } from "@/components/journey-helpers";
import { useDeviceHeading } from "@/hooks/useDeviceHeading";
import { useGuidance } from "@/hooks/useGuidance";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { tripModes, useTrip } from "@/hooks/useTrip";
import { useTripFavorite, type FavoriteDraft } from "@/hooks/useTripFavorite";
import { buildLegs, co2Label, metersBetween, minutesFrom, type Point } from "@/lib/guidance";
import { arrivalLabel, clockLabel, clockMinutes, walkingMinutes } from "@/lib/journeyLine";
import { getModeLabel } from "@/lib/modeMeta";
import { playPivot } from "@/lib/pivot";
import { apiService } from "@/services/api";
import type { JourneyResult } from "@/services/api";
import { addToHistory } from "@/services/favorites";

/** Voiture particulière thermique, valeur moyenne ADEME. */
const CAR_G_PER_KM = 170;
const REROUTE_AFTER_MS = 8_000;
/** Au-delà, l'horaire enregistré n'est plus utilisable pour partir. */
const STALE_DEPARTURE_MIN = 10;

function readPoint(params: URLSearchParams, field: "origin" | "dest"): Point | null {
  const lat = parseFloat(params.get(`${field}Lat`) ?? "");
  const lon = parseFloat(params.get(`${field}Lon`) ?? "");
  return Number.isNaN(lat) || Number.isNaN(lon) ? null : { lat, lon };
}

function nowMinutes(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

const noSubscription = () => () => {};

/**
 * Le trajet choisi vit dans le navigateur, que le serveur ne voit pas. On
 * attend donc l'affichage côté client pour ne pas lui en faire deviner un.
 */
export default function TripDetailPage() {
  const ready = useSyncExternalStore(noSubscription, () => true, () => false);
  return ready ? (
    <TripDetail />
  ) : (
    <AppShell title="Votre trajet" showBack>
      <RouteLoader label="Ouverture du trajet" />
    </AppShell>
  );
}

function TripDetail() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const query = searchParams.toString();
  const reducedMotion = usePrefersReducedMotion();
  const tripId = typeof params.id === "string" ? params.id : null;

  const urlOrigin = useMemo(() => readPoint(new URLSearchParams(query), "origin"), [query]);
  const destination = useMemo(() => readPoint(new URLSearchParams(query), "dest"), [query]);
  const { trip, setTrip, offline, loading, missing, retry } = useTrip(
    tripId,
    urlOrigin,
    destination,
    searchParams.get("destLabel") ?? undefined,
  );

  const legs = useMemo(() => (trip ? buildLegs(trip.segments) : []), [trip]);
  const arrivalName =
    searchParams.get("destLabel") || legs[legs.length - 1]?.to || "Votre destination";
  const arrival = trip ? arrivalLabel(trip) : null;
  const departure = trip ? clockLabel(trip.departureTime) : null;

  // ─── Favori ──────────────────────────────────────────────────────────
  const summary = useMemo<FavoriteDraft | null>(() => {
    if (!trip || legs.length === 0) return null;
    const rides = legs.filter((l) => l.kind === "ride");
    return {
      from: legs[0].from || rides[0]?.from || "Départ",
      to: arrivalName,
      // Noms complets : ils servent à prévenir en cas de perturbation.
      mode:
        rides
          .map((r) => (r.shape === "bus" ? `Bus ${r.code}` : getModeLabel(r.shape, r.code)))
          .join(" + ") || "Marche",
      modeColor: rides[0]?.color ?? "#2E7D9B",
      duration: `${trip.durationMinutes} min`,
      co2: trip.co2Ggrams,
      origin: urlOrigin,
      destination,
    };
  }, [trip, legs, arrivalName, urlOrigin, destination]);
  const { favorite, toggle: toggleFavorite, failed: favoriteFailed } = useTripFavorite(summary);

  // ─── Carte ───────────────────────────────────────────────────────────
  const [shapes, setShapes] = useState<Record<string, Array<[number, number]>>>({});
  useEffect(() => {
    // Itinéraire GTFS : le tracé réel se charge à part, sinon ligne droite.
    const ids = (trip?.segments ?? [])
      .filter((s) => s.type === "transit" && !s.geojson?.length && s.shapeId)
      .map((s) => s.shapeId as string);
    if (ids.length === 0) return;
    const controller = new AbortController();
    ids.forEach((id) => {
      apiService
        .getShape(id, controller.signal)
        .then((shape) => {
          if (controller.signal.aborted) return;
          const points = shape.points.map((p) => [p.lat, p.lon] as [number, number]);
          setShapes((known) => ({ ...known, [id]: points }));
        })
        .catch(() => {});
    });
    return () => controller.abort();
  }, [trip]);

  const polylines = useMemo<MapPolyline[]>(() => {
    if (!trip || !urlOrigin || !destination) return [];
    const segments = trip.segments.map((s) => ({
      ...s,
      geojson:
        s.geojson ??
        (s.shapeId ? shapes[s.shapeId]?.map(([lat, lon]) => [lon, lat] as [number, number]) : undefined),
    }));
    return journeyToSegments(
      { segments },
      urlOrigin.lat,
      urlOrigin.lon,
      destination.lat,
      destination.lon,
    ).map((s) => ({
      points: s.points,
      color: s.dashed ? "#566070" : s.color,
      weight: s.dashed ? 5 : 6,
      dashArray: s.dashed ? "1, 9" : undefined,
      opacity: 1,
    }));
  }, [trip, shapes, urlOrigin, destination]);

  const markers = useMemo(
    () =>
      [
        urlOrigin && { position: [urlOrigin.lat, urlOrigin.lon] as [number, number], label: "Départ" },
        destination && {
          position: [destination.lat, destination.lon] as [number, number],
          label: arrivalName,
        },
      ].filter((m) => m !== null),
    [urlOrigin, destination, arrivalName],
  );

  // ─── La ligne des résultats pivote vers la feuille de route ──────────
  const timelineRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!timelineRef.current || reducedMotion) return;
    return playPivot(timelineRef.current);
  }, [reducedMotion]);

  // ─── Guidage ─────────────────────────────────────────────────────────
  const [voice, setVoice] = useState(readVoice);
  const toggleVoice = () => {
    saveVoice(!voice);
    setVoice(!voice);
  };
  const guidance = useGuidance(legs, destination, voice);
  const { requestPermission: requestHeading } = useDeviceHeading();
  const { start, stop, fix } = guidance;

  const [rerouting, setRerouting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const recompute = useCallback(
    async (from: Point, current: JourneyResult): Promise<boolean> => {
      if (!destination) return false;
      setRerouting(true);
      try {
        const results = await apiService.searchJourney({
          originLat: from.lat,
          originLon: from.lon,
          destLat: destination.lat,
          destLon: destination.lon,
          modes: tripModes(current),
        });
        const next = results?.[0];
        if (!next?.segments?.length) return false;
        setTrip(next);
        return true;
      } catch {
        return false;
      } finally {
        setRerouting(false);
      }
    },
    [destination, setTrip],
  );

  const beginGuidance = async () => {
    if (!trip) return;
    // iOS n'accepte cette demande que pendant le toucher.
    void requestHeading();
    setNotice(null);
    const planned = clockMinutes(trip.departureTime);
    if (planned !== null && urlOrigin && minutesFrom(planned, nowMinutes()) > STALE_DEPARTURE_MIN) {
      const updated = await recompute(urlOrigin, trip);
      if (!updated) {
        setNotice("Ce départ est passé et le recalcul a échoué. Vérifiez votre connexion.");
        return;
      }
    }
    start();
  };

  const lastRerouteRef = useRef<Point | null>(null);
  const fixRef = useRef(fix);
  useEffect(() => {
    fixRef.current = fix;
  }, [fix]);

  const reroute = useCallback(async () => {
    const from = fixRef.current ?? urlOrigin;
    if (!from || !trip) return;
    lastRerouteRef.current = from;
    if (await recompute(from, trip)) start();
  }, [recompute, start, trip, urlOrigin]);

  const offRoute = Boolean(guidance.state?.offRoute);
  useEffect(() => {
    if (!offRoute) return;
    const timer = setTimeout(() => {
      const position = fixRef.current;
      const last = lastRerouteRef.current;
      // À l'arrêt hors trajet, inutile de recalculer en boucle.
      if (position && (!last || metersBetween(position, last) > 30)) void reroute();
    }, REROUTE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [offRoute, reroute]);

  // Un trajet n'entre dans l'historique que s'il a été mené à son terme.
  const recordedRef = useRef(false);
  const completed = guidance.active && guidance.arrived;
  useEffect(() => {
    if (!completed || !summary || recordedRef.current) return;
    recordedRef.current = true;
    addToHistory({
      ...summary,
      origin: summary.origin ?? undefined,
      destination: summary.destination ?? undefined,
    });
  }, [completed, summary]);

  const share = async () => {
    const url = window.location.href;
    const title = `Trajet vers ${arrivalName}`;
    try {
      if (navigator.share) {
        await navigator.share({ title, url });
      } else {
        await navigator.clipboard.writeText(url);
        setNotice("Lien copié");
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        setNotice("Le partage n'a pas fonctionné.");
      }
    }
  };

  const goBack = () => {
    if (window.history.length > 1) router.back();
    else router.push("/");
  };

  if (loading || missing || !trip) {
    return (
      <AppShell title="Votre trajet" showBack>
        {loading ? (
          <RouteLoader label="Calcul de votre trajet" />
        ) : (
          <div role="alert" className="pt-12">
            <h2 className="text-[27px] font-bold leading-tight tracking-tight">
              Ce trajet n&apos;est pas disponible
            </h2>
            <p className="mb-7 mt-2 text-[var(--color-text-secondary)]">
              {retry
                ? "Aucun itinéraire n'a été trouvé pour le moment."
                : "Le lien est incomplet. Lancez une nouvelle recherche."}
            </p>
            {retry && (
              <button type="button" className="uf-cta mb-2.5" onClick={retry}>
                Réessayer
              </button>
            )}
            <button
              type="button"
              className={retry ? "uf-cta-quiet" : "uf-cta"}
              onClick={() => router.push("/search")}
            >
              Nouvelle recherche
            </button>
          </div>
        )}
      </AppShell>
    );
  }

  if (completed) {
    const car = trip.distanceKm * CAR_G_PER_KM;
    return (
      <ArrivalScreen
        name={arrivalName}
        segments={trip.segments}
        rows={[
          { label: "Durée prévue", value: `${trip.durationMinutes} min` },
          { label: "Marche", value: `${walkingMinutes(trip)} min` },
          { label: "CO₂ émis", value: co2Label(trip.co2Ggrams) },
          ...(car > trip.co2Ggrams
            ? [{ label: "Le même trajet en voiture", value: co2Label(car) }]
            : []),
        ]}
        favorite={favorite}
        onToggleFavorite={toggleFavorite}
        onDone={() => {
          stop();
          router.push("/");
        }}
      />
    );
  }

  if (guidance.active && guidance.state) {
    return (
      <GuidanceView
        guidance={guidance}
        legs={legs}
        segments={trip.segments}
        arrivalName={arrivalName}
        polylines={polylines}
        voice={voice}
        onToggleVoice={toggleVoice}
        rerouting={rerouting}
        onReroute={reroute}
        onStop={stop}
      />
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <div className="sticky top-0 h-[326px] bg-[var(--color-map-area)]">
        <DynamicMap
          center={urlOrigin ? [urlOrigin.lat, urlOrigin.lon] : undefined}
          markers={markers}
          polylines={polylines}
          zoomControl={false}
          className="uf-map-under-panel"
        />
      </div>
      <div className="pointer-events-none fixed inset-x-0 top-[calc(12px+env(safe-area-inset-top,0px))] z-30 mx-auto flex max-w-lg justify-between px-4 *:pointer-events-auto">
        <button type="button" className="uf-round !bg-background shadow-md" onClick={goBack} aria-label="Retour">
          <ArrowLeft size={21} aria-hidden="true" />
        </button>
        <div className="flex gap-2.5">
          <button
            type="button"
            className="uf-round !bg-background shadow-md"
            onClick={toggleFavorite}
            aria-pressed={favorite}
            aria-label={favorite ? "Retirer des favoris" : "Ajouter aux favoris"}
          >
            <Heart
              size={21}
              aria-hidden="true"
              className={favorite ? "fill-[var(--uf-orange)] text-[var(--uf-orange)]" : ""}
            />
          </button>
          <button type="button" className="uf-round !bg-background shadow-md" onClick={share} aria-label="Partager le trajet">
            <Share size={20} aria-hidden="true" />
          </button>
        </div>
      </div>

      <main
        id="main-content"
        className="relative z-10 -mt-[26px] min-h-[calc(100dvh-300px)] rounded-t-[26px] bg-background px-5 pb-32 pt-5"
      >
        <div className="mx-auto max-w-lg">
          <OfflineBanner />
          <div className="flex items-end justify-between gap-4 pb-6">
            <h1 className="text-[clamp(38px,12vw,46px)] font-bold tabular-nums leading-none tracking-[-0.05em]">
              <span className="sr-only">Trajet vers {arrivalName}, </span>
              {trip.durationMinutes} min
            </h1>
            <p className="text-right">
              {departure && arrival && (
                <span className="block text-lg font-bold tabular-nums tracking-tight">
                  {departure} – {arrival}
                </span>
              )}
              <span className="block text-[13px] font-semibold text-[var(--color-eco-green)]">
                {co2Label(trip.co2Ggrams)} de CO₂
              </span>
            </p>
          </div>

          {(trip.isFallback || offline) && (
            <p className="uf-warn mb-5 px-4 py-3 text-sm">
              {offline
                ? "Dernier trajet enregistré, sans mise à jour des horaires."
                : "Trajet estimé : les horaires réels sont indisponibles."}
            </p>
          )}
          {trip.scheduled && !trip.preview && !offline && (
            <p className="mb-5 text-sm text-[var(--color-text-secondary)]">
              Horaires prévus, sans le temps réel.
            </p>
          )}
          {(notice || favoriteFailed) && (
            <p role="status" className="mb-5 rounded-[14px] bg-[var(--color-surface)] px-4 py-3 text-sm font-medium">
              {favoriteFailed ? "Le favori n'a pas pu être enregistré." : notice}
            </p>
          )}

          <div ref={timelineRef}>
            <RouteTimeline
              legs={legs}
              arrivalName={arrivalName}
              arrivalTime={arrival}
              alerts={trip.alerts}
            />
          </div>
        </div>
      </main>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--color-border)] bg-background px-5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3">
        <button
          type="button"
          className="uf-cta mx-auto max-w-lg"
          onClick={() => void beginGuidance()}
          disabled={rerouting}
        >
          {rerouting ? (
            <RotateCw size={19} aria-hidden="true" className="animate-spin" />
          ) : (
            <Navigation size={19} aria-hidden="true" />
          )}
          {rerouting ? "Mise à jour des horaires" : "Démarrer"}
        </button>
      </div>
    </div>
  );
}
