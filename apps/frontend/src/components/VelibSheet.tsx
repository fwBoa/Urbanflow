"use client";

import Sheet from "./Sheet";
import type { NearbyVelibStation } from "@/services/api";
import { walkLabel } from "@/lib/places";

interface VelibSheetProps {
  station: NearbyVelibStation | null;
  onClose: () => void;
  onDepart: (station: NearbyVelibStation) => void;
  onArrive: (station: NearbyVelibStation) => void;
}

export default function VelibSheet({ station, onClose, onDepart, onArrive }: VelibSheetProps) {
  return (
    <Sheet
      open={station !== null}
      title={station?.name ?? ""}
      subtitle={station ? walkLabel(station.distance) : undefined}
      onClose={onClose}
    >
      {station && (
        <>
          <dl className="flex gap-2.5">
            {[
              { label: "mécaniques", value: station.available_mechanical, main: true },
              { label: "électriques", value: station.available_ebikes, main: true },
              { label: "places", value: station.available_bike_stands, main: false },
            ].map(({ label, value, main }) => (
              <div
                key={label}
                className={`flex flex-1 flex-col-reverse items-center rounded-2xl py-3 ${
                  main && value > 0
                    ? "bg-[var(--color-eco-green)] text-background"
                    : "bg-[var(--color-surface)]"
                }`}
              >
                <dt className="text-[13px] font-medium">{label}</dt>
                <dd className="text-4xl font-bold tabular-nums leading-none tracking-tight">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          {(!station.is_renting || !station.is_returning) && (
            <p className="uf-warn mt-3 px-4 py-3 text-sm font-medium">
              {station.is_renting
                ? "Cette station n'accepte pas de retour."
                : "Cette station ne loue pas de vélo en ce moment."}
            </p>
          )}
          <div className="mt-5 flex gap-2.5">
            <button
              type="button"
              className="uf-cta"
              onClick={() => onDepart(station)}
              disabled={station.available_bikes === 0}
            >
              Partir d&apos;ici
            </button>
            <button type="button" className="uf-cta-quiet" onClick={() => onArrive(station)}>
              Y aller
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
