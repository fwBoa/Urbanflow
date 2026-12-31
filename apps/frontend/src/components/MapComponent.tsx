"use client";

import { useEffect, useState, useRef, useMemo } from "react";
import L from "leaflet";
import { LocateFixed } from "lucide-react";
import "leaflet/dist/leaflet.css";
// leaflet-rotate : import à effet de bord qui patche L.Map (ajoute setBearing +
// handler `rotate`). Compatible Leaflet 1.9. On instancie la carte en impératif
// (L.map), pas via MapContainer/useMap, donc pas de souci d'intégration RL.
// Pas de CSS à importer — la rotation est appliquée via transform JS par le plugin.
import "leaflet-rotate";

let iconsFixed = false;

function fixLeafletIcons() {
  if (iconsFixed || typeof window === "undefined") return;
  iconsFixed = true;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (L.Icon.Default.prototype as any)._getIconUrl;
  L.Icon.Default.mergeOptions({
    iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
    iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
    shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  });
}

export interface MapPolyline {
  points: Array<[number, number]>;
  color?: string;
  weight?: number;
  opacity?: number;
  /** Trait pointillé pour la marche / correspondances. Ex: "6, 8". */
  dashArray?: string;
}

export interface MapProps {
  center?: [number, number];
  zoom?: number;
  markers?: Array<{
    position: [number, number];
    label?: string;
    color?: string;
  }>;
  /** Polyline unique (rétrocompatibilité). Utilisez `polylines` pour le style par segment. */
  polyline?: Array<[number, number]>;
  /** Polylines stylisées par segment : marche pointillé gris, transit couleur ligne… */
  polylines?: MapPolyline[];
  className?: string;
  showVelib?: boolean;
  velibStations?: Array<{
    position: { lon: number; lat: number };
    name: string;
    available_bikes: number;
    available_bike_stands: number;
  }>;
  onMapClick?: (lat: number, lng: number) => void;
  userPosition?: { lat: number; lon: number; accuracy?: number; heading?: number | null } | null;
  onLocateUser?: () => void;
  isWatching?: boolean;
  onToggleWatch?: () => void;
  followUser?: boolean;
  /**
   * Cap de la carte en degrés (0 = nord en haut). Pendant la navigation, on passe
   * le heading/device ou le bearing vers le prochain manœuvre pour orienter la
   * carte dans le sens de marche. Hors nav → 0. Utilise `map.setBearing()` du
   * plugin leaflet-rotate.
   */
  bearing?: number;
  /**
   * Zone à ajuster (fit) — typiquement [userPosition, prochainManoeuvre] pendant
   * la nav pour zoomer sur l'étape active. Le fit n'est déclenché qu'au changement
   * de `fitBoundsKey` (évite le jitter à chaque tick GPS).
   */
  fitBounds?: Array<[number, number]>;
  fitBoundsKey?: string;
  /** Boutons + et −. À retirer quand la carte sert de fond au guidage. */
  zoomControl?: boolean;
}

