import {
  Bus,
  Footprints,
  Bike,
  Train,
  TrainFront,
  TramFront,
  type LucideIcon,
} from "lucide-react";

// ─── Couleurs IDFM officielles pour les lignes et modes ───────────────
// Sources : palette institutionnelle IDFM + couleurs de ligne connues.
// Quand une ligne fournit sa propre lineColor, on l'utilise. Sinon on
// replie sur ces couleurs par mode.
export const MODE_COLORS: Record<string, string> = {
  metro: "#FFBE00",
  rer: "#FF1400",
  transilien: "#6E6E00",
  train: "#6E6E00",
  tram: "#6E1B78",
  bus: "#FFBE00",
  velib: "#009AA6",
  velo: "#009AA6",
  walking: "#2E7D9B",
  marche: "#2E7D9B",
};

/** Couleurs des lignes ferrées, relevées dans les horaires d'Île-de-France Mobilités. */
export const LINE_COLORS: Record<string, string> = {
  "metro-1": "#FFBE00",
  "metro-2": "#0055C8",
  "metro-3": "#6E6E00",
  "metro-3b": "#82C8E6",
  "metro-3bis": "#82C8E6",
  "metro-4": "#A0006E",
  "metro-5": "#FF5A00",
  "metro-6": "#82DC73",
  "metro-7": "#FF82B4",
  "metro-7b": "#82DC73",
  "metro-7bis": "#82DC73",
  "metro-8": "#D282BE",
  "metro-9": "#D2D200",
  "metro-10": "#DC9600",
  "metro-11": "#6E491E",
  "metro-12": "#00643C",
  "metro-13": "#82C8E6",
  "metro-14": "#640082",
  "rer-a": "#FF1400",
  "rer-b": "#3C91DC",
  "rer-c": "#FFBE00",
  "rer-d": "#00643C",
  "rer-e": "#A0006E",
  "train-h": "#6E491E",
  "train-j": "#D2D200",
  "train-k": "#6E6E00",
  "train-l": "#D282BE",
  "train-n": "#00A092",
  "train-p": "#FF5A00",
  "train-r": "#FF82B4",
  "train-u": "#A50034",
  "train-v": "#6E6E00",
  "tram-1": "#0055C8",
  "tram-2": "#A0006E",
  "tram-3a": "#FF5A00",
  "tram-3b": "#00643C",
  "tram-4": "#DC9600",
  "tram-5": "#640082",
  "tram-6": "#FF1400",
  "tram-7": "#6E491E",
  "tram-8": "#6E6E00",
  "tram-9": "#3C91DC",
  "tram-10": "#6E6E00",
  "tram-11": "#FF5A00",
  "tram-12": "#A50034",
  "tram-13": "#6E491E",
  "tram-14": "#00A092",
};

// ─── Icônes Lucide par mode de transport ─────────────────────────────
export const MODE_ICONS: Record<string, LucideIcon> = {
  metro: TrainFront,
  rer: Train,
  transilien: Train,
  train: Train,
  tram: TramFront,
  bus: Bus,
  velib: Bike,
  velo: Bike,
  walking: Footprints,
  marche: Footprints,
};

/** Normalise un identifiant de mode (insensible à la casse et aux accents). */
function normalizeMode(mode?: string): string {
  if (!mode) return "walking";
  const m = mode.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (m.includes("velib") || m.includes("velo")) return "velib";
  if (m.includes("tram")) return "tram";
  if (m.includes("metro")) return "metro";
  if (m.includes("rer")) return "rer";
  if (m.includes("transilien")) return "transilien";
  if (m.includes("train")) return "train";
  if (m.includes("bus")) return "bus";
  if (m.includes("marche") || m.includes("walking") || m.includes("foot")) return "walking";
  return m;
}

/** Retourne l'icône Lucide associée à un mode. */
export function getModeIcon(mode?: string): LucideIcon {
  return MODE_ICONS[normalizeMode(mode)] || Bus;
}

/** Retourne la couleur de fond pour un mode/ligne. */
export function getModeColor(mode?: string, lineName?: string): string {
  const normalized = normalizeMode(mode).replace("transilien", "train");
  const name = (lineName || "").toLowerCase().replace(/\s+/g, "");
  const key = `${normalized}-${normalized === "tram" ? name.replace(/^t/, "") : name}`;
  return LINE_COLORS[key] || MODE_COLORS[normalized] || "#2E7D9B";
}

