"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, LocateFixed, Search } from "lucide-react";
import NotificationBell from "@/components/NotificationBell";
import OfflineBanner from "@/components/OfflineBanner";
import NearbyStopDrawer from "@/components/NearbyStopDrawer";
import DepartureList from "@/components/journey/DepartureList";
import FavoriteTripRow from "@/components/journey/FavoriteTripRow";
import LineBadge from "@/components/journey/LineBadge";
import Shortcuts from "@/components/Shortcuts";
import Welcome from "@/components/welcome/Welcome";
import { useAuth } from "@/contexts/AuthContext";
import { useGeolocation } from "@/hooks/useGeolocation";
import { useDepartures, useNearbyStops, useRealtimeAlerts } from "@/hooks/useTransport";
import { lineShape } from "@/lib/journeyLine";
import { lineHref } from "@/lib/network";
import type { StopGroup } from "@/lib/nearby";
import { alertsOfLine, lineState } from "@/lib/traffic";
import { getRecentTrips, type RecentTrip } from "@/lib/recentPlaces";
import { getFavorites } from "@/services/favorites";
import type { FavoriteJourney } from "@/services/favorites";

const MAX_TRIPS = 2;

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

const isFirstUse = () => document.documentElement.hasAttribute("data-welcome");

/** L'accueil, précédé de la bienvenue à la toute première ouverture. */
export default function HomePage() {
  // Rendue par le serveur, puis retirée aussitôt pour qui est déjà venu.
  const firstUse = useSyncExternalStore(noSubscription, isFirstUse, () => true);
  const covered = useSyncExternalStore(noSubscription, isFirstUse, () => false);
  const [welcome, setWelcome] = useState<"open" | "leaving" | "done">("open");
  return (
    <>
      <div inert={covered && welcome === "open"}>
        {/* Remonté dès la sortie : position et adresses viennent d'être données. */}
        <Home key={String(welcome === "open")} />
      </div>
      {firstUse && welcome !== "done" && (
        <Welcome onLeave={() => setWelcome("leaving")} onDone={() => setWelcome("done")} />
      )}
    </>
  );
}

function Home() {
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
        <div className="mx-auto flex min-h-16 max-w-lg items-center justify-between gap-3 px-4 pt-2">
          <h1 className="text-[32px] font-bold leading-tight tracking-[-0.03em]">Où allez-vous ?</h1>
          {isAuthenticated && <NotificationBell />}
        </div>
      </header>
      <OfflineBanner />

      <main id="main-content" className="mx-auto w-full max-w-lg flex-1 px-4 pb-[112px] pt-2">
        <Link
          href="/search"
          className="uf-press mt-1 flex h-[58px] items-center gap-3 rounded-[17px] bg-[var(--color-surface)] px-4 text-[17px] text-[var(--color-text-secondary)]"
        >
          <Search size={22} strokeWidth={1.9} aria-hidden="true" />
          Adresse, arrêt ou lieu
        </Link>
        <Shortcuts />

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

/** Perturbations touchant les lignes suivies. Rien ne s'affiche si tout va bien. */
function LineAlerts({ lines }: { lines: FavoriteJourney[] }) {
  const { alerts } = useRealtimeAlerts();
  // Travaux de nuit et annonces restent dans Trafic : ici, seulement l'urgent.
  const disrupted = lines.filter((line) =>
    ["interrupted", "disrupted"].includes(lineState(alertsOfLine(alerts, line.lineId ?? ""))),
  );
  if (disrupted.length === 0) return null;

  const [first] = disrupted;
  const href =
    disrupted.length === 1
      ? lineHref({
          id: first.lineId ?? "",
          name: first.mode,
          color: first.modeColor,
          shape: lineShape(undefined, first.mode),
        })
      : "/alerts";

  return (
    <Link href={href} className="uf-warn uf-press mt-3 flex min-h-[54px] items-center gap-3 px-4 py-2.5">
      <span className="flex gap-1.5">
        {disrupted.slice(0, 4).map((line) => (
          <LineBadge
            key={line.id}
            shape={lineShape(undefined, line.mode)}
            name={line.mode}
            color={`#${line.modeColor.replace(/^#+/, "")}`}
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
  const { lat, lon, loading, error, locate } = useGeolocation({ approximate: true });
  const { stops, loading: stopsLoading, error: stopsError } = useNearbyStops(lat, lon, 0.5, 4);
  const [selected, setSelected] = useState<string | null>(null);
  const [opened, setOpened] = useState<StopGroup | null>(null);
  const stop = stops.find((s) => s.name === selected) ?? stops[0];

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
              : "Aucun arrêt à moins de 2 km."}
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
              key={s.name}
              type="button"
              className="uf-chip"
              aria-pressed={s.name === stop?.name}
              onClick={() => setSelected(s.name)}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      {stop && (
        <>
          <StopDepartures key={stop.ids.join()} stopIds={stop.ids} />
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
        onDepart={(s) => router.push(placeHref("origin", s))}
        onArrive={(s) => router.push(placeHref("dest", s))}
      />
    </section>
  );
}

function StopDepartures({ stopIds }: { stopIds: string[] }) {
  const { departures, loading, error } = useDepartures(stopIds, 45_000);
  return <DepartureList departures={departures} loading={loading} error={error} max={3} />;
}

function placeHref(field: "origin" | "dest", stop: StopGroup): string {
  return `/search?${new URLSearchParams({
    [`${field}Lat`]: String(stop.lat),
    [`${field}Lon`]: String(stop.lon),
    [`${field}Label`]: stop.name,
  })}`;
}
