"use client";

import { useState, useRef, useEffect, useId, useCallback, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Building2, Landmark, MapPin } from "lucide-react";
import LineBadge from "./journey/LineBadge";
import SearchBar from "./SearchBar";
import { lineShape } from "@/lib/journeyLine";
import { distinctAddresses, distinctStops } from "@/lib/suggestions";
import type { PrimStop, GeocodeResult } from "@/services/api";

type SuggestionItem =
  | { type: "stop"; data: PrimStop }
  | { type: "address"; data: GeocodeResult };

interface SearchAutocompleteProps {
  placeholder?: string;
  value?: string;
  onChange?: (value: string) => void;
  onSelect?: (item: SuggestionItem) => void;
  onSubmit?: () => void;
  onFocus?: () => void;
  /** Arrêts à afficher. */
  stopSuggestions?: PrimStop[];
  /** Adresses à afficher. */
  addressSuggestions?: GeocodeResult[];
  isLoading?: boolean;
  /** Élément à droite de l'input (ex: bouton géolocalisation) */
  rightElement?: ReactNode;
  disabled?: boolean;
  /** Champ sans bordure, pour l'insérer dans un bloc commun. */
  plain?: boolean;
  /** Zone de la page où afficher les suggestions, plutôt qu'en surimpression. */
  listContainer?: HTMLElement | null;
}

const MAX_BADGES = 6;

