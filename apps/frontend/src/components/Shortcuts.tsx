"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Briefcase, House, Pencil, Trash2 } from "lucide-react";
import PlacePicker from "@/components/PlacePicker";
import Sheet from "@/components/Sheet";
import {
  readNoShortcuts,
  readShortcuts,
  saveShortcut,
  subscribeShortcuts,
  type ShortcutKey,
} from "@/lib/shortcuts";

const ITEMS: Array<{ key: ShortcutKey; label: string; icon: typeof House }> = [
  { key: "home", label: "Maison", icon: House },
  { key: "work", label: "Travail", icon: Briefcase },
];

/** Rentrer ou aller travailler en un toucher, depuis sa position. */
export default function Shortcuts() {
  const places = useSyncExternalStore(subscribeShortcuts, readShortcuts, readNoShortcuts);
  const [editing, setEditing] = useState<ShortcutKey | "choose" | null>(null);
  const hasPlaces = Object.keys(places).length > 0;

  return (
    <div className="mt-2.5 flex gap-2">
      {ITEMS.map(({ key, label, icon: Icon }) => {
        const place = places[key];
        const content = (
          <>
            <Icon size={18} aria-hidden="true" className="shrink-0" />
            <span className="truncate">{place ? label : `Ajouter ${label.toLowerCase()}`}</span>
          </>
        );
        return place ? (
          <Link
            key={key}
            href={`/search?${new URLSearchParams({
              destLat: String(place.lat),
              destLon: String(place.lon),
              destLabel: place.label,
              go: "1",
            })}`}
            className="uf-chip min-w-0 !flex-1 justify-center max-[350px]:!px-1.5"
            aria-label={`${label}, ${place.label}`}
          >
            {content}
          </Link>
        ) : (
          <button
            key={key}
            type="button"
            className="uf-chip min-w-0 !flex-1 justify-center text-[var(--color-text-secondary)] max-[350px]:!px-1.5"
            onClick={() => setEditing(key)}
          >
            {content}
          </button>
        );
      })}
      {hasPlaces && (
        <button
          type="button"
          className="uf-chip !px-3.5"
          aria-label="Modifier maison et travail"
          onClick={() => setEditing("choose")}
        >
          <Pencil size={17} aria-hidden="true" />
        </button>
      )}

      <Sheet
        open={editing !== null}
        title={
          editing === "home" ? "Où habitez-vous ?" : editing === "work" ? "Où travaillez-vous ?" : "Vos lieux"
        }
        subtitle={editing === "choose" ? undefined : "Gardé sur cet appareil uniquement"}
        onClose={() => setEditing(null)}
      >
        {editing === "choose" ? (
          <ul>
            {ITEMS.map(({ key, label, icon: Icon }) => (
              <li key={key} className="uf-row">
                <Icon size={21} aria-hidden="true" className="shrink-0" />
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEditing(key)}>
                  <span className="block font-semibold">{label}</span>
                  <span className="block truncate text-[13px] text-[var(--color-text-secondary)]">
                    {places[key]?.label ?? "Ajouter une adresse"}
                  </span>
                </button>
                {places[key] && (
                  <button
                    type="button"
                    className="uf-round shrink-0"
                    aria-label={`Supprimer ${label.toLowerCase()}`}
                    onClick={() => saveShortcut(key, null)}
                  >
                    <Trash2 size={18} aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          editing && (
            <PlacePicker
              key={editing}
              onPick={(place) => {
                saveShortcut(editing, place);
                setEditing(null);
              }}
            />
          )
        )}
      </Sheet>
    </div>
  );
}
