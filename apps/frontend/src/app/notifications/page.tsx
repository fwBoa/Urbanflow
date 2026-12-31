"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Bell, ChartNoAxesColumn, Clock, Flag, TriangleAlert, X } from "lucide-react";
import AppShell from "@/components/AppShell";
import DeadEnd from "@/components/DeadEnd";
import LineBadge from "@/components/journey/LineBadge";
import { useAuth } from "@/contexts/AuthContext";
import { groupByDay } from "@/lib/days";
import { lineShape } from "@/lib/journeyLine";
import {
  deleteAllNotifications,
  deleteNotification,
  getNotifications,
  markAllAsRead,
  markAsRead,
  type NotificationItem,
} from "@/services/notifications";

export default function NotificationsPage() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    getNotifications().then(
      (all) => {
        setItems(all);
        setFailed(false);
      },
      () => setFailed(true),
    );
  }, []);

  useEffect(() => {
    if (isAuthenticated) load();
  }, [isAuthenticated, load]);

  const unread = items?.some((n) => !n.isRead);
  const readAll = () => {
    setItems((all) => all && all.map((n) => ({ ...n, isRead: true })));
    void markAllAsRead().catch(load);
  };
  const read = (id: string) => {
    setItems((all) => all && all.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    void markAsRead(id).catch(load);
  };
  const remove = (id: string) => {
    setItems((all) => all && all.filter((n) => n.id !== id));
    void deleteNotification(id).then((done) => done || load(), load);
  };
  const removeAll = () => {
    setItems([]);
    void deleteAllNotifications().catch(load);
  };

  return (
    <AppShell
      title="Notifications"
      showBack
      rightAction={
        unread && (
          <button
            type="button"
            onClick={readAll}
            className="shrink-0 text-sm font-semibold text-[var(--color-primary)]"
          >
            Tout marquer lu
          </button>
        )
      }
    >
      {!authLoading && !isAuthenticated ? (
        <DeadEnd
          title="Les alertes de vos lignes"
          text="Connectez-vous et suivez une ligne : vous serez prévenu quand elle est perturbée."
        >
          <Link href="/login?redirect=/notifications" className="uf-cta">
            Se connecter
          </Link>
        </DeadEnd>
      ) : failed ? (
        <DeadEnd role="alert" title="Vos notifications ne répondent pas" text="Vérifiez votre connexion.">
          <button type="button" className="uf-cta" onClick={load}>
            Réessayer
          </button>
        </DeadEnd>
      ) : items === null ? (
        <div role="status" aria-label="Chargement des notifications" className="space-y-7 py-4">
          {[0, 1, 2].map((i) => (
            <span key={i} className="block h-4 w-3/5 rounded-full bg-[var(--color-surface)]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <DeadEnd
          title="Rien à signaler"
          text="Vous serez prévenu ici quand une ligne que vous suivez est perturbée."
        >
          <Link href="/alerts" className="uf-cta-quiet">
            Choisir mes lignes
          </Link>
        </DeadEnd>
      ) : (
        <>
          {groupByDay(items, (n) => n.createdAt).map(({ day, items: ofDay }) => (
            <section key={day} className="pb-5">
              <h2 className="pb-1 font-bold tracking-tight">{day}</h2>
              <ul>
                {ofDay.map((n) => (
                  <Row key={n.id} item={n} onRead={() => read(n.id)} onRemove={() => remove(n.id)} />
                ))}
              </ul>
            </section>
          ))}
          <button
            type="button"
            onClick={removeAll}
            className="text-sm font-semibold text-[var(--color-text-secondary)]"
          >
            Tout effacer
          </button>
        </>
      )}
    </AppShell>
  );
}

function KindIcon({ item: { type, actionUrl } }: { item: NotificationItem }) {
  if (type === "disruption" || type === "delay") return <TriangleAlert size={19} />;
  if (type === "favorite_alert") return <Clock size={19} />;
  if (type === "system") return <Flag size={19} />;
  return actionUrl === "/profile" ? <ChartNoAxesColumn size={19} /> : <Bell size={19} />;
}

/** Les anciens titres commençaient par un emoji ou par le nom de l'app. */
function cleanTitle(title: string): string {
  return title.replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, "").replace(/^UrbanFlow — /, "");
}

function Row({
  item,
  onRead,
  onRemove,
}: {
  item: NotificationItem;
  onRead: () => void;
  onRemove: () => void;
}) {
  const title = cleanTitle(item.title);
  const time = new Date(item.createdAt).toLocaleTimeString("fr-FR", { hour: "numeric", minute: "2-digit" });
  const content = (
    <>
      {item.relatedLine ? (
        <LineBadge shape={lineShape(undefined, item.relatedLine)} name={item.relatedLine} size={36} />
      ) : (
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--color-surface)]"
        >
          <KindIcon item={item} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={`line-clamp-2 leading-snug ${item.isRead ? "" : "font-semibold"}`}>
          {!item.isRead && <span className="sr-only">Non lue. </span>}
          {title}
        </span>
        {item.message !== item.title && (
          <span className="mt-0.5 line-clamp-2 text-[13px] text-[var(--color-text-secondary)]">
            {item.message}
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-[13px] tabular-nums text-[var(--color-text-secondary)]">
        {time}
        {!item.isRead && (
          <span aria-hidden="true" className="size-2 rounded-full bg-[var(--color-primary)]" />
        )}
      </span>
    </>
  );
  const className = "flex min-h-[60px] min-w-0 flex-1 items-center gap-3 py-3 text-left";
  // Une annonce sans destination renvoyait vers cette même page.
  const href = item.actionUrl && item.actionUrl !== "/notifications" ? item.actionUrl : null;

  return (
    <li className="flex items-center border-b border-[var(--color-border)] last:border-b-0">
      {href ? (
        <Link href={href} onClick={item.isRead ? undefined : onRead} className={className}>
          {content}
        </Link>
      ) : (
        <button type="button" onClick={onRead} className={className}>
          {content}
        </button>
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Supprimer : ${title}`}
        className="-mr-2 grid size-11 shrink-0 place-items-center text-[var(--color-text-secondary)]"
      >
        <X size={17} aria-hidden="true" />
      </button>
    </li>
  );
}
