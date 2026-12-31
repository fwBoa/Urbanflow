"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, CircleX, RotateCw, Trash2 } from "lucide-react";
import AppShell from "@/components/AppShell";
import DeadEnd from "@/components/DeadEnd";
import Field from "@/components/Field";
import Sheet from "@/components/Sheet";
import { useAuth } from "@/contexts/AuthContext";
import {
  adminApi,
  type DashboardStats,
  type GtfsStatus,
  type ServicesHealth,
  type User,
} from "@/services/admin";

const BADGES: [string, string][] = [
  ["first_trip", "Premier trajet"],
  ["explorer", "Dix trajets"],
  ["regular", "Vingt-cinq trajets"],
  ["velib_fan", "Trois favoris"],
  ["eco_warrior", "500 g de CO₂ évités"],
  ["carbon_neutral", "5 kg de CO₂ évités"],
];

const secondary = "text-[13px] text-[var(--color-text-secondary)]";
const control = "h-[54px] w-full rounded-[14px] bg-[var(--color-surface)] px-4";

interface Dashboard {
  stats: DashboardStats;
  users: User[];
  gtfs: GtfsStatus;
  health: ServicesHealth | null;
}

const count = (n: number) => n.toLocaleString("fr-FR");

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

export default function AdminPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const isAdmin = user?.role === "admin";
  const [data, setData] = useState<Dashboard | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; failed?: boolean } | null>(null);
  const [toDelete, setToDelete] = useState<User | null>(null);

  useEffect(() => {
    if (!authLoading && !isAdmin) router.replace("/");
  }, [authLoading, isAdmin, router]);

  const load = useCallback(async () => {
    try {
      const [stats, users, gtfs, health] = await Promise.all([
        adminApi.getDashboard(),
        adminApi.getUsers(),
        adminApi.getGtfsStatus(),
        adminApi.getServicesHealth().catch(() => null),
      ]);
      setData({ stats, users, gtfs, health });
      setFailed(null);
    } catch (error) {
      setFailed(messageOf(error, "Le serveur ne répond pas."));
    }
  }, []);

  useEffect(() => {
    // Chargement initial ; l'état n'est écrit qu'après la réponse du serveur.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isAdmin) void load();
  }, [isAdmin, load]);

  // Le rechargement dure quelques minutes : on suit son avancement.
  const reloading = data?.gtfs.loading ?? false;
  const loadedAt = data?.gtfs.lastLoadTime;
  useEffect(() => {
    if (!reloading) return;
    const timer = setInterval(async () => {
      const gtfs = await adminApi.getGtfsStatus().catch(() => null);
      if (!gtfs || gtfs.loading) return;
      setData((current) => current && { ...current, gtfs });
      setNotice(
        gtfs.lastLoadTime === loadedAt
          ? { text: "Le rechargement a échoué. Les anciens horaires restent en place.", failed: true }
          : { text: "Horaires rechargés." },
      );
    }, 5000);
    return () => clearInterval(timer);
  }, [reloading, loadedAt]);

  /** Exécute une action et en rend compte en haut de page. */
  const run = async (action: () => Promise<string>, fallback: string) => {
    try {
      setNotice({ text: await action() });
    } catch (error) {
      setNotice({ text: messageOf(error, fallback), failed: true });
    }
    window.scrollTo({ top: 0 });
  };

  const reloadGtfs = () =>
    run(async () => {
      const { message } = await adminApi.reloadGtfs();
      await load();
      return message;
    }, "Le rechargement n'a pas pu démarrer.");

  if (!isAdmin) return null;

  return (
    <AppShell
      title="Administration"
      showBack
      rightAction={
        <button type="button" onClick={() => void load()} aria-label="Actualiser" className="uf-round">
          <RotateCw size={19} aria-hidden="true" />
        </button>
      }
    >
      {notice && (
        <p
          role={notice.failed ? "alert" : "status"}
          className={`mb-5 px-4 py-3 text-sm font-medium ${
            notice.failed ? "uf-warn" : "rounded-[14px] bg-[var(--color-surface)]"
          }`}
        >
          {notice.text}
        </p>
      )}

      {failed && !data ? (
        <DeadEnd role="alert" title="Tableau de bord indisponible" text={failed}>
          <button type="button" className="uf-cta" onClick={() => void load()}>
            Réessayer
          </button>
        </DeadEnd>
      ) : !data ? (
        <div role="status" aria-label="Chargement" className="space-y-7 py-2">
          {[0, 1, 2].map((i) => (
            <span key={i} className="block h-5 w-3/5 rounded-full bg-[var(--color-surface)]" />
          ))}
        </div>
      ) : (
        <>
          <Totals stats={data.stats} />
          <Section title="Services">
            {data.health ? (
              data.health.checks.map((check) => (
                <div key={check.name} className="uf-row !min-h-[50px]">
                  {check.status === "up" ? (
                    <CircleCheck size={19} role="img" aria-label="En marche" className="text-[var(--color-eco-green)]" />
                  ) : (
                    <CircleX size={19} role="img" aria-label="En panne" className="text-[var(--color-favorite-red)]" />
                  )}
                  <span className="min-w-0 flex-1 truncate font-medium">{check.name}</span>
                  <span className={secondary}>
                    {check.detail ?? (check.latencyMs != null ? `${check.latencyMs} ms` : "")}
                  </span>
                </div>
              ))
            ) : (
              <p className={`py-3 ${secondary}`}>État des services indisponible.</p>
            )}
          </Section>
          <Section title="Horaires du réseau">
            <p className="pt-2">{data.gtfs.loaded ? "Chargés" : "Non chargés"}</p>
            <p className={`pb-4 ${secondary}`}>
              {data.gtfs.stats &&
                `${count(data.gtfs.stats.routes)} lignes, ${count(data.gtfs.stats.stops)} arrêts, ${count(data.gtfs.stats.trips)} trajets. `}
              {data.gtfs.lastLoadTime &&
                `Dernier chargement le ${new Date(data.gtfs.lastLoadTime).toLocaleString("fr-FR")}.`}
            </p>
            <button type="button" className="uf-cta-quiet" disabled={reloading} onClick={() => void reloadGtfs()}>
              {reloading ? "Rechargement en cours" : "Recharger les horaires"}
            </button>
          </Section>
          <Broadcast run={run} />
          <BadgeTest users={data.users.filter((u) => !u.deletedAt)} run={run} />
          <Section title={`Utilisateurs (${data.users.length})`}>
            {data.users.map((u) => (
              <div key={u.id} className="uf-row">
                <span className="min-w-0 flex-1">
                  <span className={`block truncate font-medium ${u.deletedAt ? "line-through" : ""}`}>
                    {u.email}
                  </span>
                  <span className={`block ${secondary}`}>
                    {u.role === "admin" && "Administrateur. "}
                    {u.deletedAt
                      ? `Supprimé le ${new Date(u.deletedAt).toLocaleDateString("fr-FR")}, effacé sous 30 jours`
                      : `Inscrit le ${new Date(u.createdAt).toLocaleDateString("fr-FR")}, ${
                          u.lastLoginAt
                            ? `vu le ${new Date(u.lastLoginAt).toLocaleDateString("fr-FR")}`
                            : "jamais reconnecté"
                        }`}
                  </span>
                </span>
                {!u.deletedAt && u.id !== user.id && (
                  <button
                    type="button"
                    onClick={() => setToDelete(u)}
                    aria-label={`Supprimer ${u.email}`}
                    className="-mr-2 grid size-11 shrink-0 place-items-center text-[var(--color-favorite-red)]"
                  >
                    <Trash2 size={18} aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </Section>
        </>
      )}

      <Sheet
        open={toDelete !== null}
        title="Supprimer cet utilisateur ?"
        subtitle={toDelete ? `${toDelete.email} ne pourra plus se connecter. Ses données seront effacées sous 30 jours.` : ""}
        onClose={() => setToDelete(null)}
      >
        <div className="space-y-2.5">
          <button
            type="button"
            className="uf-cta !bg-[#C22B2B] !text-white"
            onClick={() => {
              if (!toDelete) return;
              const { id, email } = toDelete;
              setToDelete(null);
              void run(async () => {
                await adminApi.deleteUser(id);
                await load();
                return `${email} est supprimé.`;
              }, "La suppression a échoué.");
            }}
          >
            Supprimer
          </button>
          <button type="button" className="uf-cta-quiet" onClick={() => setToDelete(null)}>
            Annuler
          </button>
        </div>
      </Sheet>
    </AppShell>
  );
}

type Run = (action: () => Promise<string>, fallback: string) => Promise<void>;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pb-8">
      <h2 className="font-bold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

function Totals({ stats }: { stats: DashboardStats }) {
  const { totals, activity, breakdown } = stats;
  const co2 = totals.co2SavedKg;
  const figures: [string, string, string?][] = [
    ["Utilisateurs", String(totals.users), `+${activity.newUsersLast7Days} en 7 jours`],
    ["Trajets", String(totals.trips), `+${activity.tripsLast7Days} en 7 jours`],
    [
      "CO₂ évité",
      co2 >= 1000
        ? `${(co2 / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} t`
        : `${Math.round(co2)} kg`,
    ],
    ["Notifications", String(totals.notifications)],
  ];
  const details = [
    ...Object.entries(breakdown.usersByRole).map(([k, n]) => [`Rôle ${k}`, n] as const),
    ...Object.entries(breakdown.tripsByMode).map(([k, n]) => [k, n] as const),
  ];
  return (
    <section className="pb-8">
      <h2 className="sr-only">Activité</h2>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
        {figures.map(([label, value, detail]) => (
          <div key={label}>
            <dt className={secondary}>{label}</dt>
            <dd className="text-[32px] font-bold tabular-nums leading-tight tracking-tight">{value}</dd>
            {detail && <dd className={secondary}>{detail}</dd>}
          </div>
        ))}
      </dl>
      {details.length > 0 && (
        <details className="pt-4">
          <summary className="cursor-pointer py-2 text-sm font-semibold text-[var(--color-primary)]">
            Répartition par rôle et par mode
          </summary>
          {details.map(([label, count]) => (
            <div key={label} className="uf-row !min-h-[46px] !py-2">
              <span className="min-w-0 flex-1 truncate">{label}</span>
              <span className="font-semibold tabular-nums">{count}</span>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

function Broadcast({ run }: { run: Run }) {
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setSending(true);
    await run(async () => {
      const { count } = await adminApi.broadcastNotification({ title, message, type: "info" });
      setTitle("");
      setMessage("");
      return `Envoyé à ${count} utilisateur${count > 1 ? "s" : ""}.`;
    }, "L'envoi a échoué.");
    setSending(false);
  };

  return (
    <Section title="Écrire à tous">
      <form onSubmit={(e) => void send(e)} className="pt-3">
        <Field label="Titre" value={title} onChange={setTitle} maxLength={120} required />
        <label className="block pb-4">
          <span className="block pb-1.5 text-sm text-[var(--color-text-secondary)]">Message</span>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={3}
            required
            className="w-full resize-none rounded-[14px] bg-[var(--color-surface)] px-4 py-3"
          />
        </label>
        <button type="submit" className="uf-cta" disabled={sending || !title.trim() || !message.trim()}>
          {sending ? "Envoi en cours" : "Envoyer à tous les utilisateurs"}
        </button>
      </form>
    </Section>
  );
}

function BadgeTest({ users, run }: { users: User[]; run: Run }) {
  const [userId, setUserId] = useState(users[0]?.id ?? "");
  const [badgeKey, setBadgeKey] = useState(BADGES[0][0]);
  const [replay, setReplay] = useState(false);
  const [busy, setBusy] = useState(false);

  const unlock = async () => {
    setBusy(true);
    await run(async () => {
      const { unlocked, badge } = await adminApi.forceBadgeUnlock({ userId, badgeKey, replay });
      return unlocked
        ? `« ${badge?.label} » débloqué, notification envoyée.`
        : `« ${badge?.label} » est déjà obtenu. Cochez « Rejouer » pour notifier à nouveau.`;
    }, "Le déblocage a échoué.");
    setBusy(false);
  };

  return (
    <Section title="Tester un succès">
      <p className={`pb-3 pt-1 ${secondary}`}>
        Envoie la notification et l&apos;annonce du profil sans attendre le vrai palier.
      </p>
      <div className="space-y-2.5">
        <select value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Utilisateur" className={control}>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.displayName || u.email}
            </option>
          ))}
        </select>
        <select value={badgeKey} onChange={(e) => setBadgeKey(e.target.value)} aria-label="Succès" className={control}>
          {BADGES.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            checked={replay}
            onChange={(e) => setReplay(e.target.checked)}
            className="size-5 !min-h-0 accent-[var(--color-primary)]"
          />
          Rejouer même s&apos;il est déjà obtenu
        </label>
        <button type="button" className="uf-cta-quiet" disabled={busy || !userId} onClick={() => void unlock()}>
          {busy ? "Déblocage en cours" : "Débloquer"}
        </button>
      </div>
    </Section>
  );
}
