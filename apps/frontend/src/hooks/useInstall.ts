"use client";

import { useSyncExternalStore } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/**
 * `prompt` : le navigateur installe lui-même. `ios` et `mac` : Safari n'a pas
 * d'installation déclenchable, on explique le geste. `null` : rien à proposer.
 */
export type InstallKind = "prompt" | "ios" | "mac" | null;

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

// L'événement passe une seule fois, souvent avant l'affichage : on le garde.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isStandalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function readKind(): InstallKind {
  if (isStandalone()) return null;
  if (deferred) return "prompt";
  const ua = navigator.userAgent;
  // Un iPad récent se présente comme un Mac, mais il a un écran tactile.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    return "ios";
  }
  if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR/.test(ua)) return "mac";
  return null;
}

export const INSTALL_STEPS: Record<"ios" | "mac", string> = {
  ios: "Touchez Partager dans Safari, puis « Sur l'écran d'accueil ».",
  mac: "Dans Safari, ouvrez le menu Fichier, puis « Ajouter au Dock ».",
};

export function useInstall(): { kind: InstallKind; install: () => Promise<boolean> } {
  const kind = useSyncExternalStore(subscribe, readKind, () => null);
  const install = async () => {
    if (!deferred) return false;
    const event = deferred;
    await event.prompt();
    const { outcome } = await event.userChoice;
    deferred = null;
    notify();
    return outcome === "accepted";
  };
  return { kind, install };
}
