"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Construction, OctagonX, RotateCw, Search, TriangleAlert, X } from "lucide-react";
import AppShell from "@/components/AppShell";
import LineBadge from "@/components/journey/LineBadge";
import { useFavoriteLines } from "@/hooks/useFavoriteLines";
import { useElevators, useLinesByMode, useRealtimeAlerts } from "@/hooks/useTransport";
import { formatClock, lineShape } from "@/lib/journeyLine";
import { NETWORK_MODES, lineHref, networkLines } from "@/lib/network";
import {
  STATE_LABEL,
  alertShape,
  alertsOfLine,
  bareLineId,
  lineState,
  periodLabel,
  trafficItems,
  type LineState,
  type TrafficItem,
} from "@/lib/traffic";
import type { AffectedLine } from "@/services/api";
import type { FavoriteJourney } from "@/services/favorites";
import type { RealtimeAlert } from "@/services/api";

const secondary = "text-[13px] text-[var(--color-text-secondary)]";
const MAX_BADGES = 7;

function colorOf(line: AffectedLine): string | undefined {
  return line.color ? `#${line.color.replace(/^#/, "")}` : undefined;
}

function hrefOf(line: AffectedLine): string {
  return lineHref({
    id: line.lineId ?? "",
    name: line.name,
    color: colorOf(line),
    shape: alertShape(line),
  });
}

function StateIcon({ state }: { state: LineState }) {
  const className =
    state === "interrupted"
      ? "text-[var(--color-favorite-red)]"
      : state === "disrupted"
        ? "text-[var(--uf-warn-fg)]"
        : "text-[var(--color-text-secondary)]";
  const Icon = state === "interrupted" ? OctagonX : state === "works" ? Construction : TriangleAlert;
  return <Icon size={16} aria-hidden="true" className={`shrink-0 ${className}`} />;
}

