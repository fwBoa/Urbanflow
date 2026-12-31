import type { TripPoint } from "@/lib/openTrip";

export type ShortcutKey = "home" | "work";
export type SavedPlace = TripPoint & { label: string };
export type Shortcuts = Partial<Record<ShortcutKey, SavedPlace>>;

const KEY = "urbanflow_shortcuts";
const listeners = new Set<() => void>();
const EMPTY: Shortcuts = {};
let cache: { raw: string | null; value: Shortcuts } = { raw: null, value: EMPTY };

/** Maison et travail, gardés sur l'appareil : utilisables sans compte. */
export function readShortcuts(): Shortcuts {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return EMPTY;
  }
  if (raw !== cache.raw) {
    let value: Shortcuts = EMPTY;
    try {
      value = raw ? (JSON.parse(raw) as Shortcuts) : EMPTY;
    } catch {
      value = EMPTY;
    }
    cache = { raw, value };
  }
  return cache.value;
}

export const readNoShortcuts = (): Shortcuts => EMPTY;

export function saveShortcut(key: ShortcutKey, place: SavedPlace | null): void {
  const next = { ...readShortcuts() };
  if (place) next[key] = place;
  else delete next[key];
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Stockage indisponible : rien à garder.
  }
  listeners.forEach((notify) => notify());
}

export function subscribeShortcuts(notify: () => void): () => void {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function forgetShortcuts(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Rien à effacer.
  }
  listeners.forEach((notify) => notify());
}