/** Lignes d'un arrêt, sans doublon, prêtes à dessiner. */
function stopLines(stop: PrimStop) {
  const seen = new Set<string>();
  return (stop.arrlines ?? [])
    .map((line) => ({ name: line.name, shape: lineShape(line.mode, line.name) }))
    .filter(({ name, shape }) => {
      const key = `${shape}-${name}`;
      if (!name || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Un lieu nommé (musée, hôpital, stade…), et non une adresse postale. */
function isPlace(address: GeocodeResult): boolean {
  return address.type === "place";
}

function SuggestionContent({ item }: { item: SuggestionItem }) {
  if (item.type === "stop") {
    const stop = item.data;
    const lines = stopLines(stop);
    return (
      <>
        <MapPin size={21} strokeWidth={1.9} aria-hidden="true" className="shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{stop.arrname}</span>
          {lines.length > 0 ? (
            <span className="flex flex-wrap items-center gap-1.5 pt-1.5">
              {stop.arrtown && (
                <span className="mr-1 text-[13px] text-[var(--color-text-secondary)]">{stop.arrtown}</span>
              )}
              {lines.slice(0, MAX_BADGES).map((line) => (
                <LineBadge
                  key={`${line.shape}-${line.name}`}
                  shape={line.shape}
                  name={line.name}
                  size={22}
                />
              ))}
              {lines.length > MAX_BADGES && (
                <span className="text-[13px] text-[var(--color-text-secondary)]">
                  +{lines.length - MAX_BADGES}
                </span>
              )}
            </span>
          ) : (
            <span className="block truncate text-[13px] text-[var(--color-text-secondary)]">
              {[stop.arrmodes?.join(", ") || "Arrêt", stop.arrtown].filter(Boolean).join(", ")}
            </span>
          )}
        </span>
      </>
    );
  }

  const address = item.data;
  const Icon = isPlace(address) ? Landmark : Building2;
  return (
    <>
      <Icon size={21} strokeWidth={1.9} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{address.label}</span>
        <span className="block truncate text-[13px] text-[var(--color-text-secondary)]">
          {address.postcode} {address.city}
        </span>
      </span>
    </>
  );
}

export default function SearchAutocomplete({
  placeholder = "Rechercher…",
  value = "",
  onChange,
  onSelect,
  onSubmit,
  onFocus,
  stopSuggestions = [],
  addressSuggestions = [],
  isLoading = false,
  rightElement,
  disabled = false,
  plain = false,
  listContainer,
}: SearchAutocompleteProps) {
  const inputId = useId();
  const listboxId = `${inputId}-listbox`;
  const inputRef = useRef<HTMLInputElement>(null);

  const suggestions: SuggestionItem[] = [
    ...distinctStops(stopSuggestions)
      .slice(0, 3)
      .map((s) => ({ type: "stop" as const, data: s })),
    ...distinctAddresses(addressSuggestions, stopSuggestions)
      .slice(0, 3)
      .map((a) => ({ type: "address" as const, data: a })),
  ];

  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [isOpen, setIsOpen] = useState(false);

  const resetHighlight = useCallback(() => setHighlightedIndex(-1), []);

  const hasOptions = suggestions.length > 0 && value.length > 0;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!hasOptions) return;

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setIsOpen(true);
        setHighlightedIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0));
        break;
      case "ArrowUp":
        e.preventDefault();
        setIsOpen(true);
        setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1));
        break;
      case "Enter":
        e.preventDefault();
        if (highlightedIndex >= 0 && highlightedIndex < suggestions.length) {
          handleSelect(suggestions[highlightedIndex]);
        } else {
          onSubmit?.();
        }
        break;
      case "Escape":
        e.preventDefault();
        setIsOpen(false);
        resetHighlight();
        inputRef.current?.focus();
        break;
      case "Tab":
        setIsOpen(false);
        resetHighlight();
        break;
    }
  };

  const handleSelect = (item: SuggestionItem) => {
    onSelect?.(item);
    setIsOpen(false);
    resetHighlight();
  };

  const activeDescendantId =
    highlightedIndex >= 0 ? `${listboxId}-option-${highlightedIndex}` : undefined;

  // Scroll l'option surlignée dans la vue
  useEffect(() => {
    if (highlightedIndex >= 0) {
      const el = document.getElementById(`${listboxId}-option-${highlightedIndex}`);
      el?.scrollIntoView({ block: "nearest" });
    }
  }, [highlightedIndex, listboxId]);

  const floating = listContainer
    ? ""
    : "absolute z-10 left-0 right-0 top-full mt-1 max-h-72 overflow-y-auto rounded-2xl border border-[var(--color-border)] bg-background px-4 shadow-lg";

  let list: ReactNode = null;
  if (hasOptions && isOpen) {
    list = (
      <div id={listboxId} role="listbox" aria-label={`Suggestions : ${placeholder}`} className={floating}>
        {suggestions.map((item, index) => (
          <div
            key={`${item.type}-${item.type === "stop" ? item.data.arrid : item.data.label}-${index}`}
            id={`${listboxId}-option-${index}`}
            role="option"
            aria-selected={index === highlightedIndex}
            tabIndex={-1}
            onClick={() => handleSelect(item)}
            className={`uf-row cursor-pointer ${index === highlightedIndex ? "bg-[var(--color-surface)]" : ""}`}
          >
            <SuggestionContent item={item} />
          </div>
        ))}
      </div>
    );
  } else if (value.length >= 3 && suggestions.length === 0 && !isLoading && isOpen) {
    list = (
      <p className={`py-4 text-sm text-[var(--color-text-secondary)] ${floating}`}>
        Aucun lieu trouvé en Île-de-France. Vérifiez l&apos;orthographe ou ajoutez la ville.
      </p>
    );
  }

  return (
    <div className="relative">
      <SearchBar
        ref={inputRef}
        inputId={inputId}
        placeholder={placeholder}
        value={value}
        onChange={(v) => {
          onChange?.(v);
          setIsOpen(v.length > 0);
          resetHighlight();
        }}
        onSubmit={onSubmit}
        onFocus={(e) => {
          e.target.select();
          onFocus?.();
        }}
        isLoading={isLoading}
        ariaControls={listboxId}
        ariaExpanded={hasOptions && isOpen}
        ariaActiveDescendant={activeDescendantId}
        rightElement={rightElement}
        disabled={disabled}
        plain={plain}
        onKeyDown={handleKeyDown}
      />
      {listContainer ? createPortal(list, listContainer) : list}
    </div>
  );
}

export type { SuggestionItem };
