const KEY = "uf:voice";

/** Guidage vocal, actif par défaut. */
export function readVoice(): boolean {
  try {
    return typeof window === "undefined" || localStorage.getItem(KEY) !== "false";
  } catch {
    return true;
  }
}

export function saveVoice(enabled: boolean): void {
  try {
    localStorage.setItem(KEY, String(enabled));
  } catch {
    // Le choix vaut pour cette visite.
  }
}
