"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  Bike,
  CornerUpLeft,
  CornerUpRight,
  Footprints,
  RotateCw,
  Share,
  TriangleAlert,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import DynamicMap from "@/components/DynamicMap";
import type { MapPolyline } from "@/components/MapComponent";
import Sheet from "@/components/Sheet";
import JourneyBar from "@/components/journey/JourneyBar";
import LineBadge from "@/components/journey/LineBadge";
import RouteTimeline from "@/components/journey/RouteTimeline";
import type { Guidance } from "@/hooks/useGuidance";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import {
  distanceLabel,
  nextTurn,
  type RideLeg,
  type TripLeg,
  type Turn,
  type WalkLeg,
} from "@/lib/guidance";
import { formatClock } from "@/lib/journeyLine";
import { setStatusBarColor } from "@/lib/statusBar";
import type { JourneySegment } from "@/services/api";
import RideScreen from "./RideScreen";

interface GuidanceViewProps {
  guidance: Guidance;
  legs: TripLeg[];
  segments: JourneySegment[];
  arrivalName: string;
  polylines: MapPolyline[];
  voice: boolean;
  onToggleVoice: () => void;
  rerouting: boolean;
  onReroute: () => void;
  onStop: () => void;
}

const TURN_ICONS: Record<Turn["icon"], typeof ArrowUp> = {
  straight: ArrowUp,
  left: CornerUpLeft,
  right: CornerUpRight,
  "slight-left": ArrowUpLeft,
  "slight-right": ArrowUpRight,
  uturn: Undo2,
};

/** Point d'où s'ouvre l'écran suivant : la position de l'utilisateur. */
const WIPE_ORIGIN = "47px 55%";

