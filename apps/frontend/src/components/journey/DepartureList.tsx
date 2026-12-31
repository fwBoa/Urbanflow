import type { StopDeparture } from "@/services/api";
import { groupDepartures } from "@/lib/departures";
import LineBadge from "./LineBadge";

interface DepartureListProps {
  departures: StopDeparture[];
  loading: boolean;
  error?: string | null;
  max?: number;
}

/** Prochains passages : la première attente en grand, les suivantes à côté. */
export default function DepartureList({ departures, loading, error, max }: DepartureListProps) {
  const groups = groupDepartures(departures).slice(0, max);

  if (groups.length === 0) {
    if (loading) {
      return (
        <div role="status" aria-label="Chargement des départs">
          {[0, 1, 2].map((i) => (
            <div key={i} className="uf-row">
              <span className="size-8 rounded-full bg-[var(--color-surface)]" />
              <span className="h-3.5 w-2/5 rounded-full bg-[var(--color-surface)]" />
            </div>
          ))}
        </div>
      );
    }
    return (
      <p className="py-3 text-sm text-[var(--color-text-secondary)]">
        {error
          ? "Les horaires ne répondent pas. Réessayez dans un instant."
          : "Aucun départ prévu prochainement à cet arrêt."}
      </p>
    );
  }

  return (
    <ul>
      {groups.map((group) => {
        const [next, ...following] = group.waits;
        return (
          <li key={group.key} className="uf-row">
            <LineBadge
              shape={group.shape}
              name={group.lineName}
              color={group.lineColor}
              size={32}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{group.headsign}</span>
              {following.length > 0 && (
                <span className="block text-[13px] text-[var(--color-text-secondary)]">
                  puis {following.slice(0, 2).join(" et ")} min
                </span>
              )}
            </span>
            {next === 0 ? (
              <span className="shrink-0 font-semibold">{"< 1 min"}</span>
            ) : (
              <span className="shrink-0 text-2xl font-bold tabular-nums leading-none tracking-tight">
                {next}
                <span className="text-[13px] font-medium tracking-normal"> min</span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
