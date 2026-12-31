"use client";

import { useState } from "react";
import { ChevronDown, TriangleAlert } from "lucide-react";
import type { RealtimeAlert } from "@/services/api";
import { distanceLabel, type RideLeg, type TripLeg, type WalkLeg } from "@/lib/guidance";
import { formatClock } from "@/lib/journeyLine";
import { alertMatchesLine } from "@/lib/alerts";
import AddFavoriteLineButton from "@/components/AddFavoriteLineButton";
import LineBadge from "./LineBadge";

interface RouteTimelineProps {
  legs: TripLeg[];
  arrivalName: string;
  arrivalTime: string | null;
  alerts?: RealtimeAlert[];
  /** Rend chaque étape sélectionnable, pour corriger le guidage. */
  onSelect?: (index: number) => void;
  activeIndex?: number;
}

const secondary = "text-[13px] text-[var(--color-text-secondary)]";

function walkTitle(leg: WalkLeg, index: number, total: number): string {
  if (leg.transfer) return "Correspondance";
  if (index === total - 1) return index === 0 ? "Marchez" : "Sortez, puis marchez";
  return leg.to ? `Marchez vers ${leg.to}` : "Marchez";
}

/** Le trajet à la verticale : la même ligne que dans les résultats, dépliée. */
export default function RouteTimeline({
  legs,
  arrivalName,
  arrivalTime,
  alerts = [],
  onSelect,
  activeIndex,
}: RouteTimelineProps) {
  return (
    <ol>
      {legs.map((leg, i) => {
        const previous = legs[i - 1];
        const ringColor = previous?.kind === "ride" ? previous.color : "var(--color-text-primary)";
        return (
          <li
            key={i}
            aria-current={i === activeIndex ? "step" : undefined}
            className="grid grid-cols-[42px_26px_1fr] gap-x-3"
            style={{
              minHeight: leg.kind === "walk" ? 58 + Math.min(leg.minutes, 12) * 2 : 80 + Math.min(leg.minutes, 40) * 2,
            }}
          >
            <span className="text-sm font-semibold tabular-nums">
              {leg.start !== null && formatClock(leg.start)}
            </span>
            <span className="relative" aria-hidden="true">
              {leg.kind === "walk" ? (
                <>
                  <span data-leg="walk" className="uf-walk-v absolute -bottom-2 left-[11px] top-4 w-1" />
                  <span
                    className="absolute left-1 top-px size-[18px] rounded-full border-4 bg-background"
                    style={{ borderColor: ringColor }}
                  />
                </>
              ) : (
                <>
                  <span
                    data-leg="ride"
                    className="absolute -bottom-2 left-2 top-2 w-2.5"
                    style={{ backgroundColor: leg.color }}
                  />
                  <LineBadge
                    shape={leg.shape}
                    name={leg.code}
                    color={leg.color}
                    size={26}
                    decorative
                    className="absolute -top-[3px] left-1/2 -translate-x-1/2 ring-[3px] ring-[var(--color-background)]"
                  />
                </>
              )}
            </span>
            <div className="min-w-0 pb-5">
              {leg.kind === "walk" ? (
                <>
                  <p className="font-semibold">{walkTitle(leg, i, legs.length)}</p>
                  <p className={secondary}>
                    {leg.minutes} min{leg.meters > 0 && `, ${distanceLabel(leg.meters)}`}
                  </p>
                </>
              ) : (
                <RideDetails leg={leg} alerts={alerts} compact={Boolean(onSelect)} />
              )}
              {onSelect &&
                (i === activeIndex ? (
                  <p className="pt-1 text-sm font-semibold text-[var(--color-primary)]">En cours</p>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSelect(i)}
                    className="text-sm font-semibold text-[var(--color-primary)]"
                  >
                    Je suis à cette étape
                  </button>
                ))}
            </div>
          </li>
        );
      })}
      <li className="grid grid-cols-[42px_26px_1fr] gap-x-3">
        <span className="text-sm font-semibold tabular-nums">{arrivalTime}</span>
        <span className="relative" aria-hidden="true">
          <span
            className="absolute left-1 top-px size-[18px] rounded-full border-4 border-[var(--color-text-primary)] bg-background"
          />
        </span>
        <p className="min-w-0 font-semibold">{arrivalName}</p>
      </li>
    </ol>
  );
}

function RideDetails({
  leg,
  alerts,
  compact,
}: {
  leg: RideLeg;
  alerts: RealtimeAlert[];
  compact: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { segment } = leg;
  const lineAlerts =
    leg.shape === "velib"
      ? []
      : alerts.filter((a) =>
          alertMatchesLine(a, segment.lineName || segment.mode || "", segment.mode, segment.lineId),
        );
  const stopsText =
    leg.stopCount > 0
      ? `${leg.stopCount} arrêt${leg.stopCount > 1 ? "s" : ""}, ${leg.minutes} min`
      : `${leg.minutes} min`;
  const between = leg.stops.slice(1, -1);

  return (
    <>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-bold">{leg.from || "Montez à bord"}</p>
          <p className={secondary}>
            {leg.shape === "velib" ? `Vélib' jusqu'à ${leg.to}` : `Direction ${leg.direction}`}
            {segment.platform && `, voie ${segment.platform}`}
          </p>
        </div>
        {!compact && leg.shape !== "velib" && (
          <AddFavoriteLineButton
            lineId={segment.lineId}
            lineName={segment.lineName}
            mode={segment.mode}
            lineColor={segment.lineColor}
            size="md"
          />
        )}
      </div>
      {!compact && between.length > 0 ? (
        <>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="flex items-center gap-1 text-[13px] font-semibold text-[var(--color-primary)]"
          >
            {stopsText}
            <ChevronDown
              size={16}
              aria-hidden="true"
              className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}
            />
          </button>
          {open && (
            <ul className={`space-y-1.5 pb-2 ${secondary}`}>
              {between.map((stop, i) => (
                <li key={`${stop.name}-${i}`} className="flex justify-between gap-3">
                  <span>{stop.name}</span>
                  {stop.minutes !== null && (
                    <span className="tabular-nums">{formatClock(stop.minutes)}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className={`pt-1 ${secondary}`}>{stopsText}</p>
      )}
      {!compact &&
        lineAlerts.slice(0, 2).map((alert) => (
          <details key={alert.id} className="uf-warn mt-2 px-3.5 py-2.5 text-[13px]">
            <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold">
              <TriangleAlert size={16} aria-hidden="true" className="shrink-0" />
              <span className="flex-1">{alert.headerText || "Trafic perturbé"}</span>
              {alert.descriptionText && alert.descriptionText !== alert.headerText && (
                <ChevronDown size={16} aria-hidden="true" className="shrink-0" />
              )}
            </summary>
            {alert.descriptionText && alert.descriptionText !== alert.headerText && (
              <p className="pt-2">{alert.descriptionText}</p>
            )}
          </details>
        ))}
    </>
  );
}
