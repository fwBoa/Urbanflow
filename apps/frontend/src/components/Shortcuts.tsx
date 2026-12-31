"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Briefcase, House, Pencil, Trash2 } from "lucide-react";
import SearchAutocomplete, { type SuggestionItem } from "@/components/SearchAutocomplete";
import Sheet from "@/components/Sheet";
import { useGeocode, useStopSearch } from "@/hooks/useTransport";
import { rankStops } from "@/lib/suggestions";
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
            className="uf-chip !flex-1 justify-center"
            aria-label={`${label}, ${place.label}`}
          >
            {content}
          </Link>
        ) : (
          <button
            key={key}
            type="button"
            className="uf-chip !flex-1 justify-center text-[var(--color-text-secondary)]"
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

function PlacePicker({ onPick }: { onPick: (place: { lat: number; lon: number; label: string }) => void }) {
  const [text, setText] = useState("");
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const { stops } = useStopSearch(text);
  const { results } = useGeocode(text);

  const pick = (item: SuggestionItem) => {
    if (item.type === "stop") {
      const { lat, lon } = item.data.arrgeopoint;
      onPick({ lat, lon, label: item.data.arrname });
    } else {
      const [lon, lat] = item.data.geometry.coordinates;
      onPick({ lat, lon, label: item.data.label });
    }
  };
  const submit = () => {
    const [best] = rankStops(stops, text);
    if (best) pick({ type: "stop", data: best });
    else if (results[0]) pick({ type: "address", data: results[0] });
  };

  return (
    <div className="min-h-[46dvh]">
      <SearchAutocomplete
        placeholder="Adresse, arrêt ou lieu"
        value={text}
        onChange={setText}
        onSelect={pick}
        onSubmit={submit}
        stopSuggestions={stops}
        addressSuggestions={results}
        listContainer={list}
      />
      <div ref={setList} className="pt-2" />
    </div>
  );
}
