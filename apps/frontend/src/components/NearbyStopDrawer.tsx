"use client";

import Sheet from "./Sheet";
import DepartureList from "./journey/DepartureList";
import { useStopTimes } from "@/hooks/useTransport";
import type { NearbyStop } from "@/services/api";

interface NearbyStopDrawerProps {
  stop: NearbyStop | null;
  onClose: () => void;
  onUseAsOrigin: (stop: NearbyStop) => void;
}

export default function NearbyStopDrawer({ stop, onClose, onUseAsOrigin }: NearbyStopDrawerProps) {
  return (
    <Sheet
      open={stop !== null}
      title={stop?.name ?? ""}
      subtitle="Prochains départs, horaires prévus"
      onClose={onClose}
    >
      {stop && <StopContent key={stop.id} stop={stop} onUseAsOrigin={onUseAsOrigin} />}
    </Sheet>
  );
}

function StopContent({
  stop,
  onUseAsOrigin,
}: {
  stop: NearbyStop;
  onUseAsOrigin: (stop: NearbyStop) => void;
}) {
  const { departures, loading, error } = useStopTimes(stop.id, 20, 45_000);
  return (
    <>
      <DepartureList departures={departures} loading={loading} error={error} max={8} />
      <button type="button" className="uf-cta mt-5" onClick={() => onUseAsOrigin(stop)}>
        Partir d&apos;ici
      </button>
    </>
  );
}
