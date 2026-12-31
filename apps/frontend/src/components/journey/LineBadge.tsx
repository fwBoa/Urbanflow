import { Bike } from "lucide-react";
import { getModeColor, getModeLabel } from "@/lib/modeMeta";
import { lineCode, readableTextOn, type LineShape } from "@/lib/journeyLine";

interface LineBadgeProps {
  shape: LineShape;
  /** Nom de la ligne, court ou long (« 14 », « RER A »). */
  name?: string;
  color?: string;
  size?: number;
  /** À mettre lorsque le texte voisin nomme déjà la ligne. */
  decorative?: boolean;
  className?: string;
}

const RADIUS: Record<LineShape, number> = {
  metro: 0.5,
  velib: 0.5,
  rer: 0.27,
  train: 0.27,
  bus: 0.18,
  tram: 0,
};

/**
 * Pastille de ligne, avec les formes de la signalétique francilienne :
 * disque pour le métro, carré arrondi pour RER et trains, rectangle pour le bus.
 */
export default function LineBadge({
  shape,
  name,
  color,
  size = 28,
  decorative = false,
  className = "",
}: LineBadgeProps) {
  const code = lineCode(name, shape);
  const background = color || getModeColor(shape, code);
  const label = shape === "velib" ? "Vélib'" : getModeLabel(shape, code);
  const wide = shape === "bus" || (shape !== "velib" && code.length > 3);

  return (
    <span
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : shape === "bus" ? `Bus ${code}` : label}
      aria-hidden={decorative || undefined}
      className={`inline-grid shrink-0 place-items-center font-bold leading-none tracking-tight ${className}`}
      style={{
        minWidth: wide ? size * 1.4 : size,
        paddingInline: wide ? size * 0.16 : 0,
        height: size,
        borderRadius: size * RADIUS[shape],
        backgroundColor: background,
        color: readableTextOn(background),
        fontSize: size * (code.length > 2 ? 0.42 : 0.54),
      }}
    >
      {shape === "velib" ? <Bike size={size * 0.66} strokeWidth={2} aria-hidden="true" /> : code}
    </span>
  );
}
