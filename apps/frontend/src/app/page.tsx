"use client";

import { useEffect, useState, useSyncExternalStore, type MouseEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, LocateFixed, Search } from "lucide-react";
import NotificationBell from "@/components/NotificationBell";
import OfflineBanner from "@/components/OfflineBanner";
import NearbyStopDrawer from "@/components/NearbyStopDrawer";
import DepartureList from "@/components/journey/DepartureList";
import JourneyBar from "@/components/journey/JourneyBar";
import LineBadge from "@/components/journey/LineBadge";
import { useAuth } from "@/contexts/AuthContext";
import { useGeolocation } from "@/hooks/useGeolocation";
import { useNearbyStops, useRealtimeAlerts, useStopTimes } from "@/hooks/useTransport";
import { useTripPreview } from "@/hooks/useTripPreview";
import { alertMatchesLine } from "@/lib/alerts";
import { arrivalLabel, lineShape } from "@/lib/journeyLine";
import { storeTrip } from "@/lib/openTrip";
import { capturePivot } from "@/lib/pivot";
import { getRecentTrips, type RecentTrip } from "@/lib/recentPlaces";
import { getFavorites } from "@/services/favorites";
import type { FavoriteJourney } from "@/services/favorites";
import type { NearbyStop } from "@/services/api";

const MAX_TRIPS = 2;

function searchHref(trip: FavoriteJourney): string {
  const params = new URLSearchParams();
  if (trip.origin) {
    params.set("originLat", String(trip.origin.lat));
    params.set("originLon", String(trip.origin.lon));
  }
  if (trip.destination) {
    params.set("destLat", String(trip.destination.lat));
    params.set("destLon", String(trip.destination.lon));
  }
  if (trip.from && trip.from !== "Départ") params.set("originLabel", trip.from);
  if (trip.to && trip.to !== "Arrivée") params.set("destLabel", trip.to);
  return params.size > 0 ? `/search?${params}` : "/search";
}

function recentHref({ from, to }: RecentTrip): string {
  const params = new URLSearchParams({
    destLat: String(to.lat),
    destLon: String(to.lon),
    destLabel: to.label,
  });
  // « Ma position » a changé depuis : la recherche reprendra l'actuelle.
  if (from.label !== "Ma position") {
    params.set("originLat", String(from.lat));
    params.set("originLon", String(from.lon));
    params.set("originLabel", from.label);
  }
  return `/search?${params}`;
}

const noSubscription = () => () => {};
const NO_TRIPS: RecentTrip[] = [];
const noRecents = () => NO_TRIPS;
let recents: { source: string; trips: RecentTrip[] } = { source: "[]", trips: NO_TRIPS };

function readRecents(): RecentTrip[] {
  const trips = getRecentTrips().slice(0, 3);
  const source = JSON.stringify(trips);
  if (source !== recents.source) recents = { source, trips };
  return recents.trips;
}

export default function HomePage() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const [favorites, setFavorites] = useState<FavoriteJourney[]>([]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    getFavorites().then((saved) => {
      if (active) setFavorites(saved);
    });
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  const favoriteTrips = favorites.filter((f) => f.type !== "line").slice(0, MAX_TRIPS);
  const favoriteLines = favorites.filter((f) => f.type === "line");
  const recentTrips = useSyncExternalStore(noSubscription, readRecents, noRecents);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-0 focus:top-0 focus:z-[1300] focus:bg-background focus:p-4"
      >
        Aller au contenu principal
      </a>
      <header className="safe-area-top relative z-30">
        <div className="mx-auto flex h-16 max-w-lg items-center justify-between px-4">
          <Image
            src="/assets/urbanflow/brand/urbanflow-pictogramme.svg"
            alt="UrbanFlow"
            width={36}
            height={36}
            priority
            className="dark:brightness-150"
          />
          {isAuthenticated && <NotificationBell />}
        </div>
      </header>
      <OfflineBanner />

      <main id="main-content" className="mx-auto w-full max-w-lg flex-1 px-4 pb-[112px] pt-2">
        <h1 className="text-[32px] font-bold leading-tight tracking-[-0.03em]">Où allez-vous ?</h1>
        <Link
          href="/search"
          className="uf-press mt-4 flex h-[58px] items-center gap-3 rounded-[17px] bg-[var(--color-surface)] px-4 text-[17px] text-[var(--color-text-secondary)]"
        >
          <Search size={22} strokeWidth={1.9} aria-hidden="true" />
          Adresse, arrêt ou lieu
        </Link>

        {favoriteTrips.length > 0 && (
          <section aria-label="Trajets favoris" className="mt-2">
            {favoriteTrips.map((trip) => (
              <FavoriteTripRow key={trip.id} trip={trip} />
            ))}
          </section>
        )}
        {favorites.length > 0 && (
          <Link
            href="/favorites"
            className="flex items-center text-sm font-semibold text-[var(--color-primary)]"
          >
            Tous les favoris
          </Link>
        )}

        {favoriteLines.length > 0 && <LineAlerts lines={favoriteLines} />}

        <NearbyDepartures />

        {recentTrips.length > 0 && (
          <section className="mt-7">
            <h2 className="font-bold tracking-tight">Récents</h2>
            {recentTrips.map((trip) => (
              <Link
                key={`${trip.from.label}-${trip.to.label}`}
                href={recentHref(trip)}
                className="uf-row"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{trip.to.label}</span>
                  <span className="block truncate text-[13px] text-[var(--color-text-secondary)]">
                    Depuis {trip.from.label === "Ma position" ? "ma position" : trip.from.label}
                  </span>
                </span>
                <ChevronRight size={18} aria-hidden="true" />
              </Link>
            ))}
          </section>
        )}

        {!authLoading && !isAuthenticated && (
          <Link href="/login?redirect=/" className="uf-row mt-6 border-t border-[var(--color-border)]">
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">Retrouvez vos trajets ici</span>
              <span className="block text-[13px] text-[var(--color-text-secondary)]">
                Connectez-vous pour garder vos favoris
              </span>
            </span>
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        )}
      </main>
    </div>
  );
}

