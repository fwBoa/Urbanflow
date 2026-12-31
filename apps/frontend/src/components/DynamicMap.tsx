"use client";

import dynamic from "next/dynamic";
import type { MapProps } from "./MapComponent";

// Ré-export des helpers purs (sans Leaflet) — safe SSR
export { journeyToSegments, MODE_COLORS } from "./journey-helpers";
export type { JourneySegmentForMap } from "./journey-helpers";

const MapComponent = dynamic(() => import("./MapComponent"), {
  ssr: false,
  loading: () => (
    <div role="status" aria-label="Chargement de la carte" className="h-full w-full bg-[var(--color-map-area)]" />
  ),
});

export default function Map(props: MapProps) {
  return <MapComponent {...props} />;
}

export type { MapProps };