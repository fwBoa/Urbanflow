"use client";

import { useEffect } from "react";
import DeadEnd from "@/components/DeadEnd";

/** Une page a échoué : le reste de l'app fonctionne, on propose de repartir. */
export default function PageError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[App] Erreur de rendu:", error);
  }, [error]);

  return (
    <main id="main-content" className="safe-area-top mx-auto min-h-dvh max-w-lg bg-background px-4 pb-12">
      <DeadEnd
        role="alert"
        heading="h1"
        title="Cette page s'est interrompue"
        text="Le problème vient de l'application, pas de vous. Réessayer suffit souvent."
      >
        <button type="button" className="uf-cta" onClick={reset}>
          Réessayer
        </button>
        {/* Rechargement complet : l'état de la page fautive ne doit pas survivre. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="uf-cta-quiet">
          Revenir à l&apos;accueil
        </a>
      </DeadEnd>
    </main>
  );
}