/** Un trajet favori, avec son heure d'arrivée si l'on part maintenant. */
function FavoriteTripRow({ trip }: { trip: FavoriteJourney }) {
  const router = useRouter();
  const { journey, loading } = useTripPreview(trip.origin, trip.destination);
  const arrival = journey && arrivalLabel(journey);

  const open = (event: MouseEvent<HTMLButtonElement>) => {
    if (journey && trip.origin && trip.destination) {
      capturePivot(event.currentTarget);
      router.push(storeTrip(journey, trip.origin, { ...trip.destination, label: trip.to }));
    } else {
      router.push(searchHref(trip));
    }
  };

  return (
    <button
      type="button"
      onClick={open}
      className="uf-press block w-full border-b border-[var(--color-border)] pb-3 pt-4 text-left"
    >
      <span className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate font-semibold">{trip.to}</span>
        {arrival && (
          <>
            <span className="text-sm text-[var(--color-text-secondary)]">arrivée</span>
            <span className="text-lg font-bold tabular-nums tracking-tight">{arrival}</span>
          </>
        )}
      </span>
      <span className="block truncate text-[13px] text-[var(--color-text-secondary)]">
        Depuis {trip.from}
      </span>
      {journey ? (
        <span className="block pt-1.5">
          <JourneyBar segments={journey.segments} badgeSize={20} drawDelay={0} />
        </span>
      ) : (
        loading && (
          <span aria-hidden="true" className="flex h-7 items-center pt-1.5">
            <span className="h-2.5 w-full rounded-full bg-[var(--color-surface)]" />
          </span>
        )
      )}
    </button>
  );
}

/** Perturbations touchant les lignes suivies. Rien ne s'affiche si tout va bien. */
function LineAlerts({ lines }: { lines: FavoriteJourney[] }) {
  const { alerts } = useRealtimeAlerts();
  const disrupted = lines.filter((line) =>
    alerts.some(
      (alert) =>
        alert.severity !== "info" && alertMatchesLine(alert, line.mode, undefined, line.lineId),
    ),
  );
  if (disrupted.length === 0) return null;

  return (
    <Link href="/alerts" className="uf-warn uf-press mt-3 flex min-h-[54px] items-center gap-3 px-4 py-2.5">
      <span className="flex gap-1.5">
        {disrupted.slice(0, 4).map((line) => (
          <LineBadge
            key={line.id}
            shape={lineShape(undefined, line.mode)}
            name={line.mode}
            color={line.modeColor}
            size={26}
          />
        ))}
      </span>
      <span className="flex-1 text-sm font-semibold">
        {disrupted.length > 1 ? "Vos lignes sont perturbées" : "Trafic perturbé"}
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </Link>
  );
}

function NearbyDepartures() {
  const router = useRouter();
  const { lat, lon, loading, error, locate } = useGeolocation();
  const { stops, loading: stopsLoading, error: stopsError } = useNearbyStops(lat, lon, 0.5, 4);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [opened, setOpened] = useState<NearbyStop | null>(null);
  const stop = stops.find((s) => s.id === selectedId) ?? stops[0];

  return (
    <section className="mt-7">
      <h2 className="font-bold tracking-tight">Départs proches</h2>

      {lat === null && (
        <button type="button" className="uf-row" onClick={locate} disabled={loading}>
          <LocateFixed size={21} strokeWidth={1.9} aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">
              {loading ? "Localisation en cours" : "Utiliser ma position"}
            </span>
            <span className="block text-[13px] text-[var(--color-text-secondary)]">
              {error ?? "Pour afficher les arrêts à côté de vous"}
            </span>
          </span>
        </button>
      )}

      {lat !== null && !stop && (
        <p className="py-3 text-sm text-[var(--color-text-secondary)]">
          {stopsLoading
            ? "Recherche des arrêts proches"
            : stopsError
              ? "Les arrêts proches ne répondent pas. Réessayez dans un instant."
              : "Aucun arrêt à moins de 500 m."}
        </p>
      )}

      {stops.length > 1 && (
        <div
          role="group"
          aria-label="Arrêt affiché"
          className="-mx-4 mt-2.5 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]"
        >
          {stops.map((s) => (
            <button
              key={s.id}
              type="button"
              className="uf-chip"
              aria-pressed={s.id === stop?.id}
              onClick={() => setSelectedId(s.id)}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      {stop && (
        <>
          <StopDepartures key={stop.id} stopId={stop.id} />
          <button
            type="button"
            className="text-sm font-semibold text-[var(--color-primary)]"
            onClick={() => setOpened(stop)}
          >
            Tous les départs à {stop.name}
          </button>
        </>
      )}

      <NearbyStopDrawer
        stop={opened}
        onClose={() => setOpened(null)}
        onUseAsOrigin={(s) => {
          const params = new URLSearchParams({
            originLat: String(s.lat),
            originLon: String(s.lon),
            originLabel: s.name,
          });
          router.push(`/search?${params}`);
        }}
      />
    </section>
  );
}

function StopDepartures({ stopId }: { stopId: string }) {
  const { departures, loading, error } = useStopTimes(stopId, 20, 45_000);
  return <DepartureList departures={departures} loading={loading} error={error} max={3} />;
}