export default function GuidanceView(props: GuidanceViewProps) {
  const { guidance, legs, segments, arrivalName, voice, onToggleVoice, onStop } = props;
  const reducedMotion = usePrefersReducedMotion();
  const [stepsOpen, setStepsOpen] = useState(false);
  const index = guidance.state?.legIndex ?? 0;
  const leg = legs[index];
  const inVehicle = leg.kind === "ride" && leg.shape !== "velib";

  // La barre d'état prend la couleur de la ligne, puis revient au thème.
  const barColor = inVehicle ? leg.color : undefined;
  useEffect(() => {
    setStatusBarColor(barColor);
    return () => setStatusBarColor();
  }, [barColor]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const arrival = formatClock(guidance.now + guidance.remaining);
  const total = legs.reduce((sum, l) => sum + l.minutes + (l.kind === "ride" ? l.wait : 0), 0);
  const done =
    legs
      .slice(0, index)
      .reduce((sum, l) => sum + l.minutes + (l.kind === "ride" ? l.wait : 0), 0) +
    (leg.kind === "ride" ? leg.wait : 0) * (guidance.state?.waiting ? 0 : 1) +
    leg.minutes * (guidance.state?.fraction ?? 0);
  const lastLeg = index === legs.length - 1;
  const canConfirmArrival =
    lastLeg && (guidance.state?.source === "clock" || (guidance.state?.fraction ?? 0) > 0.8);

  return (
    <div
      role="region"
      aria-label="Guidage"
      className="fixed inset-0 z-[1150] flex h-dvh select-none flex-col overflow-hidden overscroll-none bg-background"
    >
      <div className="relative min-h-0 flex-1">
        <AnimatePresence initial={false}>
          <motion.div
            key={index}
            className="absolute inset-0"
            initial={
              reducedMotion ? { opacity: 0 } : { clipPath: `circle(0% at ${WIPE_ORIGIN})` }
            }
            animate={
              reducedMotion ? { opacity: 1 } : { clipPath: `circle(150% at ${WIPE_ORIGIN})` }
            }
            exit={{ opacity: 1, transition: { duration: 0.56 } }}
            transition={
              reducedMotion ? { duration: 0.15 } : { duration: 0.56, ease: [0.5, 0, 0.1, 1] }
            }
          >
            {inVehicle ? (
              <RideScreen leg={leg} guidance={guidance} onAlight={() => guidance.goTo(index + 1)} last={lastLeg} />
            ) : leg.kind === "walk" && leg.transfer ? (
              <TransferScreen
                leg={leg}
                previous={legs[index - 1] as RideLeg}
                next={legs[index + 1] as RideLeg}
              />
            ) : (
              <MapScreen {...props} leg={leg} next={legs[index + 1]} />
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="relative z-10 -mt-6 shrink-0 rounded-t-[26px] bg-background px-5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3 shadow-[0_-6px_24px_rgb(13_22_42/0.14)]">
        <button
          type="button"
          onClick={() => setStepsOpen(true)}
          aria-label="Voir toutes les étapes"
          className="relative block w-full py-2"
        >
          <JourneyBar segments={segments} badgeSize={20} />
          <span
            aria-hidden="true"
            className="absolute top-1/2 size-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-[#2478E5] shadow-md transition-[left] duration-500"
            style={{ left: `${Math.min(100, (done / Math.max(1, total)) * 100)}%` }}
          />
        </button>
        <div className="flex items-center gap-3 pt-1">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] text-[var(--color-text-secondary)]">Arrivée</p>
            <p className="flex items-baseline gap-2.5">
              <span className="text-[31px] font-bold tabular-nums leading-none tracking-tight">
                {arrival}
              </span>
              <span className="truncate text-sm tabular-nums text-[var(--color-text-secondary)]">
                {Math.max(1, Math.round(guidance.remaining))} min
              </span>
            </p>
          </div>
          <button
            type="button"
            className="uf-round"
            onClick={() => void shareArrival(arrivalName, arrival)}
            aria-label="Partager mon heure d'arrivée"
          >
            <Share size={20} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="uf-round"
            onClick={onToggleVoice}
            aria-pressed={voice}
            aria-label="Annonces vocales"
          >
            {voice ? <Volume2 size={21} aria-hidden="true" /> : <VolumeX size={21} aria-hidden="true" />}
          </button>
          <button type="button" className="uf-round" onClick={onStop} aria-label="Arrêter le guidage">
            <X size={22} aria-hidden="true" />
          </button>
        </div>
        {canConfirmArrival && (
          <button type="button" className="uf-cta mt-3" onClick={guidance.finish}>
            Je suis arrivé à destination
          </button>
        )}
      </div>

      <Sheet open={stepsOpen} title="Étapes du trajet" onClose={() => setStepsOpen(false)}>
        <RouteTimeline
          legs={legs}
          arrivalName={arrivalName}
          arrivalTime={arrival}
          activeIndex={index}
          onSelect={(i) => {
            guidance.goTo(i);
            setStepsOpen(false);
          }}
        />
      </Sheet>
    </div>
  );
}

/** Message prêt à envoyer : l'heure change en route, pas le lien. */
async function shareArrival(place: string, time: string) {
  const text = `J'arrive vers ${time} (${place}).`;
  try {
    if (navigator.share) await navigator.share({ text });
    else await navigator.clipboard.writeText(text);
  } catch {
    // Partage annulé.
  }
}

/** Dehors, à pied ou en Vélib' : la carte, et la prochaine action par-dessus. */
function MapScreen({
  guidance,
  leg,
  next,
  arrivalName,
  polylines,
  rerouting,
  onReroute,
}: GuidanceViewProps & { leg: TripLeg; next?: TripLeg }) {
  const { state, position, heading, late } = guidance;
  const fraction = state?.fraction ?? 0;
  const turn = leg.kind === "walk" && state?.source === "gps" ? nextTurn(leg, fraction) : null;
  const target = next ? leg.to : arrivalName;
  const remaining = leg.meters * (1 - fraction);
  const start = leg.path[0];

  let card: ReactNode;
  if (state?.offRoute) {
    card = (
      <div role="alert" className="rounded-[22px] bg-background p-4 shadow-xl">
        <p className="flex items-start gap-3 text-xl font-bold leading-tight tracking-tight text-[var(--uf-warn-fg)]">
          <TriangleAlert size={26} aria-hidden="true" className="shrink-0" />
          Vous vous éloignez de l&apos;itinéraire
        </p>
        <button type="button" className="uf-cta mt-4" onClick={onReroute} disabled={rerouting}>
          <RotateCw size={19} aria-hidden="true" className={rerouting ? "animate-spin" : ""} />
          {rerouting ? "Calcul en cours" : "Recalculer maintenant"}
        </button>
      </div>
    );
  } else {
    const Icon = turn ? TURN_ICONS[turn.icon] : leg.kind === "ride" ? Bike : Footprints;
    card = (
      <div className="flex items-center gap-4 rounded-[22px] bg-[var(--uf-cta)] p-4 text-[var(--uf-on-cta)] shadow-xl">
        <Icon size={42} strokeWidth={2.2} aria-hidden="true" className="shrink-0" />
        <div className="min-w-0">
          <p className="text-[32px] font-bold tabular-nums leading-none tracking-tight">
            {distanceLabel(turn ? turn.meters : remaining)}
          </p>
          <p className="truncate pt-1.5 text-[17px] font-medium">
            {turn?.street || `Vers ${target || "la destination"}`}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 bg-[var(--color-map-area)]">
      <DynamicMap
        center={position ? [position.lat, position.lon] : (start ?? undefined)}
        zoom={17}
        polylines={polylines}
        userPosition={position ? { ...position, heading } : null}
        followUser
        zoomControl={false}
        // Par pas de 3° : la boussole tremble, la carte ne doit pas suivre.
        bearing={heading !== null && heading >= 0 ? Math.round(heading / 3) * 3 : 0}
        className="uf-map-under-panel"
      />
      <div className="pointer-events-none absolute inset-x-3.5 top-[calc(12px+env(safe-area-inset-top,0px))] space-y-2.5 *:pointer-events-auto">
        {card}
        {guidance.gpsError && !position && (
          <p role="status" className="uf-warn px-4 py-3 text-sm font-medium shadow-lg">
            {guidance.gpsError} Le guidage suit l&apos;horaire.
          </p>
        )}
        {next?.kind === "ride" && !state?.offRoute && (
          <div className="rounded-2xl bg-background px-4 py-3 shadow-lg">
            <div className="flex items-center gap-3">
              <LineBadge shape={next.shape} name={next.code} color={next.color} size={28} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{next.direction}</span>
              {next.start !== null && (
                <span className="font-bold tabular-nums">{formatClock(next.start)}</span>
              )}
            </div>
            {late > 1 && (
              <div className="mt-2 flex items-center justify-between gap-3 text-sm text-[var(--uf-warn-fg)]">
                <span className="font-medium">Vous risquez de le manquer de {late} min</span>
                <button
                  type="button"
                  className="shrink-0 font-bold underline"
                  onClick={onReroute}
                  disabled={rerouting}
                >
                  {rerouting ? "Calcul…" : "Recalculer"}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Dans une station : pas de carte utile, mais des panneaux à suivre. */
function TransferScreen({
  leg,
  previous,
  next,
}: {
  leg: WalkLeg;
  previous: RideLeg;
  next: RideLeg;
}) {
  const sign = next.shape === "rer" ? `RER ${next.code}` : next.shape === "bus" ? `Bus ${next.code}` : `ligne ${next.code}`;
  return (
    <div className="absolute inset-0 flex flex-col bg-[var(--color-surface)] px-6 pt-[calc(24px+env(safe-area-inset-top,0px))]">
      <p className="text-[var(--color-text-secondary)]">Correspondance</p>
      <p className="text-[clamp(52px,19vw,74px)] font-bold leading-none tracking-[-0.055em]">
        {leg.minutes} min
      </p>
      <p className="pt-3 text-xl font-bold leading-snug tracking-tight">
        Suivez les panneaux {sign}
        <br />
        vers {next.direction}
      </p>
      <div className="relative -mx-6 mt-6 min-h-0 flex-1 overflow-hidden *:ml-6" aria-hidden="true">
        <span className="absolute left-4 top-0 h-7 w-3.5" style={{ backgroundColor: previous.color }} />
        <span className="uf-walk-v absolute bottom-[104px] left-[21px] top-16 w-1" />
        <span className="uf-me absolute left-[1px] top-4" />
        <span className="absolute left-14 top-[26px] font-semibold">{previous.to}</span>
        <span
          className="absolute bottom-0 left-4 h-20 w-3.5"
          style={{ backgroundColor: next.color }}
        />
        <LineBadge
          shape={next.shape}
          name={next.code}
          color={next.color}
          size={38}
          decorative
          className="absolute bottom-[62px] left-1 ring-4 ring-[var(--color-surface)]"
        />
        <span className="absolute bottom-[68px] left-14 text-lg font-bold tabular-nums">
          {next.start !== null ? `Départ ${formatClock(next.start)}` : next.from}
        </span>
      </div>
    </div>
  );
}

