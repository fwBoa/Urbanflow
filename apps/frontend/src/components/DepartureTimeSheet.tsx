"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import Sheet from "./Sheet";

interface DepartureTimeSheetProps {
  open: boolean;
  /** Départ choisi, ou null pour « maintenant ». */
  value: Date | null;
  onClose: () => void;
  onChange: (value: Date | null) => void;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Prochain quart d'heure rond : un point de départ plus utile que 8:43. */
function nextQuarter(): Date {
  const date = new Date();
  date.setMinutes(Math.ceil((date.getMinutes() + 1) / 15) * 15, 0, 0);
  return date;
}

function isTomorrow(date: Date): boolean {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return date.toDateString() === tomorrow.toDateString();
}

export default function DepartureTimeSheet({
  open,
  value,
  onClose,
  onChange,
}: DepartureTimeSheetProps) {
  return (
    <Sheet open={open} title="Quand partez-vous ?" onClose={onClose}>
      <DepartureForm value={value} onChange={onChange} />
    </Sheet>
  );
}

function DepartureForm({ value, onChange }: Pick<DepartureTimeSheetProps, "value" | "onChange">) {
  const [date, setDate] = useState(() => value ?? nextQuarter());
  const tomorrow = isTomorrow(date);

  const chooseDay = (next: boolean) => {
    const day = new Date();
    if (next) day.setDate(day.getDate() + 1);
    const updated = new Date(date);
    updated.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
    setDate(updated);
  };
  const shift = (minutes: number) => setDate(new Date(date.getTime() + minutes * 60_000));

  return (
    <>
      <div className="flex gap-2" role="group" aria-label="Jour du départ">
        <button type="button" className="uf-chip" onClick={() => onChange(null)}>
          Maintenant
        </button>
        <button
          type="button"
          className="uf-chip"
          aria-pressed={!tomorrow}
          onClick={() => chooseDay(false)}
        >
          Aujourd&apos;hui
        </button>
        <button
          type="button"
          className="uf-chip"
          aria-pressed={tomorrow}
          onClick={() => chooseDay(true)}
        >
          Demain
        </button>
      </div>
      <div className="flex items-center justify-center gap-5 py-8">
        <button
          type="button"
          className="uf-round"
          onClick={() => shift(-5)}
          aria-label="5 minutes plus tôt"
        >
          <Minus size={21} aria-hidden="true" />
        </button>
        <input
          type="time"
          aria-label="Heure de départ"
          value={`${pad(date.getHours())}:${pad(date.getMinutes())}`}
          onChange={(e) => {
            const [h, m] = e.target.value.split(":").map(Number);
            if (Number.isNaN(h) || Number.isNaN(m)) return;
            const updated = new Date(date);
            updated.setHours(h, m, 0, 0);
            setDate(updated);
          }}
          className="uf-time bg-transparent text-center font-bold tabular-nums tracking-tighter"
        />
        <button
          type="button"
          className="uf-round"
          onClick={() => shift(5)}
          aria-label="5 minutes plus tard"
        >
          <Plus size={21} aria-hidden="true" />
        </button>
      </div>
      <button type="button" className="uf-cta" onClick={() => onChange(date)}>
        Valider
      </button>
    </>
  );
}
