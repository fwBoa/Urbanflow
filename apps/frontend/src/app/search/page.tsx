"use client";

import { useState, useMemo, useCallback, useRef, useSyncExternalStore, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { animate, motion } from "framer-motion";
import { ArrowUpDown, BusFront, Check, Clock, History, LocateFixed, MapPinned, Pencil, X } from "lucide-react";
import AppShell from "@/components/AppShell";
import SearchAutocomplete from "@/components/SearchAutocomplete";
import type { SuggestionItem } from "@/components/SearchAutocomplete";
import DynamicMap from "@/components/DynamicMap";
import NearbyStopDrawer from "@/components/NearbyStopDrawer";
import DepartureTimeSheet from "@/components/DepartureTimeSheet";
import Sheet from "@/components/Sheet";
import JourneyResults, { type JourneySort } from "@/components/journey/JourneyResults";
import LineBadge from "@/components/journey/LineBadge";
import RouteLoader from "@/components/journey/RouteLoader";
import { shouldShowNightClosedBanner } from "@/components/journey-helpers";
import {
  useStopSearch,
  useGeocode,
  useJourney,
  useReverseGeocode,
  useNearbyStops,
} from "@/hooks/useTransport";
import { apiService } from "@/services/api";
import type { JourneyResult } from "@/services/api";
import type { StopGroup } from "@/lib/nearby";
import { useGeolocation } from "@/hooks/useGeolocation";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { useAuth } from "@/contexts/AuthContext";
import { getPreferences } from "@/services/favorites";
import { COVERAGE_CENTER, COVERAGE_KM, kmFromCenter } from "@/lib/coverage";
import { clockMinutes, formatClock } from "@/lib/journeyLine";
import { minutesFrom } from "@/lib/guidance";
import { storeTrip } from "@/lib/openTrip";
import { rankStops } from "@/lib/suggestions";
import { getRecentTrips, rememberTrip } from "@/lib/recentPlaces";

interface Place {
  lat: number;
  lon: number;
  label: string;
}

type Field = "origin" | "dest";

const MY_POSITION = "Ma position";

const MODES = [
  { key: "metro", label: "Métro" },
  { key: "rer", label: "RER" },
  { key: "tram", label: "Tram" },
  { key: "bus", label: "Bus" },
  { key: "velib", label: "Vélib'" },
  { key: "marche", label: "Marche" },
];

const noSubscription = () => () => {};
const NO_PLACES: Place[] = [];
const noRecentPlaces = () => NO_PLACES;
let recentPlaces: { source: string; places: Place[] } = { source: "", places: NO_PLACES };

/** Dernières destinations, sans doublon. Même référence tant que rien ne change. */
function readRecentPlaces(): Place[] {
  const trips = getRecentTrips();
  const source = JSON.stringify(trips);
  if (source !== recentPlaces.source) {
    const seen = new Set<string>();
    const places = trips
      .map((t) => t.to)
      .filter((place) => !seen.has(place.label) && seen.add(place.label))
      .slice(0, 4);
    recentPlaces = { source, places };
  }
  return recentPlaces.places;
}

function readPlace(params: URLSearchParams, field: Field): Place | null {
  const lat = parseFloat(params.get(`${field}Lat`) ?? "");
  const lon = parseFloat(params.get(`${field}Lon`) ?? "");
  if (Number.isNaN(lat) || Number.isNaN(lon)) return null;
  return { lat, lon, label: params.get(`${field}Label`) || "" };
}

function writePlace(params: URLSearchParams, field: Field, place: Place | null) {
  for (const key of ["Lat", "Lon", "Label"]) params.delete(`${field}${key}`);
  if (!place) return;
  params.set(`${field}Lat`, String(place.lat));
  params.set(`${field}Lon`, String(place.lon));
  if (place.label) params.set(`${field}Label`, place.label);
}

function placeFromSuggestion(item: SuggestionItem): Place {
  if (item.type === "stop") {
    const { lat, lon } = item.data.arrgeopoint;
    return { lat, lon, label: item.data.arrname };
  }
  const [lon, lat] = item.data.geometry.coordinates;
  return { lat, lon, label: item.data.label };
}

/** Départ choisi dans l'adresse. Une heure déjà passée redevient « maintenant ». */
function readDeparture(value: string | null, now: number): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) || date.getTime() < now - 60_000 ? null : date;
}

