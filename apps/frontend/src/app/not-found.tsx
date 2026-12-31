import Link from "next/link";
import DeadEnd from "@/components/DeadEnd";

export default function NotFound() {
  return (
    <main id="main-content" className="safe-area-top mx-auto min-h-dvh max-w-lg bg-background px-4 pb-12">
      <DeadEnd
        heading="h1"
        title="Cette page n'existe pas"
        text="L'adresse a changé, ou le trajet que vous cherchez a expiré."
      >
        <Link href="/search" className="uf-cta">
          Chercher un trajet
        </Link>
        <Link href="/" className="uf-cta-quiet">
          Revenir à l&apos;accueil
        </Link>
      </DeadEnd>
    </main>
  );
}
