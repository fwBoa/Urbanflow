"use client";

import { ReactNode } from "react";
import Header from "./Header";
import OfflineBanner from "./OfflineBanner";

interface AppShellProps {
  children: ReactNode;
  title: string;
  subtitle?: string;
  showBack?: boolean;
  rightAction?: React.ReactNode;
  /** Supprime le container centré pour permettre un contenu plein écran. */
  fullBleed?: boolean;
}

export default function AppShell({ children, title, subtitle, showBack, rightAction, fullBleed }: AppShellProps) {
  return (
    <div className="min-h-dvh flex flex-col">
      {/* WCAG 2.4.1: Skip navigation link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-0 focus:left-0 focus:z-[1300] focus:bg-background focus:p-4"
      >
        Aller au contenu principal
      </a>
      <Header title={title} subtitle={subtitle} showBack={showBack} rightAction={rightAction} />
      <OfflineBanner />
      <main
        id="main-content"
        className={`flex-1 w-full ${
          fullBleed ? "relative p-0 pb-0" : "px-4 py-4 pb-[96px] max-w-lg mx-auto"
        }`}
      >
        {children}
      </main>
    </div>
  );
}