function departureLabel(date: Date | null): string {
  if (!date) return "Maintenant";
  const time = formatClock(date.getHours() * 60 + date.getMinutes());
  const day = new Date();
  if (date.toDateString() === day.toDateString()) return time;
  day.setDate(day.getDate() + 1);
  if (date.toDateString() === day.toDateString()) return `Demain ${time}`;
  return `${date.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" })} ${time}`;
}

export default function SearchPage() {
  return (
    <Suspense
      fallback={
        <AppShell title="Votre trajet" showBack>
          <RouteLoader label="Ouverture de la recherche" />
        </AppShell>
      }
    >
      <SearchPageContent />
    </Suspense>
  );
}

function SearchPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const query = searchParams.toString();
  const reducedMotion = usePrefersReducedMotion();

  // ─── L'adresse de la page porte la recherche ─────────────────────────
  // Revenir depuis un trajet, recharger ou partager retrouve les mêmes
  // résultats. Seul le texte en cours de saisie reste local.
  const urlOrigin = useMemo(() => readPlace(new URLSearchParams(query), "origin"), [query]);
  const destination = useMemo(() => readPlace(new URLSearchParams(query), "dest"), [query]);
  // Sans choix explicite, on suit la préférence enregistrée dans le profil.
  const sort: JourneySort =
    (searchParams.get("sort") ?? getPreferences().defaultMode) === "eco" ? "eco" : "fast";
  const [openedAt] = useState(() => Date.now());
  const departure = useMemo(
    () => readDeparture(new URLSearchParams(query).get("at"), openedAt),
    [query, openedAt],
  );
  const modes = useMemo(() => {
    const params = new URLSearchParams(query);
    const requested = (params.get("modes") ?? params.get("mode") ?? "")
      .split(",")
      .map((m) => (m === "velo" ? "velib" : m));
    return MODES.map((m) => m.key).filter((key) => requested.includes(key));
  }, [query]);

  const updateUrl = useCallback(
    (change: (params: URLSearchParams) => void, history: "push" | "replace" = "replace") => {
      const params = new URLSearchParams(query);
      change(params);
      const url = params.size > 0 ? `/search?${params}` : "/search";
      if (history === "push") window.history.pushState(null, "", url);
      else window.history.replaceState(null, "", url);
    },
    [query],
  );

  // Ligne à éviter, choisie depuis la page d'une ligne perturbée.
  const avoid = searchParams.get("avoid") ?? undefined;
  const avoidName = searchParams.get("avoidName") || "une ligne";

  // ─── Position : départ par défaut quand elle est connue et couverte ──
  const geo = useGeolocation();
  const { lat: userLat, lon: userLon } = geo;
  const userDistance = userLat !== null && userLon !== null ? kmFromCenter(userLat, userLon) : null;
  const myPosition = useMemo<Place | null>(
    () =>
      userLat !== null && userLon !== null && kmFromCenter(userLat, userLon) <= COVERAGE_KM
        ? { lat: userLat, lon: userLon, label: MY_POSITION }
        : null,
    [userLat, userLon],
  );

  // ─── Saisie en cours (null : le champ affiche le lieu choisi) ────────
  const [originDraft, setOriginDraft] = useState<string | null>(
    () => (urlOrigin ? null : searchParams.get("originLabel")),
  );
  const [destDraft, setDestDraft] = useState<string | null>(
    () => (destination ? null : searchParams.get("destLabel")),
  );
  const origin = urlOrigin ?? (originDraft === null ? myPosition : null);
  const originText = originDraft ?? origin?.label ?? "";
  const destText = destDraft ?? destination?.label ?? "";

  const editing = searchParams.has("edit");
  // Raccourci Maison ou Travail : on part de sa position sans rien valider.
  const direct = searchParams.has("go") && Boolean(origin && destination) && !editing;
  const showResults = (Boolean(urlOrigin && destination) || direct) && !editing;

  const choosePlace = useCallback(
    (field: Field, place: Place) => {
      if (field === "origin") setOriginDraft(place.label);
      else setDestDraft(place.label);
      const otherField = field === "origin" ? "dest" : "origin";
      const other = field === "origin" ? destination : origin;
      const write = (params: URLSearchParams) => {
        writePlace(params, field, place);
        if (other) writePlace(params, otherField, other);
      };
      if (!other) {
        updateUrl(write);
        return;
      }
      // « Retour » depuis les résultats doit retrouver ce formulaire rempli.
      if (!editing) {
        updateUrl((params) => {
          write(params);
          params.set("edit", "1");
        });
      }
      updateUrl(
        (params) => {
          write(params);
          params.delete("edit");
        },
        editing ? "replace" : "push",
      );
    },
    [destination, origin, editing, updateUrl],
  );

  const changeText = (field: Field, text: string) => {
    if (field === "origin") {
      setOriginDraft(text);
      setOriginError(null);
      if (urlOrigin) updateUrl((params) => writePlace(params, "origin", null));
    } else {
      setDestDraft(text);
      setDestError(null);
      if (destination) updateUrl((params) => writePlace(params, "dest", null));
    }
  };

  const useMyPosition = () => {
    if (!myPosition) {
      geo.locate();
    }
    setOriginDraft(null);
    setOriginError(null);
    if (myPosition && destination) choosePlace("origin", myPosition);
    else if (urlOrigin) updateUrl((params) => writePlace(params, "origin", null));
  };

  // ─── Inversion : les deux noms se croisent ───────────────────────────
  const originRowRef = useRef<HTMLDivElement>(null);
  const destRowRef = useRef<HTMLDivElement>(null);
  const [swapTurns, setSwapTurns] = useState(0);

  const swap = () => {
    setSwapTurns((n) => n + 1);
    setOriginDraft(destText || "");
    setDestDraft(originText || null);
    updateUrl((params) => {
      writePlace(params, "origin", destination);
      writePlace(params, "dest", origin);
      // On reste sur le formulaire : l'utilisateur valide l'inversion.
      params.set("edit", "1");
    });
    if (reducedMotion) return;
    const spring = { type: "spring", bounce: 0, duration: 0.42 } as const;
    if (originRowRef.current) animate(originRowRef.current, { y: [55, 0] }, spring);
    if (destRowRef.current) animate(destRowRef.current, { y: [-55, 0] }, spring);
  };

  // ─── Suggestions ─────────────────────────────────────────────────────
  const originQuery = originDraft !== null && !urlOrigin ? originDraft : "";
  const destQuery = destDraft !== null && !destination ? destDraft : "";
  const { stops: originStops } = useStopSearch(originQuery);
  const { results: originAddresses } = useGeocode(originQuery);
  const { stops: destStops } = useStopSearch(destQuery);
  const { results: destAddresses } = useGeocode(destQuery);
  const [listContainer, setListContainer] = useState<HTMLDivElement | null>(null);
  const typing = originQuery.length > 0 || destQuery.length > 0;

  const { stops: nearbyStops } = useNearbyStops(userLat, userLon, 0.5, 6);
  const [selectedStop, setSelectedStop] = useState<StopGroup | null>(null);

  // Lu une fois la page affichée côté client : le serveur ne connaît pas l'appareil.
  const recents = useSyncExternalStore(noSubscription, readRecentPlaces, noRecentPlaces);

  // ─── Saisie libre résolue à la validation ────────────────────────────
  // Valider une adresse tapée sans toucher une suggestion doit marcher :
  // on prend l'arrêt correspondant, sinon la première adresse.
  const [resolving, setResolving] = useState<Field | null>(null);
  const [originError, setOriginError] = useState<string | null>(null);
  const [destError, setDestError] = useState<string | null>(null);

  const resolveText = async (field: Field, text: string) => {
    const setError = field === "origin" ? setOriginError : setDestError;
    const q = text.trim();
    if (!q) return;
    if (q.length < 3) {
      setError("Saisissez au moins 3 caractères, puis validez.");
      return;
    }
    setResolving(field);
    setError(null);
    try {
      const [stop] = rankStops((await apiService.searchStops(q, 10)).results ?? [], q);
      if (stop?.arrgeopoint) {
        choosePlace(field, placeFromSuggestion({ type: "stop", data: stop }));
        return;
      }
      const address = (await apiService.geocode(q, 1)).results?.[0];
      if (address?.geometry?.coordinates) {
        choosePlace(field, placeFromSuggestion({ type: "address", data: address }));
        return;
      }
      setError(`Aucun résultat pour « ${q} ». Essayez une autre orthographe.`);
    } catch {
      setError("Recherche indisponible, vérifiez votre connexion.");
    } finally {
      setResolving(null);
    }
  };

  const showJourneys = () => {
    if (!origin || !destination) return;
    updateUrl(
      (params) => {
        writePlace(params, "origin", origin);
        writePlace(params, "dest", destination);
        params.delete("edit");
      },
      editing ? "replace" : "push",
    );
  };

  // ─── Choix sur la carte ──────────────────────────────────────────────
  const { reverseGeocode } = useReverseGeocode();
  const [showMap, setShowMap] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const mapField: Field = origin ? "dest" : "origin";

  const handleMapClick = useCallback(
    async (lat: number, lon: number) => {
      setMapError(null);
      const result = await reverseGeocode(lat, lon);
      if (result && !result.isParis) {
        setMapError("Ce point est hors de Paris. Choisissez une adresse à Paris.");
        return;
      }
      choosePlace(mapField, {
        lat,
        lon,
        label: result?.label || `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
      });
    },
    [mapField, reverseGeocode, choosePlace],
  );

  const mapMarkers = useMemo(
    () =>
      [
        origin && { place: origin, color: "#2E7D9B" },
        destination && { place: destination, color: "#D4551F" },
      ]
        .filter((m) => m !== null)
        .map(({ place, color }) => ({
          position: [place.lat, place.lon] as [number, number],
          label: place.label,
          color,
        })),
    [origin, destination],
  );

  // ─── Trajets ─────────────────────────────────────────────────────────
  const { user } = useAuth();
  const wheelchairAccessible = user?.accessibilityNeeds ?? getPreferences().stepFree ?? false;
  const requestedModes = modes.length > 0 ? modes : undefined;
  const { journeys, loading, error, retry } = useJourney(
    showResults ? origin : null,
    showResults ? destination : null,
    departure?.toISOString(),
    requestedModes,
    wheelchairAccessible,
    avoid,
  );

  const nightClosed = useMemo(
    () => shouldShowNightClosedBanner(departure ?? new Date(openedAt), journeys, requestedModes),
    [departure, openedAt, journeys, requestedModes],
  );

  const openTrip = (journey: JourneyResult, rank: number) => {
    if (!origin || !destination) return;
    rememberTrip({
      from: { ...origin, label: origin.label || "Départ choisi" },
      to: { ...destination, label: destination.label || "Arrivée choisie" },
    });
    router.push(storeTrip(journey, origin, destination, rank));
  };

  const [sheet, setSheet] = useState<"time" | "modes" | null>(null);
  const modesLabel =
    modes.length === 0
      ? "Tous les modes"
      : modes.length === 1
        ? (MODES.find((m) => m.key === modes[0])?.label ?? "1 mode")
        : `${modes.length} modes`;
  const departurePlace =
    origin?.label === MY_POSITION
      ? "Depuis ma position"
      : `Depuis ${origin?.label || "le départ choisi"}`;
  const edit = () =>
    updateUrl((params) => {
      params.delete("go");
      if (origin) writePlace(params, "origin", origin);
      params.set("edit", "1");
    }, "push");
  /** Repart juste après le dernier trajet proposé. */
  const showLater = () => {
    const last = Math.max(
      ...journeys.map((j) => {
        const minutes = clockMinutes(j.departureTime);
        const base = departure ?? new Date();
        return minutes === null
          ? 0
          : minutesFrom(base.getHours() * 60 + base.getMinutes(), minutes);
      }),
    );
    const next = new Date((departure ?? new Date()).getTime() + (Math.max(0, last) + 1) * 60_000);
    updateUrl((params) => params.set("at", next.toISOString()), "push");
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
  };
  const avoidChip = avoid && (
    <button
      type="button"
      className="uf-chip"
      aria-label={`Ne plus éviter ${avoidName}`}
      onClick={() =>
        updateUrl((params) => {
          params.delete("avoid");
          params.delete("avoidName");
        })
      }
    >
      Sans {avoidName}
      <X size={16} aria-hidden="true" />
    </button>
  );

  const timeChip = (
    <button
      type="button"
      className="uf-chip"
      aria-label={`Heure de départ : ${departureLabel(departure).toLowerCase()}`}
      onClick={() => setSheet("time")}
    >
      <Clock size={17} aria-hidden="true" />
      {departureLabel(departure)}
    </button>
  );
  const modesChip = (
    <button type="button" className="uf-chip" onClick={() => setSheet("modes")}>
      <BusFront size={17} aria-hidden="true" />
      {modesLabel}
    </button>
  );

  return (
    <AppShell
      title={showResults ? destination?.label || "Arrivée choisie" : "Votre trajet"}
      subtitle={showResults ? departurePlace : undefined}
      showBack
      rightAction={
        showResults ? (
          <button type="button" className="uf-round shrink-0" onClick={edit} aria-label="Modifier le trajet">
            <Pencil size={19} aria-hidden="true" />
          </button>
        ) : undefined
      }
    >
      {showResults ? (
        <>
          <div className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
            {avoidChip}
            {timeChip}
            {(["fast", "eco"] as const).map((key) => (
              <button
                key={key}
                type="button"
                className="uf-chip"
                aria-pressed={sort === key}
                onClick={() => updateUrl((params) => params.set("sort", key))}
              >
                {key === "fast" ? "Rapide" : "Éco"}
              </button>
            ))}
            {modesChip}
          </div>
          <JourneyResults
            journeys={journeys}
            loading={loading}
            error={error}
            sort={sort}
            nightClosed={nightClosed}
            onSelect={openTrip}
            onRetry={retry}
            onLater={showLater}
            onChangeTime={() => setSheet("time")}
            onEdit={edit}
          />
        </>
      ) : (
        <>
          <div className="uf-fields relative rounded-[18px] bg-[var(--color-surface)] py-1 pl-12 pr-16">
            <span
              aria-hidden="true"
              className="absolute left-[19px] top-[25px] size-3.5 rounded-full border-[3.5px] border-[#2478E5] bg-background"
            />
            <span
              aria-hidden="true"
              className="uf-walk absolute left-[13px] top-[56px] w-[26px] rotate-90"
            />
            <span
              aria-hidden="true"
              className="absolute bottom-[25px] left-[19px] size-3.5 rounded-full border-[3.5px] border-[var(--color-text-primary)] bg-background"
            />
            <div ref={originRowRef}>
              <SearchAutocomplete
                plain
                placeholder="D'où partez-vous ?"
                value={originText}
                onChange={(v) => changeText("origin", v)}
                onSelect={(item) => choosePlace("origin", placeFromSuggestion(item))}
                onSubmit={() => {
                  if (!origin) void resolveText("origin", originText);
                }}
                isLoading={resolving === "origin"}
                stopSuggestions={originStops}
                addressSuggestions={originAddresses}
                listContainer={listContainer}
              />
            </div>
            <div aria-hidden="true" className="h-px bg-[var(--color-border)]" />
            <div ref={destRowRef}>
              <SearchAutocomplete
                plain
                placeholder="Où allez-vous ?"
                value={destText}
                onChange={(v) => changeText("dest", v)}
                onSelect={(item) => choosePlace("dest", placeFromSuggestion(item))}
                onSubmit={() => {
                  if (!destination) void resolveText("dest", destText);
                }}
                isLoading={resolving === "dest"}
                stopSuggestions={destStops}
                addressSuggestions={destAddresses}
                listContainer={listContainer}
              />
            </div>
            <button
              type="button"
              onClick={swap}
              aria-label="Inverser le départ et l'arrivée"
              className="absolute right-2.5 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-background"
            >
              <motion.span
                className="block"
                animate={{ rotate: swapTurns * 180 }}
                transition={
                  reducedMotion ? { duration: 0 } : { type: "spring", bounce: 0, duration: 0.42 }
                }
              >
                <ArrowUpDown size={20} aria-hidden="true" />
              </motion.span>
            </button>
          </div>

          {[originError, destError, mapError].filter(Boolean).map((message) => (
            <p key={message} role="alert" className="uf-warn mt-3 px-4 py-3 text-sm font-medium">
              {message}
            </p>
          ))}

          <div className="-mx-4 mt-3.5 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
            {avoidChip}
            {timeChip}
            {modesChip}
          </div>

          {origin && destination && (
            <button type="button" className="uf-cta mt-4" onClick={showJourneys}>
              Voir les trajets
            </button>
          )}

          <div ref={setListContainer} className="mt-3" />

          {!typing && (
            <div>
              {origin?.label !== MY_POSITION && (
                <button type="button" className="uf-row" onClick={useMyPosition}>
                  <LocateFixed size={21} strokeWidth={1.9} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">Partir de ma position</span>
                    {(geo.loading || geo.error || (userDistance ?? 0) > COVERAGE_KM) && (
                      <span className="block text-[13px] text-[var(--color-text-secondary)]">
                        {geo.loading
                          ? "Localisation en cours"
                          : geo.error ||
                            `Vous êtes à ${Math.round(userDistance ?? 0)} km de Paris, hors de la zone couverte.`}
                      </span>
                    )}
                  </span>
                </button>
              )}
              <button
                type="button"
                className="uf-row"
                aria-expanded={showMap}
                onClick={() => setShowMap((open) => !open)}
              >
                <MapPinned size={21} strokeWidth={1.9} aria-hidden="true" />
                <span className="font-semibold">
                  {mapField === "origin" ? "Choisir le départ" : "Choisir l'arrivée"} sur la carte
                </span>
              </button>
              {showMap && (
                <div className="isolate mt-3 h-64 overflow-hidden rounded-[18px]">
                  <DynamicMap
                    center={COVERAGE_CENTER}
                    zoom={12}
                    markers={mapMarkers}
                    userPosition={
                      userLat !== null && userLon !== null
                        ? { lat: userLat, lon: userLon, accuracy: geo.accuracy ?? undefined }
                        : null
                    }
                    onLocateUser={geo.locate}
                    onMapClick={handleMapClick}
                  />
                </div>
              )}
            </div>
          )}

          {!typing && recents.length > 0 && (
            <section className="mt-6">
              <h2 className="font-bold tracking-tight">Récents</h2>
              {recents.map((place) => (
                <button
                  key={place.label}
                  type="button"
                  className="uf-row"
                  onClick={() => choosePlace("dest", place)}
                >
                  <History size={21} strokeWidth={1.9} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{place.label}</span>
                </button>
              ))}
            </section>
          )}

          {!typing && nearbyStops.length > 0 && (
            <section className="mt-6">
              <h2 className="font-bold tracking-tight">Arrêts proches</h2>
              {nearbyStops.map((stop) => (
                <button
                  key={stop.name}
                  type="button"
                  className="uf-row"
                  onClick={() => setSelectedStop(stop)}
                >
                  <span className="min-w-0 flex-1 truncate font-medium">{stop.name}</span>
                  <span className="flex shrink-0 gap-1.5">
                    {stop.lines.slice(0, 4).map((line) => (
                      <LineBadge
                        key={line.id}
                        shape={line.shape}
                        name={line.name}
                        color={line.color}
                        size={24}
                      />
                    ))}
                  </span>
                </button>
              ))}
            </section>
          )}
        </>
      )}

      <NearbyStopDrawer
        stop={selectedStop}
        onClose={() => setSelectedStop(null)}
        onDepart={(stop) => {
          setSelectedStop(null);
          choosePlace("origin", { lat: stop.lat, lon: stop.lon, label: stop.name });
        }}
        onArrive={(stop) => {
          setSelectedStop(null);
          choosePlace("dest", { lat: stop.lat, lon: stop.lon, label: stop.name });
        }}
      />
      <DepartureTimeSheet
        open={sheet === "time"}
        value={departure}
        onClose={() => setSheet(null)}
        onChange={(date) => {
          setSheet(null);
          updateUrl((params) => {
            if (date) params.set("at", date.toISOString());
            else params.delete("at");
          });
        }}
      />
      <Sheet open={sheet === "modes"} title="Modes de transport" onClose={() => setSheet(null)}>
        <div role="group" aria-label="Modes de transport">
          {MODES.map(({ key, label }) => {
            const active = modes.includes(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                className="uf-row"
                onClick={() =>
                  updateUrl((params) => {
                    const next = active ? modes.filter((m) => m !== key) : [...modes, key];
                    params.delete("mode");
                    if (next.length > 0) params.set("modes", next.join(","));
                    else params.delete("modes");
                  })
                }
              >
                <span className="flex-1 font-medium">{label}</span>
                {active && <Check size={21} strokeWidth={2.4} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <p className="pt-3 text-sm text-[var(--color-text-secondary)]">
          Sans sélection, tous les modes sont comparés.
        </p>
        <button type="button" className="uf-cta mt-4" onClick={() => setSheet(null)}>
          Valider
        </button>
      </Sheet>
    </AppShell>
  );
}
