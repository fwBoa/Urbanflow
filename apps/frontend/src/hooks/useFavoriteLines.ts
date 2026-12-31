"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { bareLineId } from "@/lib/traffic";
import { addFavoriteLine, getFavorites, removeFavorite } from "@/services/favorites";
import type { FavoriteJourney } from "@/services/favorites";

export interface LineRef {
  id: string;
  /** Nom complet, ex. « RER A ». */
  name: string;
  color: string;
}

/** Lignes suivies : elles passent en tête du trafic et déclenchent les alertes. */
export function useFavoriteLines() {
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const [favorites, setFavorites] = useState<FavoriteJourney[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    getFavorites().then((all) => {
      if (active) setFavorites(all.filter((f) => f.type === "line"));
    });
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  const lines = useMemo(() => (isAuthenticated ? favorites : []), [isAuthenticated, favorites]);
  const isFollowed = useCallback(
    (line: LineRef) =>
      lines.some(
        (f) =>
          bareLineId(f.lineId) === bareLineId(line.id) ||
          // Anciens favoris enregistrés par code (« A ») plutôt que par identifiant.
          f.mode.toUpperCase() === line.name.toUpperCase(),
      ),
    [lines],
  );

  const toggle = async (line: LineRef) => {
    if (!isAuthenticated) {
      const back = window.location.pathname + window.location.search;
      router.push(`/login?redirect=${encodeURIComponent(back)}`);
      return;
    }
    setFailed(false);
    const existing = lines.find(
      (f) =>
        bareLineId(f.lineId) === bareLineId(line.id) ||
        f.mode.toUpperCase() === line.name.toUpperCase(),
    );
    try {
      if (existing) {
        await removeFavorite(existing.id);
        setFavorites((list) => list.filter((f) => f.id !== existing.id));
      } else {
        const added = await addFavoriteLine({
          lineId: bareLineId(line.id),
          lineName: line.name,
          mode: line.name,
          modeColor: line.color,
        });
        setFavorites((list) => [...list, { ...added, type: "line" }]);
      }
    } catch {
      setFailed(true);
    }
  };

  return { lines, isFollowed, toggle, failed };
}
