"use client";

import { Suspense } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Heart, Route } from "lucide-react";
import { useFavoriteLines } from "@/hooks/useFavoriteLines";
import { useLinesByMode, useRealtimeAlerts } from "@/hooks/useTransport";
import { lineShape, readableTextOn } from "@/lib/journeyLine";
import { findLine, type NetworkLine } from "@/lib/network";
import { STATE_LABEL, alertState, byState, lineState, periodLabel } from "@/lib/traffic";
import type { RealtimeAlert } from "@/services/api";

export default function LinePage() {
  return (
    <Suspense>
      <Line />
    </Suspense>
  );
}

const RADIUS = { metro: 31, velib: 31, rer: 17, train: 17, bus: 12, tram: 4 };

function Line() {
  const router = useRouter();
  const params = useParams();
  const search = useSearchParams();
  const id = typeof params.id === "string" ? params.id.toUpperCase() : "";
  const valid = /^C\d{5}$/.test(id);
  const { linesByMode, loading: linesLoading } = useLinesByMode();
  // Demander la ligne précise couvre aussi les bus, absents de l'état général.
  const { alerts, loading, error, refresh } = useRealtimeAlerts(valid ? id : undefined);
  const { isFollowed, toggle, failed } = useFavoriteLines();

  const name = search.get("name");
  const color = search.get("color") ?? "";
  const line: NetworkLine | undefined =
    findLine(linesByMode, id) ??
    (name
      ? {
          id,
          name,
          code: name.replace(/^bus\s+/i, ""),
          color: /^#[0-9a-f]{6}$/i.test(color) ? color : "#1A5A73",
          shape: lineShape(undefined, name),
        }
      : undefined);

  const background = line?.color ?? "#1A5A73";
  const text = readableTextOn(background);
  const veil = text === "#FFFFFF" ? "rgb(255 255 255 / 0.2)" : "rgb(26 26 46 / 0.1)";
  const sorted = valid ? [...alerts].sort(byState) : [];
  const state = lineState(sorted);
  const quiet = state === "normal" || state === "info";
  const followed = line ? isFollowed(line) : false;

  const goBack = () => {
    if (window.history.length > 1) router.back();
    else router.push("/alerts");
  };

  return (
    <div className="min-h-dvh bg-background">
      <header
        className="safe-area-top"
        style={{ backgroundColor: background, color: text }}
      >
        <div className="mx-auto max-w-lg px-4 pb-10 pt-2">
          <div className="flex justify-between">
            <button
              type="button"
              onClick={goBack}
              aria-label="Retour"
              className="uf-round"
              style={{ backgroundColor: veil }}
            >
              <ArrowLeft size={21} aria-hidden="true" />
            </button>
            {line && (
              <button
                type="button"
                onClick={() => void toggle(line)}
                aria-pressed={followed}
                className="uf-press flex min-h-11 items-center gap-2 rounded-full px-4 font-semibold"
                style={{ backgroundColor: veil }}
              >
                <Heart size={19} aria-hidden="true" fill={followed ? "currentColor" : "none"} />
                {followed ? "Suivie" : "Suivre"}
              </button>
            )}
          </div>
          <div className="flex items-center gap-4 pt-6">
            {line && (
              <span
                className="grid h-[62px] min-w-[62px] shrink-0 place-items-center px-2 text-[32px] font-bold tracking-tight"
                style={{
                  backgroundColor: text,
                  color: background,
                  borderRadius: RADIUS[line.shape],
                  fontSize: line.code.length > 2 ? 24 : 32,
                }}
              >
                <span aria-hidden="true">{line.code}</span>
              </span>
            )}
            <h1 className="text-[30px] font-bold leading-tight tracking-[-0.03em]">
              <span className="sr-only">{line?.name ?? "Ligne"} : </span>
              {error
                ? "État inconnu"
                : loading || (!line && linesLoading)
                  ? "Chargement"
                  : STATE_LABEL[quiet ? "normal" : state]}
            </h1>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-lg px-4 pb-10 pt-6">
        {failed && (
          <p role="status" className="uf-warn mb-4 px-4 py-3 text-sm font-medium">
            La ligne n&apos;a pas pu être enregistrée. Réessayez.
          </p>
        )}
        {error && (
          <div role="alert">
            <p className="text-[var(--color-text-secondary)]">
              L&apos;état du trafic ne répond pas. Impossible de dire si la ligne circule
              normalement.
            </p>
            <button type="button" className="uf-cta mt-5" onClick={refresh}>
              Réessayer
            </button>
          </div>
        )}
        {!error && !loading && sorted.length === 0 && (
          <p className="text-[var(--color-text-secondary)]">
            Aucune perturbation signalée aujourd&apos;hui ni demain.
          </p>
        )}
        {line && !quiet && !error && (
          <button
            type="button"
            className="uf-cta mb-7"
            onClick={() =>
              router.push(`/search?${new URLSearchParams({ avoid: id, avoidName: line.name })}`)
            }
          >
            <Route size={19} aria-hidden="true" />
            Chercher un trajet sans cette ligne
          </button>
        )}
        {sorted.map((alert) => (
          <AlertBlock key={alert.id} alert={alert} />
        ))}
      </main>
    </div>
  );
}

function AlertBlock({ alert }: { alert: RealtimeAlert }) {
  const period = periodLabel(alert);
  const paragraphs = (alert.fullText ?? alert.descriptionText ?? "")
    .split("\n")
    .filter((p) => p.trim());
  return (
    <article className="border-b border-[var(--color-border)] pb-6 pt-5 first-of-type:pt-0 last:border-b-0">
      <p className="text-[13px] font-semibold text-[var(--color-text-secondary)]">
        {STATE_LABEL[alertState(alert)]}
        {period && `, ${period.charAt(0).toLowerCase()}${period.slice(1)}`}
      </p>
      <h2 className="pt-1 text-lg font-bold leading-snug tracking-tight">{alert.headerText}</h2>
      {paragraphs.map((p, i) => (
        <p key={i} className="pt-2 [overflow-wrap:anywhere]">
          {p}
        </p>
      ))}
    </article>
  );
}
