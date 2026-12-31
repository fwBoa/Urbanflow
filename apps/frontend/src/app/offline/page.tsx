"use client";

import { useEffect, useMemo, useState } from "react";
import { RotateCw } from "lucide-react";
import DeadEnd from "@/components/DeadEnd";
import RouteTimeline from "@/components/journey/RouteTimeline";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { dayLabel } from "@/lib/days";
import { buildLegs } from "@/lib/guidance";
import { arrivalLabel, clockLabel } from "@/lib/journeyLine";
import { getLastTrip, type LastTrip } from "@/services/offlineDb";

/** Servie à la place d'une autre page : recharger suffit à la retrouver. */
function retry() {
  if (window.location.pathname === "/offline") window.location.assign("/");
  else window.location.reload();
}

export default function OfflinePage() {
  const online = useOnlineStatus();
  const [last, setLast] = useState<LastTrip | null>(null);

  useEffect(() => {
    let active = true;
    getLastTrip().then((found) => active && setLast(found));
    return () => {
      active = false;
    };
  }, []);

  const saved = last && new Date(last.timestamp);
  const savedAt =
    saved &&
    `${dayLabel(saved.toISOString()).toLowerCase()} à ${saved.toLocaleTimeString("fr-FR", { hour: "numeric", minute: "2-digit" })}`;
  const legs = useMemo(() => (last ? buildLegs(last.trip.segments) : []), [last]);
  const retryButton = (
    <button type="button" className={last ? "uf-cta-quiet" : "uf-cta"} onClick={retry}>
      <RotateCw size={19} aria-hidden="true" />
      {online ? "Reprendre" : "Réessayer"}
    </button>
  );

  return (
    <main
      id="main-content"
      className="safe-area-top mx-auto min-h-dvh max-w-lg bg-background px-4 pb-12"
    >
      {last && legs.length > 0 ? (
        <>
          <h1 className="pt-6 text-[27px] font-bold leading-tight tracking-tight">
            Votre dernier trajet reste disponible
          </h1>
          <p className="pb-6 pt-2 text-[var(--color-text-secondary)]">
            {online ? "Vous êtes de nouveau en ligne. " : "Vous êtes hors ligne. "}
            Horaires enregistrés {savedAt}, sans mise à jour.
          </p>
          <div className="flex items-end justify-between gap-4 pb-6">
            <h2 className="min-w-0 text-xl font-bold leading-tight tracking-tight">
              {last.label ?? legs[legs.length - 1].to}
            </h2>
            <p className="shrink-0 text-lg font-bold tabular-nums tracking-tight">
              {clockLabel(last.trip.departureTime)} – {arrivalLabel(last.trip)}
            </p>
          </div>
          <RouteTimeline
            legs={legs}
            arrivalName={last.label ?? legs[legs.length - 1].to}
            arrivalTime={arrivalLabel(last.trip)}
          />
          <div className="pt-8">{retryButton}</div>
        </>
      ) : (
        <DeadEnd
          heading="h1"
          title="Vous êtes hors ligne"
          text="Dès le retour du réseau, vos trajets et les horaires reviendront."
        >
          {retryButton}
        </DeadEnd>
      )}
    </main>
  );
}
