"use client";

import { AnimatePresence, motion } from "framer-motion";
import type { Guidance } from "@/hooks/useGuidance";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { currentStop, minutesFrom, type RideLeg } from "@/lib/guidance";
import { formatClock, readableTextOn } from "@/lib/journeyLine";

interface RideScreenProps {
  leg: RideLeg;
  guidance: Guidance;
  /** Dernière étape : descendre, c'est arriver. */
  last: boolean;
  onAlight: () => void;
}

const ROW = 84;

function headline(leg: RideLeg, guidance: Guidance) {
  const { state, stopsLeft, now } = guidance;
  if (state?.waiting && leg.start !== null) {
    const minutes = Math.max(1, Math.ceil(minutesFrom(now, leg.start)));
    const place = leg.segment.platform ? `, voie ${leg.segment.platform}` : "";
    return { above: "Départ dans", big: String(minutes), unit: "min", below: `à ${formatClock(leg.start)}${place}` };
  }
  const at = leg.end !== null ? `, ${formatClock(leg.end)}` : "";
  if ((state?.fraction ?? 0) >= 1 || stopsLeft === 0) {
    return { above: "Descendez à", name: leg.to, below: "Vérifiez le nom de la station" };
  }
  if (stopsLeft === 1) {
    return { above: "Prochain arrêt", name: leg.to, below: "Préparez-vous à descendre" };
  }
  if (stopsLeft !== null) {
    return { above: "Descendez dans", big: String(stopsLeft), unit: "arrêts", below: `${leg.to}${at}` };
  }
  const left = Math.max(1, Math.round(leg.minutes * (1 - (state?.fraction ?? 0))));
  return { above: "Descendez dans", big: String(left), unit: "min", below: `${leg.to}${at}` };
}

/** À bord : l'écran prend la couleur de la ligne et compte les arrêts. */
export default function RideScreen({ leg, guidance, last, onAlight }: RideScreenProps) {
  const reducedMotion = usePrefersReducedMotion();
  const text = readableTextOn(leg.color);
  const fraction = guidance.state?.fraction ?? 0;
  const info = headline(leg, guidance);
  const stops = leg.stops.length > 1 ? leg.stops.map((s) => s.name) : [leg.from, leg.to];
  const position =
    leg.stops.length > 1 ? currentStop(leg, fraction) : fraction >= 1 ? 1 : 0;
  const estimated = guidance.state?.source === "clock" && !guidance.state.waiting;
  const finished = fraction >= 1;
  const key = info.big ?? info.name;

  return (
    <div
      className="absolute inset-0 flex flex-col pt-[calc(16px+env(safe-area-inset-top,0px))]"
      style={{ backgroundColor: leg.color, color: text, ["--ride" as string]: leg.color }}
    >
      <div className="px-6">
        <div className="flex items-center gap-3 pb-4">
          <span
            className="grid h-[38px] min-w-[38px] place-items-center px-1.5 text-xl font-bold"
            style={{
              backgroundColor: text,
              color: leg.color,
              borderRadius: leg.shape === "metro" ? 19 : 10,
            }}
          >
            {leg.code}
          </span>
          <span className="min-w-0 flex-1 truncate font-semibold">{leg.direction}</span>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <p className="text-lg font-semibold">{info.above}</p>
          <div className="relative overflow-hidden">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.p
                key={key}
                initial={reducedMotion ? { opacity: 0 } : { y: "70%", opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={reducedMotion ? { opacity: 0 } : { y: "-70%", opacity: 0 }}
                transition={{ type: "spring", bounce: 0, duration: 0.42 }}
                className={
                  info.big
                    ? "text-[clamp(72px,26vw,104px)] font-bold tabular-nums leading-[0.95] tracking-[-0.06em]"
                    : "text-balance py-2 text-[clamp(34px,11vw,52px)] font-bold leading-[1.02] tracking-[-0.04em]"
                }
              >
                {info.big ?? info.name}
                {info.unit && (
                  <span className="ml-1 text-[0.35em] tracking-tight"> {info.unit}</span>
                )}
              </motion.p>
            </AnimatePresence>
          </div>
          <p className="pt-1.5 text-lg font-semibold">{info.below}</p>
        </div>
        {estimated && (
          <p className="pt-1 text-[15px] font-medium">Position estimée d&apos;après l&apos;horaire</p>
        )}
        {finished && !last && (
          <button
            type="button"
            onClick={onAlight}
            className="uf-press mt-4 min-h-[52px] w-full rounded-[15px] font-semibold"
            style={{ backgroundColor: text, color: leg.color }}
          >
            Je suis descendu
          </button>
        )}
      </div>

      <div className="uf-rail relative mt-4 min-h-0 flex-1 overflow-hidden">
        <ol
          className="absolute left-6 right-5 top-14 transition-transform duration-500 [transition-timing-function:var(--uf-ease)] motion-reduce:transition-none"
          style={{ transform: `translateY(${-ROW * position}px)` }}
        >
          <span
            aria-hidden="true"
            className="absolute left-[9px] top-4 w-3.5 rounded-full bg-current"
            style={{ height: ROW * (stops.length - 1) }}
          />
          {stops.map((name, i) => (
            <li
              key={`${name}-${i}`}
              className={`relative flex items-start pl-12 leading-8 ${i < position ? "opacity-60" : ""} ${
                i === stops.length - 1 ? "text-[22px] font-bold tracking-tight" : "text-lg font-medium"
              }`}
              style={{ height: ROW }}
            >
              <span
                aria-hidden="true"
                className="absolute left-[5px] top-[5px] size-[22px] rounded-full border-[5px] border-current bg-[var(--ride)]"
              />
              <span className="truncate">{name}</span>
            </li>
          ))}
        </ol>
        <span aria-hidden="true" className="uf-me absolute left-[18px] top-[50px]" />
      </div>
    </div>
  );
}
