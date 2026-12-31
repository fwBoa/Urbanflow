"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Heart } from "lucide-react";
import AppShell from "@/components/AppShell";
import BottomNotice from "@/components/BottomNotice";
import DeadEnd from "@/components/DeadEnd";
import Sheet from "@/components/Sheet";
import FavoriteTripRow from "@/components/journey/FavoriteTripRow";
import LineBadge from "@/components/journey/LineBadge";
import { useAuth } from "@/contexts/AuthContext";
import { groupByDay } from "@/lib/days";
import { lineShape } from "@/lib/journeyLine";
import { lineHref } from "@/lib/network";
import { replayHref } from "@/lib/replay";
import {
  addFavorite,
  clearHistory,
  fetchFavorites,
  fetchHistory,
  removeFavorite,
  type FavoriteJourney,
  type HistoryJourney,
} from "@/services/favorites";

/** Chaque heure d'arrivée consomme un appel du quota quotidien. */
const MAX_PREVIEWS = 4;

const samePlaces = (a: { from: string; to: string }, b: { from: string; to: string }) =>
  a.from === b.from && a.to === b.to;

const colorOf = (color: string) => (color ? `#${color.replace(/^#+/, "")}` : undefined);

export default function FavoritesPage() {
  const router = useRouter();
  const { isAuthenticated, loading: authLoading } = useAuth();
  const [tab, setTab] = useState<"favorites" | "history">("favorites");
  const [favorites, setFavorites] = useState<FavoriteJourney[] | null>(null);
  const [history, setHistory] = useState<HistoryJourney[]>([]);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<{ text: string; undo?: FavoriteJourney } | null>(null);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    // La session se vérifie d'abord : sans cette attente, un rechargement
    // renvoyait vers la connexion un utilisateur pourtant connecté.
    if (!authLoading && !isAuthenticated) router.replace("/login?redirect=/favorites");
  }, [authLoading, isAuthenticated, router]);

  const load = useCallback(() => {
    Promise.all([fetchFavorites(), fetchHistory()]).then(
      ([saved, done]) => {
        setFavorites(saved);
        setHistory(done);
        setFailed(false);
      },
      () => setFailed(true),
    );
  }, []);

  useEffect(() => {
    if (isAuthenticated) load();
  }, [isAuthenticated, load]);

  const trips = favorites?.filter((f) => f.type !== "line") ?? [];
  const lines = favorites?.filter((f) => f.type === "line") ?? [];

  const remove = async (favorite: FavoriteJourney) => {
    try {
      setFavorites(await removeFavorite(favorite.id));
      setNotice({
        text: favorite.type === "line" ? `${favorite.mode} n'est plus suivi` : "Trajet retiré",
        undo: favorite,
      });
    } catch {
      setNotice({ text: "Le retrait a échoué. Réessayez." });
    }
  };

  const add = async (trip: Omit<FavoriteJourney, "id" | "createdAt">) => {
    try {
      const added = await addFavorite(trip);
      setFavorites((all) => [added, ...(all ?? [])]);
    } catch {
      setNotice({ text: "L'ajout a échoué. Réessayez." });
    }
  };

  const undo = notice?.undo;

  return (
    <AppShell title="Favoris" showBack>
      <div role="group" aria-label="Afficher" className="flex gap-2 pb-3">
        <button
          type="button"
          className="uf-chip"
          aria-pressed={tab === "favorites"}
          onClick={() => setTab("favorites")}
        >
          Favoris
        </button>
        <button
          type="button"
          className="uf-chip"
          aria-pressed={tab === "history"}
          onClick={() => setTab("history")}
        >
          Historique
        </button>
      </div>

      {failed ? (
        <DeadEnd role="alert" title="Vos favoris ne répondent pas" text="Vérifiez votre connexion.">
          <button type="button" className="uf-cta" onClick={load}>
            Réessayer
          </button>
        </DeadEnd>
      ) : favorites === null ? (
        <div role="status" aria-label="Chargement des favoris" className="space-y-7 py-4">
          {[0, 1, 2].map((i) => (
            <span key={i} className="block h-4 w-3/5 rounded-full bg-[var(--color-surface)]" />
          ))}
        </div>
      ) : tab === "favorites" ? (
        favorites.length === 0 ? (
          <DeadEnd
            title="Aucun favori pour l'instant"
            text="Touchez le cœur d'un trajet ou d'une ligne pour le retrouver ici."
          >
            <Link href="/search" className="uf-cta">
              Chercher un trajet
            </Link>
            <Link href="/alerts" className="uf-cta-quiet">
              Voir les lignes
            </Link>
          </DeadEnd>
        ) : (
          <>
            {trips.length > 0 && (
              <section className="pb-6">
                <h2 className="font-bold tracking-tight">Trajets</h2>
                {trips.map((trip, i) => (
                  <FavoriteTripRow
                    key={trip.id}
                    trip={trip}
                    preview={i < MAX_PREVIEWS}
                    action={
                      <HeartButton
                        active
                        label={`Retirer des favoris : ${trip.from} vers ${trip.to}`}
                        onClick={() => void remove(trip)}
                      />
                    }
                  />
                ))}
              </section>
            )}
            {lines.length > 0 && (
              <section>
                <h2 className="font-bold tracking-tight">Lignes suivies</h2>
                {lines.map((line) => {
                  const shape = lineShape(undefined, line.mode);
                  const color = colorOf(line.modeColor);
                  return (
                    <div key={line.id} className="flex items-center border-b border-[var(--color-border)] last:border-b-0">
                      <Link
                        href={lineHref({ id: line.lineId ?? "", name: line.mode, color, shape })}
                        className="flex min-h-[60px] flex-1 items-center gap-3"
                      >
                        <LineBadge shape={shape} name={line.mode} color={color} size={36} decorative />
                        <span className="font-semibold">{line.mode}</span>
                      </Link>
                      <HeartButton
                        active
                        label={`Retirer des favoris : ${line.mode}`}
                        onClick={() => void remove(line)}
                      />
                    </div>
                  );
                })}
              </section>
            )}
          </>
        )
      ) : history.length === 0 ? (
        <DeadEnd
          title="Aucun trajet terminé"
          text="Les trajets suivis avec le guidage s'inscrivent ici à l'arrivée."
        >
          <Link href="/search" className="uf-cta">
            Chercher un trajet
          </Link>
        </DeadEnd>
      ) : (
        <>
          {groupByDay(history, (h) => h.date).map(({ day, items }) => (
            <section key={day} className="pb-5">
              <h2 className="font-bold tracking-tight">{day}</h2>
              {items.map((item) => {
                const saved = trips.find((f) => samePlaces(f, item));
                return (
                  <div key={item.id} className="flex items-center border-b border-[var(--color-border)] last:border-b-0">
                    <Link href={replayHref(item)} className="min-w-0 flex-1 py-3">
                      <span className="block truncate font-semibold">{item.to}</span>
                      <span className="block truncate text-[13px] text-[var(--color-text-secondary)]">
                        Depuis {item.from}, {item.duration}
                      </span>
                    </Link>
                    <HeartButton
                      active={Boolean(saved)}
                      label={`${saved ? "Retirer des" : "Ajouter aux"} favoris : ${item.from} vers ${item.to}`}
                      onClick={() => void (saved ? remove(saved) : add({ ...item, type: "journey" }))}
                    />
                  </div>
                );
              })}
            </section>
          ))}
          <button
            type="button"
            className="text-sm font-semibold text-[var(--color-text-secondary)]"
            onClick={() => setClearing(true)}
          >
            Effacer l&apos;historique
          </button>
        </>
      )}

      <Sheet
        open={clearing}
        title="Effacer l'historique ?"
        subtitle="Vos favoris et vos paliers ne changent pas."
        onClose={() => setClearing(false)}
      >
        <ClearHistory
          candidates={history.filter(
            (item, i) =>
              !trips.some((f) => samePlaces(f, item)) &&
              history.findIndex((other) => samePlaces(other, item)) === i,
          )}
          onDone={() => {
            setClearing(false);
            load();
          }}
          onCancel={() => setClearing(false)}
        />
      </Sheet>

      {notice && (
        <BottomNotice
          key={notice.undo?.id ?? notice.text}
          text={notice.text}
          autoClose
          action={
            undo && {
              label: "Annuler",
              onClick: () => {
                setNotice(null);
                void add(undo);
              },
            }
          }
          onClose={() => setNotice(null)}
        />
      )}
    </AppShell>
  );
}

