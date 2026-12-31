"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

interface BottomNoticeProps {
  title?: string;
  text: ReactNode;
  action?: { label: string; onClick: () => void; busy?: boolean };
  onClose: () => void;
  /** Disparaît seul : pour un simple compte rendu, jamais pour une demande. */
  autoClose?: boolean;
}

const AUTO_CLOSE_MS = 8_000;

/** Message bref au-dessus des onglets : une phrase, une action, une croix. */
export default function BottomNotice({ title, text, action, onClose, autoClose }: BottomNoticeProps) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!autoClose) return;
    const timer = setTimeout(() => onCloseRef.current(), AUTO_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [autoClose]);

  return (
    <div
      role="status"
      className="uf-notice fixed inset-x-3 bottom-[calc(86px+env(safe-area-inset-bottom,0px))] z-[60] mx-auto flex max-w-[488px] items-center gap-2 rounded-[18px] bg-[var(--color-text-primary)] py-2.5 pl-4 pr-1.5 text-[var(--color-background)] shadow-[0_8px_28px_rgb(13_22_42/0.28)]"
    >
      <span className="min-w-0 flex-1 text-sm leading-snug">
        {title && <span className="block font-semibold">{title}</span>}
        {text}
      </span>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          disabled={action.busy}
          className="uf-press shrink-0 px-3 text-sm font-bold underline underline-offset-4"
        >
          {action.label}
        </button>
      )}
      <button
        type="button"
        onClick={onClose}
        aria-label="Fermer"
        className="grid size-11 shrink-0 place-items-center"
      >
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
