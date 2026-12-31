"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/contexts/AuthContext";
import { registerConsentPrompt, saveGeolocConsent } from "@/lib/consent";
import Sheet from "./Sheet";

/** Demande l'accord pour la position, au moment où une fonction en a besoin. */
export default function ConsentBanner() {
  const { isAuthenticated } = useAuth();
  const [requested, setRequested] = useState(false);
  const answerRef = useRef<((granted: boolean) => void) | null>(null);

  useEffect(() => {
    registerConsentPrompt(
      () =>
        new Promise((resolve) => {
          answerRef.current?.(false);
          answerRef.current = resolve;
          setRequested(true);
        }),
    );
    return () => registerConsentPrompt(null);
  }, []);

  const answer = (granted: boolean) => {
    saveGeolocConsent(granted, isAuthenticated);
    setRequested(false);
    answerRef.current?.(granted);
    answerRef.current = null;
  };

  return (
    <Sheet
      open={requested}
      title="Utiliser votre position ?"
      onClose={() => answer(false)}
    >
      <p className="text-[var(--color-text-secondary)]">
        Votre position sert à trouver les arrêts proches et à vous guider. Elle n&apos;est jamais
        enregistrée sur nos serveurs.
      </p>
      <p className="pt-3 text-[var(--color-text-secondary)]">
        Vos réglages et vos recherches restent sur cet appareil. Aucune publicité, aucune mesure
        d&apos;audience.
      </p>
      <div className="space-y-2.5 pt-6">
        <button type="button" className="uf-cta" onClick={() => answer(true)}>
          Autoriser la position
        </button>
        <button type="button" className="uf-cta-quiet" onClick={() => answer(false)}>
          Continuer sans
        </button>
      </div>
      <p className="pt-4 text-center text-[13px] text-[var(--color-text-secondary)]">
        <Link href="/privacy" className="inline-flex items-center underline">
          Politique de confidentialité
        </Link>
      </p>
    </Sheet>
  );
}
