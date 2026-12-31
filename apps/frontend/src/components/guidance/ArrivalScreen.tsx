"use client";

import { Check, Heart } from "lucide-react";
import { motion } from "framer-motion";
import JourneyBar from "@/components/journey/JourneyBar";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import type { JourneySegment } from "@/services/api";

interface ArrivalScreenProps {
  name: string;
  segments: JourneySegment[];
  rows: Array<{ label: string; value: string }>;
  favorite: boolean;
  onToggleFavorite: () => void;
  onDone: () => void;
}

/** La ligne se complète, puis la coche se pose au terminus. */
export default function ArrivalScreen({
  name,
  segments,
  rows,
  favorite,
  onToggleFavorite,
  onDone,
}: ArrivalScreenProps) {
  const reducedMotion = usePrefersReducedMotion();
  return (
    <main className="fixed inset-0 z-[1150] flex h-dvh flex-col overflow-y-auto bg-background px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-[calc(5rem+env(safe-area-inset-top,0px))]">
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col">
        <div className="relative pr-6">
          <JourneyBar segments={segments} badgeSize={24} drawDelay={reducedMotion ? undefined : 200} />
          <motion.span
            aria-hidden="true"
            className="absolute right-0 top-1/2 -mt-5 grid size-10 place-items-center rounded-full bg-[var(--color-eco-green)] text-background"
            initial={reducedMotion ? false : { scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: "spring", bounce: 0.4, duration: 0.5, delay: 0.75 }}
          >
            <Check size={24} strokeWidth={3} />
          </motion.span>
        </div>
        <h1 className="pt-9 text-[34px] font-bold leading-[1.08] tracking-[-0.03em]">
          {name},
          <br />
          vous y êtes.
        </h1>
        <dl className="pt-7">
          {rows.map((row) => (
            <div key={row.label} className="uf-row justify-between">
              <dt className="text-[var(--color-text-secondary)]">{row.label}</dt>
              <dd className="font-bold tabular-nums">{row.value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-auto space-y-2.5 pt-8">
          <button type="button" className="uf-cta" onClick={onDone}>
            Terminer
          </button>
          <button
            type="button"
            className="uf-cta-quiet"
            aria-pressed={favorite}
            onClick={onToggleFavorite}
          >
            <Heart
              size={19}
              aria-hidden="true"
              className={favorite ? "fill-[var(--uf-orange)] text-[var(--uf-orange)]" : ""}
            />
            {favorite ? "Dans vos favoris" : "Ajouter aux favoris"}
          </button>
        </div>
      </div>
    </main>
  );
}
