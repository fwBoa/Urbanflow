/**
 * La ligne du logo, qui se trace à l'ouverture puis change de forme d'un écran
 * à l'autre jusqu'à devenir la barre d'onglets.
 */
export type Point = [x: number, y: number];

/** Tracé du pictogramme, dans son cadre de 262 × 264. */
export const LOGO_BOX = { width: 262, height: 264, stroke: 15.5 };
export const LOGO_LINE =
  "M119 218C78 220 49 197 49 163V81C49 66.5 60.5 56 76 56C91.5 56 103 66.5 103 81V153C103 168 113 178 128 178C142.5 178 150.5 169 157.5 152.5L168.5 131C174.5 119 184 115 195 117.5C206.5 120.5 213 131 213 145V184";

const STEPS = 140;
/** Avance de la tête de ligne sur la queue : elle part comme un train. */
const LEAD = 0.45;

const ease = (t: number) => 1 - (1 - t) ** 4;
const clamp = (t: number) => Math.min(1, Math.max(0, t));

/** Points régulièrement espacés le long d'un tracé SVG. */
export function samplePath(d: string): Point[] {
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  if (!path.getTotalLength) return [];
  path.setAttribute("d", d);
  const length = path.getTotalLength();
  if (length === 0) return [];
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const { x, y } = path.getPointAtLength((length * i) / STEPS);
    return [x, y];
  });
}

/** Le logo, à la place où il est affiché. */
export function logoPoints(box: { left: number; top: number; width: number }): Point[] {
  const scale = box.width / LOGO_BOX.width;
  return samplePath(LOGO_LINE).map(([x, y]) => [box.left + x * scale, box.top + y * scale]);
}

/** Forme intermédiaire entre deux tracés, `progress` allant de 0 à 1. */
export function blend(from: Point[], to: Point[], progress: number): Point[] {
  return to.map(([x, y], i) => {
    const [fromX, fromY] = from[i] ?? [x, y];
    const k = ease(clamp(progress * (1 + LEAD) - LEAD * (1 - i / (to.length - 1))));
    return [fromX + (x - fromX) * k, fromY + (y - fromY) * k];
  });
}

export const toPath = (points: Point[]) =>
  points.length === 0 ? "" : `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}`;

export interface Pose {
  points: Point[];
  width: number;
}

/**
 * Anime un `<path>` d'une forme à l'autre. Chaque mouvement part de ce qui est
 * à l'écran : on peut donc en lancer un avant la fin du précédent.
 */
export class LivingLine {
  private frame = 0;
  private finish: () => void = () => {};
  private pose: Pose = { points: [], width: 0 };

  constructor(private readonly path: SVGPathElement) {}

  set(pose: Pose): void {
    this.stop();
    this.draw(pose);
  }

  /** Tenue quand la forme est atteinte, ou dès qu'un autre mouvement la remplace. */
  moveTo(pose: Pose, durationMs: number): Promise<void> {
    this.stop();
    if (durationMs === 0 || this.pose.points.length === 0) {
      this.draw(pose);
      return Promise.resolve();
    }
    const from = this.pose;
    const start = performance.now();
    return new Promise((resolve) => {
      this.finish = resolve;
      const step = (now: number) => {
        const progress = clamp((now - start) / durationMs);
        this.draw({
          points: blend(from.points, pose.points, progress),
          width: from.width + (pose.width - from.width) * ease(progress),
        });
        if (progress < 1) this.frame = requestAnimationFrame(step);
        else resolve();
      };
      this.frame = requestAnimationFrame(step);
    });
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.finish();
  }

  private draw(pose: Pose): void {
    this.pose = pose;
    this.path.setAttribute("d", toPath(pose.points));
    this.path.setAttribute("stroke-width", String(pose.width));
  }
}

/** Trait de la barre d'onglets, où la ligne finit sa course. */
export function navBarPose(): Pose {
  const top = document.querySelector(".uf-navbar")?.getBoundingClientRect().top ?? window.innerHeight;
  const y = top + 1.5;
  return { points: samplePath(`M0 ${y}H${window.innerWidth}`), width: 3 };
}
