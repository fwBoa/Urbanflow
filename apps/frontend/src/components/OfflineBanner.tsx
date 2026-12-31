"use client";

import { CloudOff } from "lucide-react";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";

/**
 * Perte de réseau. Le dernier trajet reste consultable : la page `/offline` et
 * ses scripts sont gardés par le service worker, le trajet par IndexedDB.
 */
export default function OfflineBanner() {
  const online = useOnlineStatus();
  if (online) return null;

  return (
    <div role="status" className="mx-auto w-full max-w-lg px-4 pb-1 pt-2">
      <div className="flex min-h-12 items-center gap-3 rounded-[14px] bg-[var(--color-surface)] px-4">
        <CloudOff size={20} aria-hidden="true" className="shrink-0" />
        <span className="flex-1 font-semibold">Hors ligne</span>
        {/* Navigation complète : hors ligne, seule cette page est en réserve. */}
        <a href="/offline" className="flex items-center text-sm font-semibold underline underline-offset-4">
          Mon dernier trajet
        </a>
      </div>
    </div>
  );
}
