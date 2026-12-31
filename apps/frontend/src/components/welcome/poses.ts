import { samplePath, type Pose } from "@/lib/line";

/** Un dessin tient dans 330 × 230 ; il grandit un peu sur un grand écran. */
const DRAWING = { width: 330, height: 230, maxScale: 1.3 };

export interface Drawing {
  /** Transforme un tracé centré sur 0,0 en tracé à l'écran. `L` et `R` valent les bords. */
  path: (d: string) => string;
  scale: number;
  x: number;
  y: number;
}

export function drawingIn(slot: DOMRect): Drawing {
  const x = window.innerWidth / 2;
  const y = slot.top + slot.height / 2;
  const scale = Math.min(DRAWING.maxScale, slot.height / DRAWING.height, window.innerWidth / DRAWING.width);
  const left = (-x - 20) / scale;
  const right = (window.innerWidth - x + 20) / scale;
  const at = (value: string, origin: number) =>
    (origin + Number(value) * scale).toFixed(1);
  return {
    x,
    y,
    scale,
    path: (d) =>
      d
        .replaceAll("L*", String(left))
        .replaceAll("R*", String(right))
        // « x,y » : un point ; « xN » et « yN » : une coordonnée seule.
        .replace(/(-?[\d.]+),(-?[\d.]+)/g, (_, px: string, py: string) => `${at(px, x)} ${at(py, y)}`)
        .replace(/x(-?[\d.]+)/g, (_, px: string) => at(px, x))
        .replace(/y(-?[\d.]+)/g, (_, py: string) => at(py, y)),
  };
}

/** Le plan : la ligne passe par « vous », deux autres s'y croisent. */
export const MAP = {
  you: "ML*,82Hx-97Q-87,82 -80,75L-12,7Q-5,0 5,0Hx52Q62,0 69,-7L122,-60Q129,-67 139,-67HxR*",
  others: [
    "ML*,-94Hx-104Q-94,-94 -87,-87L87,87Q94,94 104,94HxR*",
    "M0,-108Vy106",
  ],
};

/** Une maison et une sacoche, dessinées sans lever le crayon. */
export const PLACES = {
  line: "ML*,48Hx-113Vy-8L-71,-48L-29,-8Vy48Hx23Vy-10Hx47Vy-28Hx89Vy-10Hx113Vy48HxR*",
  home: "M-113,48Vy-8L-71,-48L-29,-8Vy48Z",
  work: "M23,48Vy-10Hx113Vy48Z",
};

/** Trait plein, à la place où le trajet va se dessiner. */
export const tripPose = (row: DOMRect): Pose => ({
  points: samplePath(`M${row.left + 5} ${row.top + row.height / 2}H${row.right - 5}`),
  width: 10,
});

export const drawingPose = (drawing: Drawing, d: string): Pose => ({
  points: samplePath(drawing.path(d)),
  width: 8 * Math.min(1.15, drawing.scale),
});
