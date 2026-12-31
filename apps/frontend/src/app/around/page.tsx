"use client";

import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, LocateFixed } from "lucide-react";
import DynamicMap from "@/components/DynamicMap";
import NearbyStopDrawer from "@/components/NearbyStopDrawer";
import OfflineBanner from "@/components/OfflineBanner";
import SnapSheet from "@/components/SnapSheet";
import VelibSheet from "@/components/VelibSheet";
import DepartureList from "@/components/journey/DepartureList";
import LineBadge from "@/components/journey/LineBadge";
import { useGeolocation } from "@/hooks/useGeolocation";
import { useDepartures, useNearbyStops, useNearbyVelib } from "@/hooks/useTransport";
import { MAP_CENTER } from "@/lib/coverage";
import { spreadPins, stopPinHtml, velibPinHtml, type MapPin } from "@/lib/mapPins";
import type { StopGroup } from "@/lib/nearby";
import { walkLabel } from "@/lib/places";
import type { NearbyVelibStation } from "@/services/api";

type Filter = "all" | "stops" | "velib";

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "all", label: "Tout" },
  { key: "stops", label: "Départs" },
  { key: "velib", label: "Vélib'" },
];

export default function AroundPage() {
  return (
    <Suspense>
      <Around />
    </Suspense>
  );
}

function searchUrl(field: "origin" | "dest", place: { lat: number; lon: number; name: string }) {
  const params = new URLSearchParams({
    [`${field}Lat`]: String(place.lat),
    [`${field}Lon`]: String(place.lon),
    [`${field}Label`]: place.name,
  });
  return `/search?${params}`;
}

const stationPlace = (s: NearbyVelibStation) => ({ ...s.position, name: `Vélib' ${s.name}` });

