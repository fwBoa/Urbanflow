"use client";

import Sheet from "./Sheet";
import DepartureList from "./journey/DepartureList";
import { useDepartures } from "@/hooks/useTransport";
import type { StopGroup } from "@/lib/nearby";
import { walkLabel } from "@/lib/places";

interface NearbyStopDrawerProps {
  stop: StopGroup | null;
  onClose: () => void;
  onDepart: (stop: StopGroup) => void;
  /** Absent quand la destination est déjà en cours de choix. */
  onArrive?: (stop: StopGroup) => void;
}

export default function NearbyStopDrawer({
  stop,
  onClose,
  onDepart,
  onArrive,
}: NearbyStopDrawerProps) {
  return (
    <Sheet
      open={stop !== null}
      title={stop?.name ?? ""}
      subtitle={stop ? walkLabel(stop.meters) : undefined}
      onClose={onClose}
    >
      {stop && (
        <StopContent key={stop.ids.join()} stop={stop} onDepart={onDepart} onArrive={onArrive} />
      )}
    </Sheet>
  );
}

function StopContent({
  stop,
  onDepart,
  onArrive,
}: Pick<NearbyStopDrawerProps, "onDepart" | "onArrive"> & { stop: StopGroup }) {
  const { departures, last, loading, error } = useDepartures(stop.ids, 45_000, true);
  return (
    <>
      <DepartureList departures={departures} last={last} loading={loading} error={error} max={10} />
      <p className="pt-2 text-[13px] text-[var(--color-text-secondary)]">Horaires prévus</p>
      <div className="mt-4 flex gap-2.5">
        <button type="button" className="uf-cta" onClick={() => onDepart(stop)}>
          Partir d&apos;ici
        </button>
        {onArrive && (
          <button type="button" className="uf-cta-quiet" onClick={() => onArrive(stop)}>
            Y aller
          </button>
        )}
      </div>
    </>
  );
}