export default function TrafficPage() {
  const { alerts, loading, error, updatedAt, refresh } = useRealtimeAlerts();
  const { linesByMode, loading: linesLoading } = useLinesByMode();
  const { lines: followed } = useFavoriteLines();
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();

  const items = useMemo(() => {
    const matches = (item: TrafficItem) =>
      !wanted ||
      item.title.toLowerCase().includes(wanted) ||
      item.alert.fullText?.toLowerCase().includes(wanted) ||
      item.lines.some((l) => l.name.toLowerCase().includes(wanted) || l.code.toLowerCase() === wanted);
    return trafficItems(alerts).filter(matches);
  }, [alerts, wanted]);
  const current = items.filter((i) => i.state === "interrupted" || i.state === "disrupted");
  const works = items.filter((i) => i.state === "works");
  const upcoming = items.filter((i) => i.state === "upcoming");

  return (
    <AppShell title="Trafic">
      <div className="uf-fields relative rounded-2xl bg-[var(--color-surface)]">
        <Search
          size={19}
          aria-hidden="true"
          className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)]"
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Ligne, station ou mot"
          aria-label="Filtrer le trafic"
          autoComplete="off"
          enterKeyHint="search"
          className="h-[50px] w-full appearance-none bg-transparent pl-12 pr-12 [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            aria-label="Effacer"
            onClick={() => setQuery("")}
            className="absolute right-1 top-1/2 grid size-11 -translate-y-1/2 place-items-center"
          >
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </div>

      {followed.length > 0 && !wanted && (
        <section className="pt-6">
          <h2 className="font-bold tracking-tight">Mes lignes</h2>
          {followed.map((line) => (
            <FollowedLine key={line.id} favorite={line} networkAlerts={alerts} networkError={Boolean(error)} />
          ))}
        </section>
      )}

      {error ? (
        <div role="alert" className="uf-warn mt-6 px-4 py-4">
          <p className="font-semibold">L&apos;état du trafic ne répond pas</p>
          <p className="pt-1 text-sm">Impossible de dire si les lignes circulent normalement.</p>
          <button type="button" onClick={refresh} className="pt-1 text-sm font-bold underline">
            Réessayer
          </button>
        </div>
      ) : (
        <>
          <section className="pt-6">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-bold tracking-tight">En ce moment</h2>
              {updatedAt && (
                <button
                  type="button"
                  onClick={refresh}
                  className={`flex items-center gap-1.5 ${secondary}`}
                >
                  <RotateCw size={13} aria-hidden="true" />À{" "}
                  {formatClock(updatedAt.getHours() * 60 + updatedAt.getMinutes())}
                  <span className="sr-only">, actualiser</span>
                </button>
              )}
            </div>
            {loading ? (
              <Placeholder label="Lecture de l'état du trafic" />
            ) : current.length > 0 ? (
              current.map((item) => <ItemRow key={item.alert.id} item={item} />)
            ) : (
              <p className="py-3 text-[15px] text-[var(--color-text-secondary)]">
                {wanted
                  ? "Aucune perturbation ne correspond."
                  : "Métro, RER, tram et Transilien circulent sans perturbation signalée."}
              </p>
            )}
          </section>

          {upcoming.length > 0 && (
            <section className="pt-6">
              <h2 className="font-bold tracking-tight">À venir</h2>
              {upcoming.map((item) => (
                <ItemRow key={item.alert.id} item={item} />
              ))}
            </section>
          )}
          {works.length > 0 && (
            <Disclosure title={`Travaux en cours, ${works.length}`} open={Boolean(wanted)}>
              {works.map((item) => (
                <ItemRow key={item.alert.id} item={item} />
              ))}
            </Disclosure>
          )}
        </>
      )}

      {!wanted && (
        <section className="pt-6">
          <h2 className="font-bold tracking-tight">Toutes les lignes</h2>
          {linesLoading ? (
            <Placeholder label="Chargement des lignes" />
          ) : (
            NETWORK_MODES.map((mode) => (
              <div key={mode.key} className="pt-3">
                <h3 className={secondary}>{mode.label}</h3>
                <ul className="-mx-1 flex flex-wrap pt-1">
                  {networkLines(linesByMode, mode.key).map((line) => {
                    const state = lineState(alertsOfLine(alerts, line.id));
                    const flagged = state === "interrupted" || state === "disrupted";
                    return (
                      <li key={line.id}>
                        <Link
                          href={lineHref(line)}
                          className="uf-press relative grid size-[50px] place-items-center"
                          aria-label={error ? line.name : `${line.name}, ${STATE_LABEL[state].toLowerCase()}`}
                        >
                          <LineBadge
                            shape={line.shape}
                            name={line.code}
                            color={line.color}
                            size={36}
                            decorative
                          />
                          {flagged && (
                            <span
                              aria-hidden="true"
                              className={`absolute right-0.5 top-0.5 grid size-[18px] place-items-center rounded-full border-2 border-background text-[11px] font-bold text-white ${
                                state === "interrupted" ? "bg-[#C22B2B]" : "bg-[#B34413]"
                              }`}
                            >
                              !
                            </span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </section>
      )}

      {!wanted && (
        <Disclosure title="Ascenseurs en panne">
          <ElevatorList />
        </Disclosure>
      )}
    </AppShell>
  );
}

function ItemRow({ item }: { item: TrafficItem }) {
  const period = periodLabel(item.alert);
  const only = item.lines.length === 1 ? item.lines[0] : null;
  const content = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex flex-wrap items-center gap-1.5">
          {item.lines.slice(0, MAX_BADGES).map((line) =>
            only ? (
              <LineBadge key={line.name} shape={alertShape(line)} name={line.code} color={colorOf(line)} size={28} />
            ) : (
              <Link key={line.name} href={hrefOf(line)} className="uf-press !min-h-0">
                <LineBadge shape={alertShape(line)} name={line.code} color={colorOf(line)} size={28} />
              </Link>
            ),
          )}
          {item.lines.length > MAX_BADGES && (
            <span className={secondary}>+{item.lines.length - MAX_BADGES}</span>
          )}
        </span>
        <span className="font-semibold leading-snug">{item.title}</span>
        <span className={`flex flex-wrap items-center gap-x-1.5 ${secondary}`}>
          {item.state !== "upcoming" && (
            <>
              <StateIcon state={item.state} />
              {STATE_LABEL[item.state]}
            </>
          )}
          {period && (item.state === "upcoming" ? period : `, ${period.charAt(0).toLowerCase()}${period.slice(1)}`)}
        </span>
      </span>
      {only && <ChevronRight size={18} aria-hidden="true" className="shrink-0" />}
    </>
  );
  return only ? (
    <Link href={hrefOf(only)} className="uf-row">
      {content}
    </Link>
  ) : (
    <div className="uf-row">{content}</div>
  );
}

/** Ligne suivie. Un bus n'est pas dans l'état général : on le demande à part. */
function FollowedLine({
  favorite,
  networkAlerts,
  networkError,
}: {
  favorite: FavoriteJourney;
  networkAlerts: RealtimeAlert[];
  networkError: boolean;
}) {
  const id = bareLineId(favorite.lineId);
  const shape = lineShape(undefined, favorite.mode);
  return shape === "bus" && /^C\d{5}$/.test(id) ? (
    <FollowedBus favorite={favorite} id={id} />
  ) : (
    <FollowedRow favorite={favorite} alerts={alertsOfLine(networkAlerts, id)} error={networkError} />
  );
}

function FollowedBus({ favorite, id }: { favorite: FavoriteJourney; id: string }) {
  const { alerts, error } = useRealtimeAlerts(id);
  return <FollowedRow favorite={favorite} alerts={alerts} error={Boolean(error)} />;
}

function FollowedRow({
  favorite,
  alerts,
  error,
}: {
  favorite: FavoriteJourney;
  alerts: RealtimeAlert[];
  error: boolean;
}) {
  const shape = lineShape(undefined, favorite.mode);
  const color = favorite.modeColor ? `#${favorite.modeColor.replace(/^#+/, "")}` : undefined;
  const state = lineState(alerts);
  const quiet = state === "normal" || state === "info";
  return (
    <Link
      href={lineHref({ id: favorite.lineId ?? "", name: favorite.mode, color, shape })}
      className="uf-row"
    >
      <LineBadge shape={shape} name={favorite.mode} color={color} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{error ? "État inconnu" : STATE_LABEL[quiet ? "normal" : state]}</span>
        {!quiet && !error && (
          <span className={`block truncate ${secondary}`}>{alerts[0].headerText}</span>
        )}
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </Link>
  );
}

/** Contenu utile à certains, bruit pour d'autres : replié, et monté à l'ouverture. */
function Disclosure({
  title,
  open: forced = false,
  children,
}: {
  title: string;
  open?: boolean;
  children: ReactNode;
}) {
  const [toggled, setToggled] = useState(false);
  const open = forced || toggled;
  return (
    <section className="mt-5 border-t border-[var(--color-border)]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setToggled((o) => !o)}
        className="uf-row"
      >
        <span className="flex-1 font-semibold">{title}</span>
        <ChevronDown
          size={20}
          aria-hidden="true"
          className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && children}
    </section>
  );
}

function ElevatorList() {
  const { elevators, loading, error } = useElevators();
  if (loading) return <Placeholder label="Chargement des ascenseurs" />;
  if (error || elevators.length === 0) {
    return (
      <p className={`py-3 ${secondary}`}>
        {error ? "L'état des ascenseurs ne répond pas." : "Aucune panne signalée."}
      </p>
    );
  }
  return (
    <ul>
      {elevators.map((e) => (
        <li key={e.id} className="uf-row !min-h-0">
          <span>
            <span className="block font-semibold">{e.station}</span>
            <span className={`block ${secondary}`}>{e.text}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Placeholder({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 py-4">
      <span className="block h-4 w-3/5 rounded-full bg-[var(--color-surface)]" />
      <span className="block h-4 w-2/5 rounded-full bg-[var(--color-surface)]" />
    </div>
  );
}
