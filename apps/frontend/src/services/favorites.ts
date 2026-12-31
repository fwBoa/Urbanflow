import { apiService } from "./api";

// ─── Types ──────────────────────────────────────────────────────────

export interface FavoriteJourney {
  id: string;
  type?: "journey" | "line";
  lineId?: string;
  from: string;
  to: string;
  mode: string;
  modeColor: string;
  duration: string;
  co2: number;
  origin?: { lat: number; lon: number };
  destination?: { lat: number; lon: number };
  createdAt: string;
}

export interface HistoryJourney {
  id: string;
  from: string;
  to: string;
  mode: string;
  modeColor: string;
  duration: string;
  co2: number;
  date: string;
  origin?: { lat: number; lon: number };
  destination?: { lat: number; lon: number };
}

export interface UserStats {
  totalTrips: number;
  co2Saved: number;
  favoriteCount: number;
}

export interface UserPreferences {
  defaultMode: "fast" | "eco";
  notifications: boolean;
  /** Contraste renforcé et animations réduites. */
  accessibility: boolean;
  /** Trajets sans escaliers, pour qui n'a pas de compte. */
  stepFree?: boolean;
  /** Absent tant que rien n'est choisi : on suit alors le téléphone. */
  darkMode?: boolean;
}

export interface Badge {
  key: string;
  label: string;
  emoji: string;
  description: string;
  unlocked: boolean;
  /** Badge débloqué jamais vu — à célébrer (GET ?celebrate=true). */
  newlyUnlocked?: boolean;
}

// ─── Storage keys ─────────────────────────────────────────────────

// Anonymous users have NO persistence (favorites/history/profile)
// Only preferences (UI settings) are stored in localStorage
const PREFS_KEY = "urbanflow_prefs";

const API = () => apiService.getBaseUrl();

// ─── Favorites ────────────────────────────────────────────────────

/** Échoue si le serveur ne répond pas : « aucun favori » serait faux. */
export async function fetchFavorites(): Promise<FavoriteJourney[]> {
  const res = await fetch(`${API()}/api/favorites`, { credentials: "include" });
  if (res.status === 401) return [];
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return data.map((f: Record<string, unknown>) => ({
    id: f.id as string,
    type: (f.type as "journey" | "line" | undefined) || "journey",
    lineId: (f.lineId as string | undefined) || undefined,
    from: (f.from as string) || "",
    to: (f.to as string) || "",
    mode: f.mode as string,
    modeColor: f.modeColor as string,
    duration: f.duration as string,
    co2: Number(f.co2),
    origin:
      f.originLat != null
        ? { lat: Number(f.originLat), lon: Number(f.originLon) }
        : undefined,
    destination:
      f.destLat != null
        ? { lat: Number(f.destLat), lon: Number(f.destLon) }
        : undefined,
    createdAt: f.createdAt as string,
  }));
}

/** Favoris en complément d'un écran : absents plutôt qu'en erreur. */
export async function getFavorites(): Promise<FavoriteJourney[]> {
  return fetchFavorites().catch(() => []);
}

export async function addFavorite(journey: {
  type?: "journey" | "line";
  lineId?: string;
  from: string;
  to: string;
  mode: string;
  modeColor: string;
  duration: string;
  co2: number;
  departureTime?: string;
  origin?: { lat: number; lon: number };
  destination?: { lat: number; lon: number };
}): Promise<FavoriteJourney> {
  try {
    const res = await fetch(`${API()}/api/favorites`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: journey.type || "journey",
        lineId: journey.lineId,
        from: journey.from,
        to: journey.to,
        mode: journey.mode,
        modeColor: journey.modeColor,
        duration: journey.duration,
        departureTime: journey.departureTime,
        co2: journey.co2,
        originLat: journey.origin?.lat,
        originLon: journey.origin?.lon,
        destLat: journey.destination?.lat,
        destLon: journey.destination?.lon,
      }),
    });
    if (res.status === 401) throw new Error("Authentication required");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const f = await res.json();
    return {
      id: f.id,
      // lineId : indispensable à la mise à jour optimiste du cœur dans
      // /lines — sans lui, le favori fraîchement ajouté ne matchait pas
      // favLineIds et le cœur restait gris jusqu'au rechargement.
      lineId: (f.lineId as string | undefined) || undefined,
      type: (f.type as "journey" | "line" | undefined) || "journey",
      from: f.from,
      to: f.to,
      mode: f.mode,
      modeColor: f.modeColor,
      duration: f.duration,
      co2: Number(f.co2),
      origin:
        f.originLat != null
          ? { lat: Number(f.originLat), lon: Number(f.originLon) }
          : undefined,
      destination:
        f.destLat != null
          ? { lat: Number(f.destLat), lon: Number(f.destLon) }
          : undefined,
      createdAt: f.createdAt,
    };
  } catch (error) {
    console.error("Failed to add favorite:", error);
    throw error;
  }
}

