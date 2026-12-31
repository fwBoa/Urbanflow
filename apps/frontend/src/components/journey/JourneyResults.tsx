"use client";

import { useMemo } from "react";
import type { JourneyResult } from "@/services/api";
import { timeScale } from "@/lib/journeyLine";
import JourneyRow from "./JourneyRow";
import RouteLoader from "./RouteLoader";

export type JourneySort = "fast" | "eco";

interface JourneyResultsProps {
  journeys: JourneyResult[];
  loading: boolean;
  error: string | null;
  sort: JourneySort;
  /** Le réseau ferré est fermé à l'heure demandée. */
  nightClosed: boolean;
  onSelect: (journey: JourneyResult, rank: number) => void;
  onRetry: () => void;
  onLater: () => void;
  onChangeTime: () => void;
  onEdit: () => void;
}

export function sortJourneys(journeys: JourneyResult[], sort: JourneySort): JourneyResult[] {
  return [...journeys].sort((a, b) =>
    sort === "eco"
      ? a.co2Ggrams - b.co2Ggrams || a.durationMinutes - b.durationMinutes
      : a.durationMinutes - b.durationMinutes,
  );
}

/**
 * Écarte la marche de plusieurs heures que Navitia ajoute à la liste : elle
 * écrasait l'échelle de temps et s'affichait comme « le moins de CO₂ ».
 */
export function relevantJourneys(journeys: JourneyResult[]): JourneyResult[] {
  const fastest = Math.min(...journeys.map((j) => j.durationMinutes));
  const kept = journeys.filter(
    (j) =>
      j.segments.some((s) => s.type !== "walking") ||
      j.durationMinutes <= Math.max(45, fastest * 1.5),
  );
  return kept.length > 0 ? kept : journeys;
}

function transferLabel(transfers: number): string {
  if (transfers === 0) return "Direct";
  return transfers === 1 ? "1 correspondance" : `${transfers} correspondances`;
}

function journeyTag(journey: JourneyResult, all: JourneyResult[]): string {
  if (all.length > 1) {
    if (journey === sortJourneys(all, "fast")[0]) return "Le plus rapide";
    const lowest = Math.min(...all.map((j) => j.co2Ggrams));
    const leaders = all.filter((j) => j.co2Ggrams === lowest);
    if (leaders.length === 1 && leaders[0] === journey) return "Le moins de CO₂";
  }
  return transferLabel(journey.transfers);
}

export default function JourneyResults({
  journeys,
  loading,
  error,
  sort,
  nightClosed,
  onSelect,
  onRetry,
  onLater,
  onChangeTime,
  onEdit,
}: JourneyResultsProps) {
  const sorted = useMemo(() => sortJourneys(relevantJourneys(journeys), sort), [journeys, sort]);
  const scale = useMemo(() => timeScale(sorted), [sorted]);

  if (loading) return <RouteLoader label="Recherche des meilleurs trajets" />;

  if (error) {
    return (
      <Message title="Le calcul n'a pas abouti" text="Vérifiez votre connexion, puis réessayez." alert>
        <button type="button" className="uf-cta" onClick={onRetry}>
          Réessayer
        </button>
      </Message>
    );
  }

  if (sorted.length === 0) {
    return (
      <Message
        title="Pas de trajet à cette heure"
        text="Essayez un autre départ, ou une adresse à Paris ou en proche banlieue."
      >
        <button type="button" className="uf-cta" onClick={onChangeTime}>
          Changer l&apos;heure
        </button>
        <button type="button" className="uf-cta-quiet mt-2.5" onClick={onEdit}>
          Changer l&apos;adresse
        </button>
      </Message>
    );
  }

  const estimated = sorted.some((j) => j.isFallback);

  return (
    <section aria-label={`${sorted.length} trajet${sorted.length > 1 ? "s" : ""}`}>
      {estimated && (
        <p className="uf-warn mb-4 px-4 py-3 text-sm">
          <strong>Trajets estimés.</strong> Les horaires réels sont indisponibles : durées calculées
          d&apos;après la distance.
        </p>
      )}
      {!estimated && sorted.some((j) => j.scheduled) && (
        <p role="status" className="mb-4 text-sm text-[var(--color-text-secondary)]">
          Horaires prévus, sans le temps réel.
        </p>
      )}
      {nightClosed && (
        <p
          role="status"
          className="mb-4 rounded-[14px] bg-[var(--color-surface)] px-4 py-3 text-sm text-[var(--color-text-secondary)]"
        >
          <strong>Métro et RER sont fermés la nuit.</strong> Seuls les bus et Noctilien circulent.
          Réouverture vers 5 h 30.
        </p>
      )}
      {scale && (
        <div
          aria-hidden="true"
          className="flex justify-between border-b border-[var(--color-border)] pb-1.5 text-xs tabular-nums text-[var(--color-text-secondary)]"
        >
          {scale.ticks.map((tick, i) => (
            <span key={i}>{tick}</span>
          ))}
        </div>
      )}
      {sorted.map((journey, i) => (
        <JourneyRow
          key={`${journey.departureTime}-${journey.arrivalTime}-${journey.segments.length}-${i}`}
          journey={journey}
          tag={journeyTag(journey, sorted)}
          position={scale?.positions[i]}
          showCo2={sort === "eco"}
          index={i}
          onClick={() => onSelect(journey, i)}
        />
      ))}
      {!estimated && (
        <button type="button" className="uf-cta-quiet mt-4" onClick={onLater}>
          Partir plus tard
        </button>
      )}
    </section>
  );
}

/** Impasse expliquée : la ligne s'interrompt, puis une action permet de repartir. */
function Message({
  title,
  text,
  alert = false,
  children,
}: {
  title: string;
  text: string;
  alert?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div role={alert ? "alert" : "status"} className="pt-8">
      <svg viewBox="0 0 350 60" className="block w-full" aria-hidden="true">
        <g strokeWidth="10" strokeLinecap="round">
          <path d="M22 30H136" stroke="var(--color-primary)" />
          <path d="M168 30H328" stroke="var(--color-border)" strokeDasharray=".1 20" />
        </g>
        <g fill="var(--color-background)" strokeWidth="6">
          <circle cx="22" cy="30" r="11" stroke="var(--color-text-primary)" />
          <circle cx="328" cy="30" r="11" stroke="var(--color-border)" />
        </g>
      </svg>
      <h2 className="mt-6 text-[27px] font-bold leading-tight tracking-tight">{title}</h2>
      <p className="mb-7 mt-2 text-[var(--color-text-secondary)]">{text}</p>
      {children}
    </div>
  );
}
