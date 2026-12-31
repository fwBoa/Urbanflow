"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";

interface HeaderProps {
  title: string;
  subtitle?: string;
  showBack?: boolean;
  rightAction?: ReactNode;
}

export default function Header({ title, subtitle, showBack = false, rightAction }: HeaderProps) {
  const router = useRouter();

  // Page ouverte depuis un lien partagé : sans historique, « Retour » ne
  // mènerait nulle part. On renvoie alors vers l'accueil.
  const goBack = () => {
    if (window.history.length > 1) router.back();
    else router.push("/");
  };

  return (
    <header className="safe-area-top sticky top-0 z-[1100] bg-background text-[var(--color-text-primary)]">
      <div className="mx-auto flex h-[var(--header-height)] max-w-lg items-center gap-3 px-4">
        {showBack && (
          <button type="button" onClick={goBack} aria-label="Retour" className="uf-round shrink-0">
            <ArrowLeft size={21} aria-hidden="true" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold leading-tight tracking-tight">{title}</h1>
          {subtitle && (
            <p className="truncate text-[13px] text-[var(--color-text-secondary)]">{subtitle}</p>
          )}
        </div>
        {rightAction}
      </div>
    </header>
  );
}
