import type { CSSProperties } from "react";
import type { JourneySegment } from "@/services/api";
import { journeyLegs } from "@/lib/journeyLine";
import LineBadge from "./LineBadge";

interface JourneyBarProps {
  segments: JourneySegment[];
  badgeSize?: number;
  /** Trace la ligne à l'apparition, décalée selon le rang dans la liste. */
  drawDelay?: number;
}

/**
 * Le trajet dessiné comme une ligne : un trait de couleur par véhicule, des
 * points pour la marche, chaque longueur étant proportionnelle à la durée.
 * Purement visuel : le texte de la rangée porte l'information équivalente.
 */
export default function JourneyBar({ segments, badgeSize = 22, drawDelay }: JourneyBarProps) {
  return (
    <span aria-hidden="true" className="flex h-7 w-full items-center gap-1">
      {journeyLegs(segments).map((leg, i) => {
        const style: CSSProperties = { flex: `${leg.minutes} 1 0` };
        if (drawDelay !== undefined) style.animationDelay = `${drawDelay + i * 70}ms`;
        const draw = drawDelay === undefined ? "" : "uf-draw";

        if (leg.kind === "walk") {
          return <span key={i} data-leg="walk" className={`uf-walk block min-w-[5px] ${draw}`} style={style} />;
        }
        return (
          <span
            key={i}
            data-leg="ride"
            className={`relative block h-2.5 rounded-full ${draw}`}
            style={{ ...style, minWidth: badgeSize + 4, backgroundColor: leg.color }}
          >
            <LineBadge
              shape={leg.shape ?? "bus"}
              name={leg.code}
              color={leg.color}
              size={badgeSize}
              decorative
              className="absolute -left-0.5 top-1/2 -translate-y-1/2 ring-2 ring-[var(--color-background)]"
            />
          </span>
        );
      })}
    </span>
  );
}
