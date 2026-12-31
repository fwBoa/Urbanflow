const KEY = "urbanflow_consent";
const VERSION = "1.0";

interface StoredConsent {
  geoloc: boolean;
  date: string;
  version: string;
}

function read(): StoredConsent | null {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "null") as StoredConsent | null;
    // Une nouvelle version de la politique redemande l'accord.
    return stored?.date && stored.version === VERSION ? stored : null;
  } catch {
    return null;
  }
}

export function hasGeolocConsent(): boolean {
  return read()?.geoloc === true;
}

export function hasConsentBeenAsked(): boolean {
  return read() !== null;
}

/** Enregistre le choix sur l'appareil et, avec un compte, sur le serveur. */
export function saveGeolocConsent(geoloc: boolean, hasAccount: boolean): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ geoloc, date: new Date().toISOString(), version: VERSION }));
  } catch {
    // Stockage indisponible : le choix vaut pour cette visite.
  }
  listeners.forEach((notify) => notify());
  if (!hasAccount) return;
  void fetch(`${process.env.NEXT_PUBLIC_API_URL || ""}/api/auth/consent`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      consentGeoloc: geoloc,
      // Ni cookie publicitaire ni mesure d'audience : rien d'autre à accepter.
      consentCookies: false,
      consentHistory: false,
      consentVersion: VERSION,
    }),
  }).catch(() => {});
}

// ─── Demande au moment utile ───

const listeners = new Set<() => void>();

export function subscribeToConsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

type Ask = () => Promise<boolean>;
let ask: Ask | null = null;

/** Le tiroir de consentement, monté une seule fois, se déclare ici. */
export function registerConsentPrompt(prompt: Ask | null): void {
  ask = prompt;
}

/** Agit aussitôt si l'accord est donné ; sinon pose la question d'abord. */
export function withGeolocConsent(run: () => void, refused: () => void): void {
  if (hasGeolocConsent()) {
    run();
    return;
  }
  void (ask?.() ?? Promise.resolve(false)).then((granted) => (granted ? run() : refused()));
}
