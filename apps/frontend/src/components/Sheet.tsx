"use client";

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useDragControls } from "framer-motion";
import { X } from "lucide-react";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";

interface SheetProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

const noSubscription = () => () => {};

/** Tiroir du bas : se ferme en glissant, avec Échap, la croix ou le fond. */
export default function Sheet({ open, title, subtitle, onClose, children }: SheetProps) {
  const mounted = useSyncExternalStore(noSubscription, () => true, () => false);
  if (!mounted) return null;
  // Rendu à la racine : sinon un écran positionné enferme le tiroir sous la
  // barre d'onglets, qui en recouvre les boutons.
  return createPortal(
    <AnimatePresence>
      {open && (
        <SheetPanel title={title} subtitle={subtitle} onClose={onClose}>
          {children}
        </SheetPanel>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function SheetPanel({ title, subtitle, onClose, children }: Omit<SheetProps, "open">) {
  const reducedMotion = usePrefersReducedMotion();
  const controls = useDragControls();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      // Garde le focus dans le tiroir tant qu'il est ouvert.
      const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panelRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, []);

  const hidden = reducedMotion ? { opacity: 0 } : { y: "100%" };
  const shown = reducedMotion ? { opacity: 1 } : { y: 0 };

  return (
    <div className="fixed inset-0 z-[1200]">
      <motion.div
        aria-hidden="true"
        className="absolute inset-0 bg-[#0D162A]/45"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={onClose}
      />
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[85dvh] max-w-lg flex-col rounded-t-[26px] bg-background shadow-[0_-8px_30px_rgb(13_22_42/0.18)] !outline-none after:absolute after:inset-x-0 after:top-full after:h-40 after:bg-background"
        initial={hidden}
        animate={shown}
        exit={{ ...hidden, transition: { duration: 0.22, ease: [0.32, 0.72, 0, 1] } }}
        transition={
          reducedMotion ? { duration: 0.15 } : { type: "spring", bounce: 0, duration: 0.42 }
        }
        drag={reducedMotion ? false : "y"}
        dragControls={controls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0.04, bottom: 1 }}
        onDragEnd={(_, info) => {
          // On projette l'élan du geste : un glissement bref mais vif ferme aussi.
          const height = panelRef.current?.offsetHeight ?? 400;
          if (info.offset.y + info.velocity.y * 0.2 > height * 0.4) onClose();
        }}
      >
        <div
          onPointerDown={(e) => {
            if (!(e.target as HTMLElement).closest("button")) controls.start(e);
          }}
          className="shrink-0 cursor-grab touch-none px-5 pt-2.5 active:cursor-grabbing"
        >
          <span
            aria-hidden="true"
            className="mx-auto block h-[5px] w-10 rounded-full bg-[var(--color-border)]"
          />
          <div className="flex items-start justify-between gap-3 pb-3 pt-4">
            <div className="min-w-0">
              <h2 className="text-xl font-bold leading-tight tracking-tight">{title}</h2>
              {subtitle && (
                <p className="mt-0.5 text-sm text-[var(--color-text-secondary)]">{subtitle}</p>
              )}
            </div>
            <button type="button" onClick={onClose} aria-label="Fermer" className="uf-round shrink-0">
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="overflow-y-auto overscroll-contain px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]">
          {children}
        </div>
      </motion.div>
    </div>
  );
}
