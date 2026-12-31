"use client";

import { Heart } from "lucide-react";
import { useFavoriteLines, type LineRef } from "@/hooks/useFavoriteLines";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";

/** Cœur : suivre une ligne pour être prévenu de ses perturbations. */
export default function FollowLineButton({ line }: { line: LineRef }) {
  const { isFollowed, toggle, failed } = useFavoriteLines();
  const online = useOnlineStatus();
  const followed = isFollowed(line);
  if (!online) return null;
  return (
    <button
      type="button"
      onClick={() => void toggle(line)}
      aria-pressed={followed}
      aria-label={failed ? `Suivre ${line.name} : échec, réessayer` : `Suivre ${line.name}`}
      className="uf-press -mt-2.5 grid size-11 shrink-0 place-items-center"
    >
      <Heart
        size={20}
        aria-hidden="true"
        className={followed ? "text-[var(--color-favorite-red)]" : "text-[var(--color-text-secondary)]"}
        fill={followed ? "currentColor" : "none"}
      />
    </button>
  );
}
