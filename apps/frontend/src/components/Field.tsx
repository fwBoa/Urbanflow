"use client";

import { useId, useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "id"> {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  /** Cible stable pour les tests et les gestionnaires de mots de passe. */
  id?: string;
}

export default function Field({
  label,
  value,
  onChange,
  hint,
  id,
  type = "text",
  ...input
}: FieldProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const [revealed, setRevealed] = useState(false);
  const secret = type === "password";

  return (
    <div className="pb-4">
      <label htmlFor={fieldId} className="block pb-1.5 text-sm text-[var(--color-text-secondary)]">
        {label}
      </label>
      <div className="uf-fields relative rounded-[14px] bg-[var(--color-surface)]">
        <input
          {...input}
          id={fieldId}
          type={secret && revealed ? "text" : type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={hint ? `${fieldId}-hint` : undefined}
          className={`h-[54px] w-full bg-transparent px-4 ${secret ? "pr-14" : ""}`}
        />
        {secret && (
          <button
            type="button"
            onClick={() => setRevealed((r) => !r)}
            aria-pressed={revealed}
            aria-label="Afficher le mot de passe"
            className="absolute right-1 top-1/2 grid size-11 -translate-y-1/2 place-items-center text-[var(--color-text-secondary)]"
          >
            {revealed ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
          </button>
        )}
      </div>
      {hint && (
        <p id={`${fieldId}-hint`} className="pt-1.5 text-[13px] text-[var(--color-text-secondary)]">
          {hint}
        </p>
      )}
    </div>
  );
}