/** Calcule la luminance relative d'une couleur hex. */
function luminance(hex: string): number {
  const rgb = hex
    .replace("#", "")
    .match(/\w\w/g)
    ?.map((x) => parseInt(x, 16) / 255) || [0, 0, 0];
  const [r, g, b] = rgb.map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Retourne la couleur de texte (blanc ou noir) selon la luminance du fond. */
export function getTextColorForBackground(hex: string): "#FFFFFF" | "#1F2937" {
  return luminance(hex) > 0.5 ? "#1F2937" : "#FFFFFF";
}

/** Label français lisible pour un mode. */
export function getModeLabel(mode?: string, lineName?: string): string {
  const normalized = normalizeMode(mode);
  const labels: Record<string, string> = {
    metro: "Métro",
    rer: "RER",
    transilien: "Transilien",
    train: "Train",
    tram: "Tram",
    bus: "Bus",
    velib: "Vélib'",
    velo: "Vélo",
    walking: "Marche",
    marche: "Marche",
  };
  const label = labels[normalized] || mode || "Transit";
  if (lineName && ["rer", "metro", "tram"].includes(normalized)) {
    return `${label} ${lineName}`;
  }
  return label;
}

/**
 * Formate une valeur de mode stockée en base (favoris, historique) pour un
 * affichage lisible. Ces champs contiennent des valeurs hétérogènes selon
 * la source : un nom de ligne (« A », « RER A », « Métro 1 » — historique
 * recherche), un mode canonique (« rer », « marche » — trajet guidé), ou un
 * libellé composé (« RER A + Métro 1 » — correspondances). On normalise
 * chaque segment vers un libellé français plutôt que d'afficher la valeur
 * brute (ex. « A » ou « marche »), peu intelligible pour l'utilisateur.
 */
const KNOWN_MODES = new Set([
  "metro",
  "rer",
  "transilien",
  "train",
  "tram",
  "bus",
  "velib",
  "velo",
  "walking",
  "marche",
]);

export function formatModeLabel(mode?: string | null): string {
  if (!mode) return "Trajet";
  // Libellé composé (« RER A + Métro 1 ») : on formate chaque segment.
  if (mode.includes("+")) {
    return mode
      .split("+")
      .map((part) => formatModeLabel(part.trim()))
      .join(" + ");
  }
  const trimmed = mode.trim();
  const normalized = normalizeMode(trimmed);
  // Mode canonique PUR (« rer », « marche », « velib »…) : libellé FR.
  // Attention : normalizeMode matche par inclusion (« RER A » → « rer »),
  // on n'accepte donc que si la valeur est exactement la clé canonique —
  // sinon « RER A » perdrait son code de ligne.
  if (KNOWN_MODES.has(normalized) && trimmed.toLowerCase() === normalized) {
    return getModeLabel(normalized);
  }
  // Nom de ligne (« RER A », « Métro 1 ») : déduire le mode du nom pour
  // reconstituer un libellé complet plutôt que le code seul.
  const detected = detectLineModeFromName(trimmed);
  if (detected) {
    return getModeLabel(detected, extractLineNameCode(trimmed));
  }
  // Valeur non reconnue (ex. « A ») : afficher telle quelle.
  return mode;
}

/** Détecte le mode depuis un nom de ligne (« RER A » → rer). */
function detectLineModeFromName(name: string): string | undefined {
  const m = name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (m.includes("métro") || m.includes("metro")) return "metro";
  if (m.includes("rer")) return "rer";
  if (m.includes("tram")) return "tram";
  if (m.includes("transilien") || m.includes("train")) return "transilien";
  if (m.includes("bus")) return "bus";
  if (m.includes("velib") || m.includes("velo")) return "velib";
  if (m.includes("marche") || m.includes("walking")) return "walking";
  return undefined;
}

/** Extrait le code de ligne d'un nom (« RER A » → « A », « Métro 1 » → « 1 »). */
function extractLineNameCode(name: string): string {
  const tokens = name.trim().split(/\s+/).filter(Boolean);
  return tokens[tokens.length - 1] ?? "";
}
