"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Briefcase, Check, House } from "lucide-react";
import DepartureList from "@/components/journey/DepartureList";
import JourneyBar from "@/components/journey/JourneyBar";
import PlacePicker from "@/components/PlacePicker";
import Sheet from "@/components/Sheet";
import { useAuth } from "@/contexts/AuthContext";
import { useGeolocation } from "@/hooks/useGeolocation";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { useDepartures, useNearbyStops } from "@/hooks/useTransport";
import { useTripPreview } from "@/hooks/useTripPreview";
import { saveGeolocConsent } from "@/lib/consent";
import { groupDepartures } from "@/lib/departures";
import { keepFocusInside } from "@/lib/focus";
import { arrivalLabel } from "@/lib/journeyLine";
import { LivingLine, navBarPose, samplePath } from "@/lib/line";
import { opened, takeOverLogo } from "@/lib/opening";
import {
  readNoShortcuts,
  readShortcuts,
  saveShortcut,
  subscribeShortcuts,
  type ShortcutKey,
} from "@/lib/shortcuts";
import { drawingIn, drawingPose, MAP, PLACES, tripPose, type Drawing } from "./poses";

type Step = "trip" | "nearby" | "places";
const STEPS: Step[] = ["trip", "nearby", "places"];

const CHATELET = { lat: 48.8584, lon: 2.347 };
const EXAMPLES = [
  { label: "Gare de Lyon", lat: 48.8443, lon: 2.3744 },
  { label: "Sacré-Cœur", lat: 48.8867, lon: 2.3431 },
  { label: "Tour Eiffel", lat: 48.8556, lon: 2.298 },
];

const secondary = "text-[var(--color-text-secondary)]";

interface WelcomeProps {
  /** Dès le départ, pour préparer l'accueil pendant que la ligne le rejoint. */
  onLeave: () => void;
  onDone: () => void;
}

/**
 * Première utilisation : essayer un trajet, voir ce qui passe à côté, garder
 * ses deux adresses. Une seule ligne traverse les trois écrans et devient la
 * barre d'onglets. Tout se passe d'un geste.
 */