export default function MapComponent({
  center = [48.8566, 2.3522],
  zoom = 13,
  markers = [],
  polyline = [],
  className = "",
  showVelib = false,
  velibStations = [],
  onMapClick,
  userPosition,
  onLocateUser,
  isWatching = false,
  onToggleWatch,
  followUser = false,
  polylines: polylinesProp,
  bearing,
  fitBounds,
  fitBoundsKey,
  zoomControl = true,
}: MapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<L.Map | null>(null);
  // L'utilisateur a déplacé la carte : on cesse de la recentrer sous son doigt.
  const [explored, setExplored] = useState(false);
  const userMarkerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const prevUserPosRef = useRef<{ lat: number; lon: number } | null>(null);

  const initialCenterRef = useRef(center);
  const initialZoomRef = useRef(zoom);

  // Initialize map
  useEffect(() => {
    if (!containerRef.current) return;
    fixLeafletIcons();
    // Options leaflet-rotate (`rotate`, `touchRotate`) ne sont pas dans les types
    // @types/leaflet → on type l'objet en `any` pour les passer.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mapOptions: any = {
      center: initialCenterRef.current,
      zoom: initialZoomRef.current,
      zoomControl,
      attributionControl: true,
      doubleClickZoom: onMapClick ? false : true,
      // leaflet-rotate : active le handler `rotate` (rend setBearing disponible).
      rotate: true,
      // On ne veut pas que l'utilisateur pivote la carte au doigt — seulement
      // la rotation programmatique (setBearing). Désactive le geste tactile.
      touchRotate: false,
    };
    const mapInstance = L.map(containerRef.current, mapOptions);
    mapInstance.on("dragstart", () => setExplored(true));

    // Ceinture : si le handler tactile existe quand même, on le coupe.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyMap = mapInstance as any;
    if (anyMap.touchRotate && typeof anyMap.touchRotate.disable === "function") {
      anyMap.touchRotate.disable();
    }

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(mapInstance);

    setMap(mapInstance);

    return () => {
      mapInstance.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Recenter map when center prop changes
  const prevCenterRef = useRef(center);
  useEffect(() => {
    if (!map || (followUser && explored)) return;
    const prev = prevCenterRef.current;
    const latDiff = Math.abs(center[0] - prev[0]);
    const lonDiff = Math.abs(center[1] - prev[1]);
    if (latDiff > 0.001 || lonDiff > 0.001) {
      map.panTo(center);
      prevCenterRef.current = center;
    }
  }, [map, center, followUser, explored]);

  const routeMarkersRef = useRef<L.Marker[]>([]);
  const velibMarkersRef = useRef<L.Marker[]>([]);

  // Add markers
  useEffect(() => {
    if (!map) return;
    routeMarkersRef.current.forEach((m) => map.removeLayer(m));
    routeMarkersRef.current = [];

    markers.forEach((m, index) => {
      const isFirst = index === 0;
      const isLast = index === markers.length - 1 && markers.length > 1;
      const iconUrl = isFirst
        ? "/assets/urbanflow/map/departure.svg"
        : isLast
          ? "/assets/urbanflow/map/destination.svg"
          : "/assets/urbanflow/map/station.svg";

      const icon = L.icon({
        className: "custom-marker",
        iconUrl,
        iconSize: [32, 40],
        iconAnchor: [16, 40],
        popupAnchor: [0, -36],
      });
      const marker = L.marker(m.position, { icon }).addTo(map).bindPopup(m.label || "");
      routeMarkersRef.current.push(marker);
    });
  }, [map, markers]);

  // Vélib' stations
  useEffect(() => {
    if (!map) return;
    velibMarkersRef.current.forEach((m) => map.removeLayer(m));
    velibMarkersRef.current = [];

    if (showVelib && velibStations.length > 0) {
      velibStations.forEach((station) => {
        const icon = L.icon({
          className: "velib-marker",
          iconUrl: "/assets/urbanflow/map/sustainable.svg",
          iconSize: [28, 34],
          iconAnchor: [14, 34],
          popupAnchor: [0, -30],
        });
        // Kaizen C3b : le popup propose l'itinéraire vers la station.
        // Sanitization : le nom est échappé avant insertion dans le HTML du popup,
        // et les coordonnées sont des nombres natifs (pas d'injection possible).
        const safeName = station.name
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
        const destQuery = `destLat=${station.position.lat}&destLon=${station.position.lon}&destLabel=${encodeURIComponent(station.name)}`;
        const popupHtml = `<div style="text-align:center;min-width:140px">
          <strong>${safeName}</strong>
          <a href="/search?${destQuery}" style="display:inline-block;margin-top:6px;padding:4px 12px;border-radius:8px;background:#7CB342;color:#fff;text-decoration:none;font-size:12px;font-weight:600">Y aller</a>
        </div>`;
        const marker = L.marker([station.position.lat, station.position.lon], { icon })
          .addTo(map)
          .bindPopup(popupHtml);
        velibMarkersRef.current.push(marker);
      });
    }
  }, [map, showVelib, velibStations]);

  const polylinesRef = useRef<L.Polyline[]>([]);

  // Liste de polylines à afficher : prop `polylines` prioritaire,
  // sinon conversion rétrocompatible de la prop `polyline` unique.
  const effectivePolylines = useMemo<MapPolyline[]>(() => {
    if (polylinesProp) return polylinesProp;
    if (polyline.length >= 2) {
      return [
        { points: polyline, color: "var(--color-primary)", weight: 4, opacity: 0.8 },
      ];
    }
    return [];
  }, [polylinesProp, polyline]);

  useEffect(() => {
    if (!map) return;
    polylinesRef.current.forEach((p) => map.removeLayer(p));
    polylinesRef.current = [];

    effectivePolylines.forEach((sp) => {
      if (sp.points.length < 2) return;
      const poly = L.polyline(sp.points, {
        color: sp.color || "var(--color-primary)",
        weight: sp.weight ?? 4,
        opacity: sp.opacity ?? 0.8,
        dashArray: sp.dashArray,
      }).addTo(map);
      polylinesRef.current.push(poly);
    });

    // N'ajuste la vue sur l'ensemble des polylines que hors navigation — pendant
    // la nav, c'est `fitBounds` (zoom segment actif) qui pilote.
    if (!followUser && effectivePolylines.length > 0) {
      const allPoints = effectivePolylines.flatMap((sp) => sp.points);
      const bounds = L.latLngBounds(allPoints);
      map.fitBounds(bounds, { padding: [50, 50] });
    }
  }, [map, effectivePolylines, followUser]);

  // Map clicks
  useEffect(() => {
    if (!map || !onMapClick) return;
    const handler = (e: L.LeafletMouseEvent) => {
      onMapClick(e.latlng.lat, e.latlng.lng);
    };
    map.on("click", handler);
    return () => {
      map.off("click", handler);
    };
  }, [map, onMapClick]);

  // User position
  useEffect(() => {
    if (!map || !userPosition) return;

    if (prevUserPosRef.current) {
      const dLat = Math.abs(userPosition.lat - prevUserPosRef.current.lat);
      const dLon = Math.abs(userPosition.lon - prevUserPosRef.current.lon);
      if (dLat < 0.000045 && dLon < 0.000045) return;
    }
    prevUserPosRef.current = { lat: userPosition.lat, lon: userPosition.lon };

    if (userMarkerRef.current) map.removeLayer(userMarkerRef.current);
    if (accuracyCircleRef.current) map.removeLayer(accuracyCircleRef.current);

    const icon = L.icon({
      className: "user-position-marker",
      iconUrl: "/assets/urbanflow/map/user-location.svg",
      // Rendu 32×32 (SVG 40×40 sans rognage) : point GPS lisible en mobilité.
      // L'ancienne version (halo 13px sur iconSize 24×24) produisait un effet
      // « spirale » — cercles concentriques tronqués par le viewport.
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    });

    userMarkerRef.current = L.marker([userPosition.lat, userPosition.lon], {
      icon,
      zIndexOffset: 1000,
    })
      .addTo(map)
      .bindPopup("Votre position");

    if (userPosition.accuracy && userPosition.accuracy > 0) {
      accuracyCircleRef.current = L.circle([userPosition.lat, userPosition.lon], {
        radius: userPosition.accuracy,
        color: "#2E7D9B",
        fillColor: "rgba(46,125,155,0.1)",
        fillOpacity: 0.3,
        weight: 1,
      }).addTo(map);
    }

    if (followUser && !explored) map.panTo([userPosition.lat, userPosition.lon]);
  }, [map, userPosition, followUser, explored]);

  // ─── Rotation au cap (leaflet-rotate) ───────────────────────────────
  // bearing en degrés (0 = nord en haut). Pendant la nav on passe le heading
  // device (ou le bearing vers le prochain manœuvre) pour orienter la carte
  // dans le sens de marche.
  useEffect(() => {
    if (!map || bearing === undefined) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyMap = map as any;
    if (typeof anyMap.setBearing === "function") {
      try {
        anyMap.setBearing(bearing);
      } catch {
        // best-effort — si le plugin n'est pas chargé, no-op
      }
    }
  }, [map, bearing]);

  // ─── Zoom segment actif (fit) ───────────────────────────────────────
  // Ne re-fit qu'au changement de `fitBoundsKey` (typiquement l'index du segment
  // actif) pour éviter le jitter à chaque tick GPS. Entre deux fits, le panTo
  // de suivi utilisateur garde l'utilisateur centré.
  const prevFitKeyRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!map || !fitBounds || fitBounds.length < 2 || !fitBoundsKey) return;
    if (prevFitKeyRef.current === fitBoundsKey) return;
    prevFitKeyRef.current = fitBoundsKey;
    try {
      const bounds = L.latLngBounds(fitBounds);
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 17 });
    } catch {
      // best-effort
    }
  }, [map, fitBounds, fitBoundsKey]);

  return (
    <div className="relative isolate h-full w-full">
      <div ref={containerRef} className={`h-full w-full ${className}`} />

      {/* Map toolbar */}
      <div className="absolute bottom-3 right-3 z-[500] flex flex-col gap-2">
        {followUser && explored && userPosition && (
          <button
            type="button"
            onClick={() => {
              setExplored(false);
              map?.panTo([userPosition.lat, userPosition.lon]);
            }}
            className="uf-round !bg-background shadow-lg"
            aria-label="Recentrer sur ma position"
          >
            <LocateFixed size={21} aria-hidden="true" />
          </button>
        )}
        {onLocateUser && (
          <button
            onClick={onLocateUser}
            className="w-10 h-10 rounded-full bg-white shadow-lg border border-[var(--color-border)] flex items-center justify-center hover:bg-[var(--color-surface)] transition-colors"
            aria-label="Ma position"
            title="Ma position"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2E7D9B" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
            </svg>
          </button>
        )}
        {onToggleWatch && (
          <button
            onClick={onToggleWatch}
            className={`w-10 h-10 rounded-full shadow-lg border flex items-center justify-center transition-colors ${
              isWatching
                ? "bg-[#2E7D9B] border-[#2E7D9B] text-white"
                : "bg-white border-[var(--color-border)] hover:bg-[var(--color-surface)]"
            }`}
            aria-label={isWatching ? "Arrêter le suivi GPS" : "Suivi GPS continu"}
            title={isWatching ? "Arrêter le suivi GPS" : "Suivi GPS continu"}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={isWatching ? "white" : "#2E7D9B"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <circle cx="12" cy="12" r="6" />
              <circle cx="12" cy="12" r="2" />
              {isWatching && (
                <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="3s" repeatCount="indefinite" />
              )}
            </svg>
          </button>
        )}
      </div>

      {isWatching && (
        <div className="absolute top-3 left-3 z-[500] px-3 py-1.5 rounded-full bg-[#2E7D9B] text-white text-xs font-medium shadow-lg flex items-center gap-1.5">
          <span className="inline-block w-2 h-2 rounded-full bg-green-400 animate-pulse" />
          GPS actif
          {userPosition?.accuracy && (
            <span className="opacity-75">±{Math.round(userPosition.accuracy)}m</span>
          )}
        </div>
      )}
    </div>
  );
}