function HeartButton({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="uf-press -mr-2 mt-1.5 grid size-11 shrink-0 place-items-center"
    >
      <Heart
        size={21}
        aria-hidden="true"
        className={active ? "text-[var(--color-favorite-red)]" : "text-[var(--color-text-secondary)]"}
        fill={active ? "currentColor" : "none"}
      />
    </button>
  );
}

/** Dernière occasion de garder un trajet : l'effacement est définitif. */
function ClearHistory({
  candidates,
  onDone,
  onCancel,
}: {
  candidates: HistoryJourney[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [kept, setKept] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const clear = async () => {
    setBusy(true);
    setFailed(false);
    try {
      for (const item of candidates.filter((c) => kept.includes(c.id))) {
        await addFavorite({ ...item, type: "journey" });
      }
      await clearHistory();
      onDone();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <>
      {candidates.length > 0 && (
        <fieldset className="pb-4">
          <legend className="text-[var(--color-text-secondary)]">
            Cochez les trajets à garder en favoris.
          </legend>
          {candidates.map((item) => {
            const checked = kept.includes(item.id);
            return (
              <label key={item.id} className="uf-row cursor-pointer">
                <input
                  type="checkbox"
                  className="peer sr-only"
                  checked={checked}
                  onChange={() =>
                    setKept((ids) => (checked ? ids.filter((id) => id !== item.id) : [...ids, item.id]))
                  }
                />
                <span
                  aria-hidden="true"
                  className={`grid size-6 shrink-0 place-items-center rounded-[8px] border-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--color-primary)] ${
                    checked
                      ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-background"
                      : "border-[var(--color-border)]"
                  }`}
                >
                  {checked && <Check size={15} strokeWidth={3.5} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{item.to}</span>
                  <span className="block truncate text-[13px] text-[var(--color-text-secondary)]">
                    Depuis {item.from}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      {failed && (
        <p role="alert" className="uf-warn mb-3 px-4 py-3 text-sm font-medium">
          L&apos;historique n&apos;a pas été effacé. Réessayez.
        </p>
      )}
      <div className="space-y-2.5">
        <button type="button" className="uf-cta" disabled={busy} onClick={() => void clear()}>
          {busy ? "Effacement en cours" : kept.length > 0 ? "Garder et effacer" : "Effacer"}
        </button>
        <button type="button" className="uf-cta-quiet" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </>
  );
}