export async function removeFavorite(id: string): Promise<FavoriteJourney[]> {
  try {
    const res = await fetch(`${API()}/api/favorites/${id}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (res.status === 401) throw new Error("Authentication required");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return getFavorites();
  } catch (error) {
    console.error("Failed to remove favorite:", error);
    throw error;
  }
}

export async function addFavoriteLine(line: {
  lineId: string;
  lineName: string;
  mode: string;
  modeColor: string;
}): Promise<FavoriteJourney> {
  return addFavorite({
    type: "line",
    lineId: line.lineId,
    from: "",
    to: "",
    mode: line.lineName,
    modeColor: line.modeColor,
    duration: "0",
    co2: 0,
  });
}

export async function removeFavoriteLine(lineId: string): Promise<void> {
  const favorites = await getFavorites();
  // Matching par identité : tolère les deux référentiels d'ID (« A » vs
  // « C01742 », préfixe « line:IDFM: ») pour retrouver le favori à retirer.
  const bare = (id?: string | null) =>
    (id ?? "").replace(/^line:IDFM:/i, "").toUpperCase();
  const target = bare(lineId);
  const fav = favorites.find(
    (f) => f.type === "line" && f.lineId && bare(f.lineId) === target,
  );
  if (fav) {
    await removeFavorite(fav.id);
  }
}

// ─── History ──────────────────────────────────────────────────────

export async function fetchHistory(): Promise<HistoryJourney[]> {
  const res = await fetch(`${API()}/api/favorites/history`, { credentials: "include" });
  if (res.status === 401) return [];
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return data.map((h: Record<string, unknown>) => ({
    id: h.id as string,
    from: h.from as string,
    to: h.to as string,
    mode: h.mode as string,
    modeColor: h.modeColor as string,
    duration: h.duration as string,
    co2: Number(h.co2),
    date: h.tripDate as string,
    origin:
      h.originLat != null
        ? { lat: Number(h.originLat), lon: Number(h.originLon) }
        : undefined,
    destination:
      h.destLat != null
        ? { lat: Number(h.destLat), lon: Number(h.destLon) }
        : undefined,
  }));
}

export async function addToHistory(journey: {
  from: string;
  to: string;
  mode: string;
  modeColor: string;
  duration: string;
  co2: number;
  origin?: { lat: number; lon: number };
  destination?: { lat: number; lon: number };
}): Promise<void> {
  try {
    await fetch(`${API()}/api/favorites/history`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        from: journey.from,
        to: journey.to,
        mode: journey.mode,
        modeColor: journey.modeColor,
        duration: journey.duration,
        co2: journey.co2,
        originLat: journey.origin?.lat,
        originLon: journey.origin?.lon,
        destLat: journey.destination?.lat,
        destLon: journey.destination?.lon,
      }),
    });
  } catch (error) {
    console.error("Failed to add to history:", error);
  }
}

/** Échoue si rien n'a été effacé : ne jamais annoncer l'inverse. */
export async function clearHistory(): Promise<void> {
  const res = await fetch(`${API()}/api/favorites/history`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

// ─── Stats ────────────────────────────────────────────────────────

export async function fetchStats(): Promise<UserStats> {
  const res = await fetch(`${API()}/api/favorites/stats`, { credentials: "include" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ─── Preferences (still localStorage — user preference, not GDPR data) ───

const DEFAULT_PREFERENCES: UserPreferences = {
  defaultMode: "fast",
  notifications: true,
  accessibility: false,
};

export function getPreferences(): UserPreferences {
  if (typeof window === "undefined") return DEFAULT_PREFERENCES;
  try {
    return { ...DEFAULT_PREFERENCES, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(
  prefs: Partial<UserPreferences>,
): UserPreferences {
  const current = getPreferences();
  const updated = { ...current, ...prefs };
  localStorage.setItem(PREFS_KEY, JSON.stringify(updated));
  return updated;
}

// ─── Badges ──────────────────────────────────────────────────────────

/**
 * Récupère les badges. `celebrate=true` : le backend marque les badges
 * débloqués non vus et les retourne avec newlyUnlocked: true — source de
 * vérité serveur pour la célébration animée (remplace l'ancien marqueur
 * localStorage, fragile : un rechargement consommait la détection).
 */
export async function getBadges(celebrate = false): Promise<Badge[]> {
  const res = await fetch(`${API()}/api/badges${celebrate ? "?celebrate=true" : ""}`, {
    credentials: "include",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
