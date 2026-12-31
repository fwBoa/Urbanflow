import type { LinesByMode } from "@/hooks/useTransport";
import type { LineShape } from "@/lib/journeyLine";
import { bareLineId } from "@/lib/traffic";

export interface NetworkLine {
  id: string;
  code: string;
  /** Nom complet, ex. « Métro 14 ». */
  name: string;
  color: string;
  shape: LineShape;
}

export const NETWORK_MODES: Array<{
  key: keyof LinesByMode;
  label: string;
  prefix: string;
  shape: LineShape;
}> = [
  { key: "metro", label: "Métro", prefix: "Métro", shape: "metro" },
  { key: "rer", label: "RER", prefix: "RER", shape: "rer" },
  { key: "tram", label: "Tram", prefix: "Tram", shape: "tram" },
  { key: "transilien", label: "Transilien", prefix: "Transilien", shape: "train" },
];

export function networkLines(linesByMode: LinesByMode, key: keyof LinesByMode): NetworkLine[] {
  const mode = NETWORK_MODES.find((m) => m.key === key);
  if (!mode) return [];
  return (linesByMode[key] ?? [])
    .map((line) => ({
      id: line.id,
      code: line.shortName,
      name: `${mode.prefix} ${line.shortName}`,
      color: `#${line.color.replace(/^#/, "")}`,
      shape: mode.shape,
    }))
    .sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }));
}

export function findLine(linesByMode: LinesByMode, id: string): NetworkLine | undefined {
  const wanted = bareLineId(id);
  return NETWORK_MODES.flatMap((m) => networkLines(linesByMode, m.key)).find(
    (line) => bareLineId(line.id) === wanted,
  );
}

/** Adresse de la page d'une ligne. Un bus y joint de quoi se présenter. */
export function lineHref(line: { id: string; name: string; color?: string; shape: LineShape }): string {
  const base = `/lines/${bareLineId(line.id)}`;
  if (line.shape !== "bus") return base;
  return `${base}?${new URLSearchParams({ name: line.name, color: line.color ?? "" })}`;
}
