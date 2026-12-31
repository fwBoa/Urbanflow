"use client";

import { Check } from "lucide-react";

/** Paliers de trajets, dans l'ordre. Le serveur garde la date de chacun. */
export const MILESTONES = [1, 10, 25];

/** Avancement de 0 à 1, chaque tronçon de ligne valant un palier. */
export function milestoneProgress(trips: number): number {
  const next = MILESTONES.findIndex((step) => trips < step);
  if (next === -1) return 1;
  if (next === 0) return 0;
  const from = MILESTONES[next - 1];
  return (next - 1 + (trips - from) / (MILESTONES[next] - from)) / (MILESTONES.length - 1);
}

/** Les trajets terminés, dessinés comme une ligne dont chaque palier est une station. */
export default function MilestoneLine({ trips }: { trips: number }) {
  const progress = milestoneProgress(trips);
  return (
    <div className="relative mx-3 mt-5 h-[58px]" aria-hidden="true">
      <span className="absolute inset-x-0 top-1.5 h-2.5 rounded-full bg-[var(--color-border)]" />
      <span
        className="uf-draw absolute left-0 top-1.5 h-2.5 rounded-full bg-[var(--color-primary)]"
        style={{ width: `${progress * 100}%` }}
      />
      {MILESTONES.map((step, i) => {
        const reached = trips >= step;
        return (
          <span
            key={step}
            className="absolute top-0 flex w-16 -translate-x-1/2 flex-col items-center gap-1.5"
            style={{ left: `${(i / (MILESTONES.length - 1)) * 100}%` }}
          >
            <span
              className={`grid size-[22px] place-items-center rounded-full border-4 ${
                reached
                  ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-background"
                  : "border-[var(--color-border)] bg-background"
              }`}
            >
              {reached && <Check size={13} strokeWidth={3.5} />}
            </span>
            <span
              className={`text-[13px] font-semibold tabular-nums ${reached ? "" : "text-[var(--color-text-secondary)]"}`}
            >
              {step === 1 ? "1er" : step}
            </span>
          </span>
        );
      })}
    </div>
  );
}