export default function Welcome({ onLeave, onDone }: WelcomeProps) {
  const { isAuthenticated } = useAuth();
  const reducedMotion = usePrefersReducedMotion();
  const [ready, setReady] = useState(false);
  /** La ligne est arrivée à la place du trajet, qui peut se dessiner. */
  const [arrived, setArrived] = useState(false);
  const [step, setStep] = useState<Step>("trip");
  const [leaving, setLeaving] = useState(false);
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [lineColors, setLineColors] = useState<string[]>([]);
  const [editing, setEditing] = useState<ShortcutKey | null>(null);
  const places = useSyncExternalStore(subscribeShortcuts, readShortcuts, readNoShortcuts);

  const rootRef = useRef<HTMLDivElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const lineRef = useRef<LivingLine | null>(null);

  // ─── La ligne ───
  const place = useCallback(
    (durationMs: number) => {
      const slot = slotRef.current?.getBoundingClientRect();
      const line = lineRef.current;
      if (!slot || !line) return;
      if (step === "trip") {
        setDrawing(null);
        void line.moveTo(tripPose(slot), durationMs).then(() => setArrived(true));
        return;
      }
      // Téléphone couché : le dessin est masqué, faute de place.
      const next = slot.height > 0 ? drawingIn(slot) : null;
      setDrawing(next);
      if (!next) return;
      void line.moveTo(drawingPose(next, step === "nearby" ? MAP.you : PLACES.line), durationMs);
    },
    [step],
  );

  useEffect(() => {
    let active = true;
    void opened.then((logo) => {
      if (!active || !pathRef.current) return;
      lineRef.current = new LivingLine(pathRef.current);
      if (logo) takeOverLogo(lineRef.current, logo);
      // Sans ouverture à l'écran, la ligne arrive par la gauche.
      else lineRef.current.set({ points: samplePath(`M-60 ${window.innerHeight / 2}H-10`), width: 10 });
      setReady(true);
    });
    return () => {
      active = false;
      lineRef.current?.stop();
    };
  }, []);

  useLayoutEffect(() => {
    if (!ready || leaving) return;
    // La place du dessin n'est connue qu'une fois l'étape affichée.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    place(reducedMotion ? 0 : 680);
    const redraw = () => place(0);
    window.addEventListener("resize", redraw);
    return () => window.removeEventListener("resize", redraw);
  }, [ready, leaving, place, reducedMotion]);

  // ─── Écran modal ───
  useEffect(() => {
    if (ready) titleRef.current?.focus({ preventScroll: true });
  }, [ready, step]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const navBar = document.querySelector<HTMLElement>(".uf-navbar");
    document.body.style.overflow = "hidden";
    if (navBar) navBar.inert = true;
    const onKeyDown = (e: KeyboardEvent) => {
      // Le tiroir d'adresse, posé par-dessus, garde lui-même son focus.
      if (rootRef.current?.contains(document.activeElement)) keepFocusInside(e, rootRef.current);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      if (navBar) navBar.inert = false;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const finish = async () => {
    setLeaving(true);
    document.documentElement.removeAttribute("data-welcome");
    onLeave();
    await lineRef.current?.moveTo(navBarPose(), reducedMotion ? 0 : 560);
    onDone();
  };
  const skip = () => {
    if (step !== "places") saveGeolocConsent(false, isAuthenticated);
    void finish();
  };

  const index = STEPS.indexOf(step);
  const titleProps = { ref: titleRef, tabIndex: -1 };
  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Bienvenue sur UrbanFlow"
      data-step={step}
      data-ready={ready || undefined}
      data-leaving={leaving || undefined}
      className="uf-welcome"
    >
      <svg className="absolute inset-0 size-full" aria-hidden="true">
        {step === "nearby" && drawing && (
          <g className="uf-welcome-map" strokeWidth={8 * Math.min(1.15, drawing.scale)}>
            {MAP.others.map((d, i) => (
              <path
                key={d}
                d={drawing.path(d)}
                pathLength={1}
                style={{ stroke: lineColors[i] ?? "var(--color-border)" }}
              />
            ))}
          </g>
        )}
        {step === "places" && drawing && (
          <g fill="var(--color-primary)">
            <path className="uf-welcome-fill" data-on={places.home ? "" : undefined} d={drawing.path(PLACES.home)} />
            <path className="uf-welcome-fill" data-on={places.work ? "" : undefined} d={drawing.path(PLACES.work)} />
          </g>
        )}
        <path ref={pathRef} className="uf-living-line" />
        {step === "nearby" && drawing && (
          <g className="uf-welcome-you" data-on={lineColors.length > 0 ? "" : undefined}>
            <circle cx={drawing.x} cy={drawing.y} r={58 * drawing.scale} fill="var(--color-primary)" />
            <circle
              cx={drawing.x}
              cy={drawing.y}
              r={13 * drawing.scale}
              fill="var(--color-background)"
              stroke="var(--color-text-primary)"
              strokeWidth={5 * drawing.scale}
            />
          </g>
        )}
      </svg>

      <div className="uf-welcome-body safe-area-top safe-area-bottom">
        <div className="flex h-14 shrink-0 items-center justify-between">
          <Stations index={index} />
          <button type="button" className={`font-semibold ${secondary}`} onClick={skip}>
            Passer
          </button>
        </div>

        {step === "trip" && (
          <TripStep
            titleProps={titleProps}
            slotRef={slotRef}
            ready={ready}
            arrived={arrived}
            onNext={() => setStep("nearby")}
          />
        )}
        {step === "nearby" && (
          <NearbyStep
            titleProps={titleProps}
            slotRef={slotRef}
            onLines={setLineColors}
            onAnswer={(granted) => saveGeolocConsent(granted, isAuthenticated)}
            onNext={() => setStep("places")}
          />
        )}
        {step === "places" && (
          <div key="places" className="uf-welcome-step">
            <Title {...titleProps} text="Gardées sur cet appareil, sans compte.">
              Rentrez en un geste
            </Title>
            <div ref={slotRef} className="uf-welcome-art" />
            <div className="grid shrink-0 gap-2">
              <PlaceButton icon={House} name="Maison" empty="Ajouter la maison" label={places.home?.label} onClick={() => setEditing("home")} />
              <PlaceButton icon={Briefcase} name="Travail" empty="Ajouter le travail" label={places.work?.label} onClick={() => setEditing("work")} />
            </div>
            <div className="uf-welcome-actions">
              <button type="button" className="uf-cta" onClick={() => void finish()}>
                {places.home || places.work ? "Terminer" : "Plus tard"}
              </button>
            </div>
          </div>
        )}
      </div>

      <Sheet
        open={editing !== null}
        title={editing === "work" ? "Où travaillez-vous ?" : "Où habitez-vous ?"}
        subtitle="Gardé sur cet appareil uniquement"
        onClose={() => setEditing(null)}
      >
        {editing && (
          <PlacePicker
            key={editing}
            onPick={(picked) => {
              saveShortcut(editing, picked);
              setEditing(null);
            }}
          />
        )}
      </Sheet>
    </div>
  );
}

/** Avancement, dessiné comme trois stations. */
function Stations({ index }: { index: number }) {
  return (
    <div role="img" aria-label={`Étape ${index + 1} sur ${STEPS.length}`} className="uf-stations">
      <span className="uf-stations-done" style={{ transform: `scaleX(${index / (STEPS.length - 1)})` }} />
      {STEPS.map((name, i) => (
        <i key={name} data-on={i <= index ? "" : undefined} />
      ))}
    </div>
  );
}

interface TitleProps {
  ref: React.Ref<HTMLHeadingElement>;
  tabIndex: number;
}

function Title({ text, children, ...rest }: TitleProps & { text?: string; children: string }) {
  return (
    <div className="shrink-0">
      <h2 {...rest} className="text-balance text-[30px] font-bold leading-[1.12] tracking-[-0.03em] !outline-none [@media(max-height:620px)]:text-[26px]">
        {children}
      </h2>
      {text && <p className={`pt-2 ${secondary}`}>{text}</p>}
    </div>
  );
}

function transfersLabel(count: number): string {
  if (count === 0) return "sans changement";
  return count === 1 ? "un changement" : `${count} changements`;
}

interface StepProps {
  titleProps: TitleProps;
  slotRef: React.Ref<HTMLDivElement>;
  onNext: () => void;
}

/** Un vrai trajet, calculé maintenant, avant toute autorisation. */
function TripStep({ titleProps, slotRef, ready, arrived, onNext }: StepProps & { ready: boolean; arrived: boolean }) {
  const [chosen, setChosen] = useState(EXAMPLES[0]);
  const { journey, loading } = useTripPreview(ready ? CHATELET : undefined, chosen);
  const arrival = journey && arrivalLabel(journey);
  const drawn = journey !== null && arrived;

  return (
    <div className="uf-welcome-step">
      <Title {...titleProps} text="Essayez : depuis Châtelet, vers…">
        Votre trajet tient sur une ligne
      </Title>
      <div role="group" aria-label="Destination" className="flex shrink-0 gap-1.5 pt-5">
        {EXAMPLES.map((place) => (
          <button
            key={place.label}
            type="button"
            className="uf-chip !flex-auto justify-center whitespace-nowrap !px-1.5 !text-sm"
            aria-pressed={place === chosen}
            onClick={() => setChosen(place)}
          >
            {place.label}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-center pb-[12dvh] [@media(max-height:620px)]:pb-0" aria-live="polite">
        <p className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-lg font-semibold">{chosen.label}</span>
          {arrival && (
            <>
              <span className={`text-sm ${secondary}`}>arrivée</span>
              <span className="text-[34px] font-bold leading-none tabular-nums tracking-tight">{arrival}</span>
            </>
          )}
        </p>
        <div ref={slotRef} className="relative my-4 h-8" data-drawn={drawn ? "" : undefined}>
          {drawn && (
            <span key={chosen.label} className="absolute inset-x-0 top-0.5 bg-background">
              <JourneyBar segments={journey.segments} badgeSize={30} drawDelay={0} />
            </span>
          )}
        </div>
        <p className={`min-h-11 text-[15px] ${secondary}`}>
          {journey
            ? `${journey.durationMinutes} min, ${transfersLabel(journey.transfers)}. Les pointillés se font à pied. La longueur suit la durée.`
            : loading || !ready
              ? "Calcul du trajet"
              : "Aucun trajet à montrer pour l'instant. Vous pourrez en chercher un juste après."}
        </p>
      </div>
      <div className="uf-welcome-actions">
        <button type="button" className="uf-cta" onClick={onNext}>
          Continuer
        </button>
      </div>
    </div>
  );
}

interface NearbyStepProps extends StepProps {
  onLines: (colors: string[]) => void;
  onAnswer: (granted: boolean) => void;
}

/** Le plan est gris ; accepter lui donne ses couleurs et ses départs. */
function NearbyStep({ titleProps, slotRef, onLines, onAnswer, onNext }: NearbyStepProps) {
  const { lat, lon, loading: locating, error, locate } = useGeolocation({ approximate: true });
  const { stops, loading: searching, error: stopsError } = useNearbyStops(lat, lon, 0.5, 4);
  const stop = stops[0];

  const accept = () => {
    onAnswer(true);
    locate();
  };
  const settled = lat !== null || error !== null;
  let message: string | null = null;
  if (error) message = "Position indisponible. Vous pourrez l'activer plus tard, depuis l'accueil.";
  else if (lat !== null && !stop)
    message = searching
      ? "Recherche des arrêts proches"
      : stopsError
        ? "Les arrêts proches ne répondent pas. Ils seront sur l'accueil."
        : "Aucun arrêt à moins de 2 km. Cherchez un trajet depuis l'accueil.";

  return (
    <div className="uf-welcome-step">
      <Title {...titleProps}>Ce qui passe près de vous</Title>
      <div ref={slotRef} className="uf-welcome-art" />
      <div className="min-h-[136px] shrink-0" aria-live="polite">
        {stop ? (
          <NearbyDepartures stopIds={stop.ids} onLines={onLines} />
        ) : (
          <p className={secondary}>
            {message ?? (
              <>
                Votre position trouve les arrêts proches et vous guide en route. Elle n&apos;est jamais
                enregistrée sur nos serveurs.{" "}
                <Link href="/privacy" className="inline underline">
                  Confidentialité
                </Link>
              </>
            )}
          </p>
        )}
      </div>
      <div className="uf-welcome-actions">
        {settled ? (
          <button type="button" className="uf-cta" onClick={onNext}>
            Continuer
          </button>
        ) : (
          <>
            <button type="button" className="uf-cta" onClick={accept} disabled={locating}>
              {locating ? "Localisation en cours" : "Utiliser ma position"}
            </button>
            <button
              type="button"
              className={`font-semibold ${secondary}`}
              onClick={() => {
                onAnswer(false);
                onNext();
              }}
            >
              Continuer sans
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function NearbyDepartures({ stopIds, onLines }: { stopIds: string[]; onLines: (colors: string[]) => void }) {
  const { departures, loading, error } = useDepartures(stopIds);
  const colors = [...new Set(groupDepartures(departures).map((group) => group.lineColor))];
  const key = colors.slice(0, MAP.others.length).join();

  useEffect(() => {
    onLines(key ? key.split(",") : []);
  }, [key, onLines]);

  return <DepartureList departures={departures} loading={loading} error={error} max={2} />;
}

interface PlaceButtonProps {
  icon: typeof House;
  name: string;
  empty: string;
  label?: string;
  onClick: () => void;
}

function PlaceButton({ icon: Icon, name, empty, label, onClick }: PlaceButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="uf-press flex min-h-[58px] items-center gap-3 rounded-[15px] bg-[var(--color-surface)] px-4 text-left"
    >
      <Icon size={20} strokeWidth={1.9} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 flex-1">
        {label ? (
          <>
            <span className="block font-semibold">{name}</span>
            <span className={`block truncate text-[13px] ${secondary}`}>{label}</span>
          </>
        ) : (
          <span className={secondary}>{empty}</span>
        )}
      </span>
      {label && <Check size={20} aria-hidden="true" className="shrink-0 text-[var(--color-eco-green)]" />}
    </button>
  );
}
