"use client";

import type { MouseEvent, ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTripPreview } from "@/hooks/useTripPreview";
import { arrivalLabel } from "@/lib/journeyLine";
import { storeTrip } from "@/lib/openTrip";
import { capturePivot } from "@/lib/pivot";
import { replayHref } from "@/lib/replay";
import type { FavoriteJourney } from "@/services/favorites";
import JourneyBar from "./JourneyBar";

interface FavoriteTripRowProps {
  trip: FavoriteJourney;
  /** Calcule l'heure d'arrivée. Chaque aperçu consomme un appel du quota. */
  preview?: boolean;
  action?: ReactNode;
}

/** Un trajet favori, avec son heure d'arrivée si l'on part maintenant. */
export default function FavoriteTripRow({ trip, preview = true, action }: FavoriteTripRowProps) {
  const router = useRouter();
  const { journey, loading } = useTripPreview(
    preview ? trip.origin : undefined,
    preview ? trip.destination : undefined,
  );
  const arrival = journey && arrivalLabel(journey);

  const open = (event: MouseEvent<HTMLButtonElement>) => {
    if (journey && trip.origin && trip.destination) {
      capturePivot(event.currentTarget);
      router.push(storeTrip(journey, trip.origin, { ...trip.destination, label: trip.to }));
    } else {
      router.push(replayHref(trip));
    }
  };

  return (
    <div className="flex items-start gap-1 border-b border-[var(--color-border)]">
      <button type="button" onClick={open} className="uf-press block min-w-0 flex-1 pb-3 pt-4 text-left">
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
      {action}
    </div>
  );
}
