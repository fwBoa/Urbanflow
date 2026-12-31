"use client";

import { useEffect } from "react";
import { preconnect } from "react-dom";
import dynamic from "next/dynamic";
import type { MapProps } from "./MapComponent";

// Ré-export des helpers purs (sans Leaflet) — safe SSR
export { journeyToSegments, MODE_COLORS } from "./journey-helpers";
export type { JourneySegmentForMap } from "./journey-helpers";

const loadMap = () => import("./MapComponent");

const Waiting = () => (
  <div role="status" aria-label="Chargement de la carte" className="h-full w-full bg-[var(--color-map-area)]" />
);

const MapComponent = dynamic(loadMap, { ssr: false, loading: Waiting });

/**
 * `center` à null : on cherche encore où centrer. Le code de la carte et la
 * connexion aux tuiles se préparent, sans télécharger un lieu qui ne servira pas.
 */
export default function Map({ center, ...props }: Omit<MapProps, "center"> & { center?: MapProps["center"] | null }) {
  preconnect("https://a.tile.openstreetmap.org");
  useEffect(() => {
    loadMap().catch(() => {});
  }, []);
  return center === null ? <Waiting /> : <MapComponent center={center} {...props} />;
}

export type { MapProps };
