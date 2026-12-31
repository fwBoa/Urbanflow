import { TriangleAlert } from "lucide-react";
import type { JourneyResult } from "@/services/api";
import { arrivalLabel, clockLabel, lineCode, lineShape, walkingMinutes } from "@/lib/journeyLine";
import { capturePivot } from "@/lib/pivot";
import { getModeLabel } from "@/lib/modeMeta";
import JourneyBar from "./JourneyBar";

interface JourneyRowProps {
  journey: JourneyResult;
  /** Ce qui distingue ce trajet des autres (« Le plus rapide »). */
  tag: string;
  position?: { left: number; width: number };
  showCo2?: boolean;
  index: number;
  onClick: () => void;
}

/** Libellé parlé : la barre dessinée n'est pas lisible par un lecteur d'écran. */
function describeLines(journey: JourneyResult): string {
  const lines = journey.segments
    .filter((s) => s.type !== "walking")
    .map((s) => {
      if (s.type === "velib") return "Vélib'";
      const shape = lineShape(s.mode, s.lineName);
      const code = lineCode(s.lineName, shape);
      return shape === "bus" ? `bus ${code}` : getModeLabel(shape, code);
    });
  return lines.length > 0 ? lines.join(" puis ") : "à pied";
}

export default function JourneyRow({
  journey,
  tag,
  position,
  showCo2 = false,
  index,
  onClick,
}: JourneyRowProps) {
  const arrival = arrivalLabel(journey);
  const departure = clockLabel(journey.departureTime);
  const walk = walkingMinutes(journey);
  const duration =
    journey.durationMinutes < 60
      ? `${journey.durationMinutes} min`
      : `${Math.floor(journey.durationMinutes / 60)} h ${String(journey.durationMinutes % 60).padStart(2, "0")}`;
  const details = [
    departure && `Départ ${departure}`,
    duration,
    walk > 0 && walk < journey.durationMinutes && `${walk} min à pied`,
  ]
    .filter(Boolean)
    .join(", ");
  const disrupted = (journey.alerts?.length ?? 0) > 0;

  return (
    <button
      type="button"
      onClick={(e) => {
        capturePivot(e.currentTarget);
        onClick();
      }}
      className="uf-press block w-full border-b border-[var(--color-border)] pb-3.5 pt-4 text-left last:border-b-0"
    >
      <span className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate font-semibold">{tag}</span>
        {arrival && (
          <>
            <span className="text-sm text-[var(--color-text-secondary)]">arrivée</span>
            <span className="text-2xl font-bold tabular-nums leading-none tracking-tight">
              {arrival}
            </span>
          </>
        )}
      </span>
      <span className="sr-only">
        {describeLines(journey)}.
      </span>
      <span
        className="block py-1.5"
        style={position && { marginLeft: `${position.left}%`, width: `${position.width}%` }}
      >
        <JourneyBar segments={journey.segments} drawDelay={60 + index * 70} />
      </span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[var(--color-text-secondary)]">
        <span className="tabular-nums">{details}</span>
        {showCo2 && (
          <span className="font-semibold text-[var(--color-eco-green)]">
            {journey.co2Ggrams} g de CO₂
          </span>
        )}
        {disrupted && (
          <span className="inline-flex items-center gap-1 font-semibold text-[var(--uf-warn-fg)]">
            <TriangleAlert size={14} aria-hidden="true" />
            Trafic perturbé
          </span>
        )}
      </span>
    </button>
  );
}
