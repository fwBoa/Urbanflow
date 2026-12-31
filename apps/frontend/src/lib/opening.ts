import type { LivingLine } from "./line";
import { logoPoints, LOGO_BOX } from "./line";

let finish: (logo: DOMRect | null) => void;

/** Emplacement du logo une fois tracé, ou rien si l'ouverture n'a pas été montrée. */
export const opened = new Promise<DOMRect | null>((resolve) => {
  finish = resolve;
});

export function finishOpening(logo: DOMRect | null): void {
  finish(logo);
}

/** Reprend la ligne exactement là où le logo vient de la tracer. */
export function takeOverLogo(line: LivingLine, logo: DOMRect): void {
  line.set({ points: logoPoints(logo), width: (LOGO_BOX.stroke * logo.width) / LOGO_BOX.width });
}
