import type { ReactNode } from "react";

interface SwitchProps {
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
  /** Ce que le réglage change, quand son nom ne suffit pas. */
  hint?: string;
  icon?: ReactNode;
  disabled?: boolean;
}

/** Réglage oui/non : toute la rangée bascule. */
export default function Switch({ checked, onChange, children, hint, icon, disabled }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className="uf-row disabled:opacity-60"
    >
      {icon && (
        <span className="shrink-0" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{children}</span>
        {hint && <span className="block text-[13px] text-[var(--color-text-secondary)]">{hint}</span>}
      </span>
      <span
        aria-hidden="true"
        className={`flex h-[31px] w-[51px] shrink-0 items-center rounded-full p-[3px] transition-colors duration-200 ${
          checked ? "bg-[var(--color-primary)]" : "bg-[var(--color-border)]"
        }`}
      >
        <span
          className={`size-[25px] rounded-full bg-white shadow-[0_1px_4px_rgb(0_0_0/0.25)] transition-transform duration-200 ease-[var(--uf-ease)] ${
            checked ? "translate-x-5" : ""
          }`}
        />
      </span>
    </button>
  );
}
