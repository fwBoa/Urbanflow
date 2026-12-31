"use client";

import { useState } from "react";
import SearchAutocomplete, { type SuggestionItem } from "@/components/SearchAutocomplete";
import { useGeocode, useStopSearch } from "@/hooks/useTransport";
import type { SavedPlace } from "@/lib/shortcuts";

/** Choix d'une adresse, d'un arrêt ou d'un lieu, à placer dans un tiroir. */
export default function PlacePicker({ onPick }: { onPick: (place: SavedPlace) => void }) {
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
    const [best] = stops;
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