function Around() {
  const router = useRouter();
  const requested = useSearchParams().get("filter");
  const [filter, setFilter] = useState<Filter>(requested === "velib" ? "velib" : "all");
  const geo = useGeolocation({ approximate: true });
  const located = geo.lat !== null && geo.lon !== null;
  // Tant qu'on cherche la position, rien n'est demandé pour le centre de Paris.
  const lat = geo.lat ?? (geo.pending ? null : MAP_CENTER[0]);
  const lon = geo.lon ?? (geo.pending ? null : MAP_CENTER[1]);

  const { stops, loading: stopsLoading, error: stopsError } = useNearbyStops(lat, lon, 0.6, 8);
  const {
    stations,
    loading: stationsLoading,
    error: stationsError,
  } = useNearbyVelib(lat, lon, 1.5, 15, 60_000);
  const [stop, setStop] = useState<StopGroup | null>(null);
  const [station, setStation] = useState<NearbyVelibStation | null>(null);

  const showStops = filter !== "velib";
  const showStations = filter !== "stops";

  const pins = useMemo<MapPin[]>(
    () => spreadPins([
      ...(showStops ? stops : []).map((s) => ({
        id: `s-${s.name}`,
        lat: s.lat,
        lon: s.lon,
        label: s.name,
        html: stopPinHtml(s.lines),
        onClick: () => setStop(s),
      })),
      ...(showStations ? stations : []).map((s) => ({
        id: `v-${s.id}`,
        lat: s.position.lat,
        lon: s.position.lon,
        label: `Vélib' ${s.name}, ${s.available_bikes} vélos`,
        html: velibPinHtml(s.available_bikes),
        onClick: () => setStation(s),
      })),
    ]),
    [stops, stations, showStops, showStations],
  );
  const center = useMemo<[number, number] | null>(
    () => (lat === null || lon === null ? null : [lat, lon]),
    [lat, lon],
  );

  return (
    <main
      id="main-content"
      className="fixed inset-x-0 top-0 bottom-[calc(68px+env(safe-area-inset-bottom,0px))] bg-[var(--color-map-area)]"
    >
      <div className="absolute inset-x-0 top-0 h-[52%]">
        <DynamicMap
          center={center}
          zoom={16}
          pins={pins}
          zoomControl={false}
          userPosition={
            geo.lat !== null && geo.lon !== null
              ? { lat: geo.lat, lon: geo.lon, accuracy: geo.accuracy ?? undefined }
              : null
          }
          onLocateUser={geo.locate}
          className="uf-map-under-sheet"
        />
      </div>

      <SnapSheet
        title="Autour de vous"
        header={
          <div className="flex gap-2" role="group" aria-label="Afficher">
            {FILTERS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                className="uf-chip"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        }
      >
        <OfflineBanner />
        {!located && (
          <button type="button" className="uf-row" onClick={geo.locate} disabled={geo.loading || geo.pending}>
            <LocateFixed size={21} strokeWidth={1.9} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">
                {geo.loading || geo.pending ? "Localisation en cours" : "Utiliser ma position"}
              </span>
              <span className="block text-[13px] text-[var(--color-text-secondary)]">
                {geo.error ??
                  (geo.pending
                    ? "Pour afficher ce qui passe près de vous"
                    : "En attendant, voici le centre de Paris")}
              </span>
            </span>
          </button>
        )}

        {showStops && (
          <section aria-label="Départs">
            {stops.slice(0, filter === "all" ? 2 : 5).map((s) => (
              <StopSection key={s.ids.join()} stop={s} onOpen={() => setStop(s)} />
            ))}
            {stops.length === 0 && (
              <Empty
                text={
                  stopsLoading || geo.pending
                    ? "Recherche des arrêts"
                    : stopsError
                      ? "Les arrêts ne répondent pas. Réessayez dans un instant."
                      : "Aucun arrêt à moins de 2 km."
                }
              />
            )}
          </section>
        )}

        {showStations && (
          <section className="pt-5">
            <h2 className="font-bold tracking-tight">Stations Vélib&apos;</h2>
            {stations.slice(0, filter === "all" ? 4 : 15).map((s) => (
              <button key={s.id} type="button" className="uf-row" onClick={() => setStation(s)}>
                <LineBadge shape="velib" color="#4F7A20" size={32} decorative />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{s.name}</span>
                  <span className="block text-[13px] text-[var(--color-text-secondary)]">
                    {Math.round(s.distance / 10) * 10} m, {s.available_bike_stands} place
                    {s.available_bike_stands > 1 ? "s" : ""}
                  </span>
                </span>
                <span
                  className={`shrink-0 text-2xl font-bold tabular-nums leading-none tracking-tight ${
                    s.available_bikes === 0 ? "text-[var(--color-text-tertiary)]" : ""
                  }`}
                >
                  {s.available_bikes}
                  <span className="text-[13px] font-medium tracking-normal">
                    {" "}
                    vélo{s.available_bikes > 1 ? "s" : ""}
                  </span>
                </span>
              </button>
            ))}
            {stations.length === 0 && (
              <Empty
                text={
                  stationsLoading || geo.pending
                    ? "Recherche des stations"
                    : stationsError
                      ? "Vélib' ne répond pas. Réessayez dans un instant."
                      : "Aucune station à moins de 1,5 km."
                }
              />
            )}
          </section>
        )}
      </SnapSheet>

      <NearbyStopDrawer
        stop={stop}
        onClose={() => setStop(null)}
        onDepart={(s) => router.push(searchUrl("origin", s))}
        onArrive={(s) => router.push(searchUrl("dest", s))}
      />
      <VelibSheet
        station={station}
        onClose={() => setStation(null)}
        onDepart={(s) => router.push(`${searchUrl("origin", stationPlace(s))}&modes=velib`)}
        onArrive={(s) => router.push(searchUrl("dest", stationPlace(s)))}
      />
    </main>
  );
}

function StopSection({ stop, onOpen }: { stop: StopGroup; onOpen: () => void }) {
  const { departures, loading, error } = useDepartures(stop.ids, 45_000);
  return (
    <div className="border-b border-[var(--color-border)] pb-1 pt-3 last:border-b-0">
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold tracking-tight">{stop.name}</span>
          <span className="block text-[13px] text-[var(--color-text-secondary)]">
            {walkLabel(stop.meters)}
          </span>
        </span>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
      <DepartureList departures={departures} loading={loading} error={error} max={3} />
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="py-3 text-sm text-[var(--color-text-secondary)]">{text}</p>;
}
