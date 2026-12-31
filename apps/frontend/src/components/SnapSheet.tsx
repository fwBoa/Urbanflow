"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useMotionValue } from "framer-motion";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";

type Snap = "peek" | "half" | "full";

interface SnapSheetProps {
  title: string;
  /** Reste visible quel que soit le cran, sous le titre. */
  header?: ReactNode;
  children: ReactNode;
}

const PEEK_HEIGHT = 128;
const FULL_TOP = 72;

/**
 * Panneau posé sur la carte, à trois crans. Il suit le doigt, puis rejoint le
 * cran visé par l'élan du geste ; on peut le rattraper en plein mouvement.
 */
export default function SnapSheet({ title, header, children }: SnapSheetProps) {
  const reducedMotion = usePrefersReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [snap, setSnap] = useState<Snap>("half");
  const y = useMotionValue(0);
  const gesture = useRef<{ startY: number; origin: number; samples: Array<[number, number]> } | null>(
    null,
  );
  const ready = useRef(false);

  const positions: Record<Snap, number> = {
    full: FULL_TOP,
    half: Math.round(height * 0.42),
    peek: height - PEEK_HEIGHT,
  };
  const target = positions[snap];

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => setHeight(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (height === 0) return;
    // Première mesure : on se place sans animer.
    if (!ready.current || reducedMotion) {
      ready.current = true;
      y.set(target);
      return;
    }
    const controls = animate(y, target, { type: "spring", bounce: 0, duration: 0.4 });
    return () => controls.stop();
  }, [target, height, reducedMotion, y]);

  const release = (event: React.PointerEvent) => {
    const current = gesture.current;
    gesture.current = null;
    if (!current) return;
    if (Math.abs(event.clientY - current.startY) < 6) {
      // Un simple toucher sur la poignée bascule entre mi-hauteur et plein.
      animate(y, target, { duration: 0.1 });
      return;
    }
    const [first, last] = [current.samples[0], current.samples[current.samples.length - 1]];
    const elapsed = last[1] - first[1];
    const velocity = elapsed > 0 ? ((last[0] - first[0]) / elapsed) * 1000 : 0;
    const aimed = y.get() + velocity * 0.18;
    const next = (Object.keys(positions) as Snap[]).reduce((best, key) =>
      Math.abs(positions[key] - aimed) < Math.abs(positions[best] - aimed) ? key : best,
    );
    if (next === snap) {
      animate(y, positions[next], { type: "spring", bounce: 0.15, duration: 0.4, velocity });
    }
    setSnap(next);
  };

  return (
    <div ref={containerRef} className="pointer-events-none absolute inset-0 overflow-hidden">
      <motion.section
        aria-label={title}
        style={{ y, visibility: height === 0 ? "hidden" : "visible" }}
        className="pointer-events-auto absolute inset-x-0 top-0 mx-auto flex h-full max-w-lg flex-col rounded-t-[26px] bg-background shadow-[0_-8px_30px_rgb(13_22_42/0.16)]"
      >
        <div
          className="shrink-0 cursor-grab touch-none select-none px-4 pb-3 active:cursor-grabbing"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest("[data-no-drag]")) return;
            y.stop();
            e.currentTarget.setPointerCapture(e.pointerId);
            gesture.current = {
              startY: e.clientY,
              origin: y.get(),
              samples: [[e.clientY, e.timeStamp]],
            };
          }}
          onPointerMove={(e) => {
            const current = gesture.current;
            if (!current) return;
            const moved = current.origin + e.clientY - current.startY;
            // Au-delà du cran haut, le panneau résiste au lieu de buter.
            y.set(moved < FULL_TOP ? FULL_TOP - (FULL_TOP - moved) * 0.25 : moved);
            current.samples = [...current.samples.slice(-4), [e.clientY, e.timeStamp]];
          }}
          onPointerUp={release}
          onPointerCancel={release}
        >
          <button
            type="button"
            data-no-drag
            onClick={() => setSnap((s) => (s === "full" ? "half" : "full"))}
            aria-expanded={snap === "full"}
            aria-label={snap === "full" ? "Réduire la liste" : "Agrandir la liste"}
            className="mx-auto flex h-8 !min-h-8 w-24 items-center justify-center"
          >
            <span className="h-[5px] w-10 rounded-full bg-[var(--color-border)]" />
          </button>
          <h1 className="text-[25px] font-bold leading-tight tracking-tight">{title}</h1>
          {header && (
            <div data-no-drag className="touch-pan-x pt-3">
              {header}
            </div>
          )}
        </div>
        <div
          className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-6"
          style={{ height: Math.max(0, height - target) }}
        >
          {children}
        </div>
      </motion.section>
    </div>
  );
}
