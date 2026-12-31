/**
 * La ligne du trajet choisi pivote et devient la feuille de route.
 *
 * La barre horizontale est mesurée au toucher ; la page suivante rejoue ses
 * segments vers leur position verticale. Le trajet reste ainsi sous les yeux.
 */
interface Piece {
  walk: boolean;
  color: string;
  x: number;
  y: number;
  length: number;
}

let pending: { at: number; pieces: Piece[] } | null = null;

function measure(element: HTMLElement): Piece {
  const rect = element.getBoundingClientRect();
  return {
    walk: element.dataset.leg === "walk",
    color: getComputedStyle(element).backgroundColor,
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
    length: Math.max(rect.width, rect.height),
  };
}

export function capturePivot(container: HTMLElement): void {
  const pieces = [...container.querySelectorAll<HTMLElement>("[data-leg]")].map(measure);
  pending = pieces.length > 0 ? { at: Date.now(), pieces } : null;
}

export function playPivot(container: HTMLElement): () => void {
  const source = pending;
  pending = null;
  const targets = [...container.querySelectorAll<HTMLElement>("[data-leg]")];
  if (!source || Date.now() - source.at > 2000 || targets.length === 0) return () => {};
  if (typeof container.animate !== "function") return () => {};

  targets.forEach((t) => (t.style.visibility = "hidden"));
  const overlay = document.createElement("div");
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.cssText = "position:fixed;inset:0;z-index:15;pointer-events:none";

  const finish = () => {
    overlay.remove();
    targets.forEach((t) => (t.style.visibility = ""));
  };

  const frame = requestAnimationFrame(() => {
    document.body.append(overlay);
    const animations = targets.map((target, i) => {
      const end = measure(target);
      const rank = targets.slice(0, i).filter((t) => t.dataset.leg === target.dataset.leg).length;
      const start = source.pieces.filter((p) => p.walk === end.walk)[rank] ?? end;
      const piece = document.createElement("i");
      const thickness = end.walk ? 4 : 10;
      piece.style.cssText = `position:absolute;left:0;top:0;width:${end.length}px;height:${thickness}px;border-radius:5px;background:${end.walk ? "var(--color-text-tertiary)" : end.color}`;
      overlay.append(piece);
      const at = (p: Piece, angle: number) =>
        `translate(${p.x - end.length / 2}px, ${p.y - thickness / 2}px) rotate(${angle}deg) scaleX(${p.length / Math.max(1, end.length)})`;
      return piece.animate(
        [
          { transform: at(start, 0), opacity: end.walk ? 0.5 : 1 },
          { transform: at(end, 90), opacity: end.walk ? 0.4 : 1 },
        ],
        {
          duration: 480,
          delay: i * 22,
          easing: "cubic-bezier(.4, 0, .1, 1)",
          fill: "both",
        },
      );
    });
    Promise.all(animations.map((a) => a.finished)).then(finish, finish);
  });

  return () => {
    cancelAnimationFrame(frame);
    finish();
  };
}
