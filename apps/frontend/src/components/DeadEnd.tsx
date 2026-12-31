import type { ReactNode } from "react";

interface DeadEndProps {
  title: string;
  text: string;
  /** `alert` pour une panne, `status` pour un simple constat. */
  role?: "alert" | "status";
  heading?: "h1" | "h2";
  children?: ReactNode;
}

/** Impasse expliquée : la ligne s'interrompt, puis une action permet de repartir. */
export default function DeadEnd({
  title,
  text,
  role = "status",
  heading: Heading = "h2",
  children,
}: DeadEndProps) {
  return (
    <div role={role} className="pt-8">
      <svg viewBox="0 0 350 60" className="block w-full" aria-hidden="true">
        <g strokeWidth="10" strokeLinecap="round">
          <path d="M22 30H136" stroke="var(--color-primary)" />
          <path d="M168 30H328" stroke="var(--color-border)" strokeDasharray=".1 20" />
        </g>
        <g fill="var(--color-background)" strokeWidth="6">
          <circle cx="22" cy="30" r="11" stroke="var(--color-text-primary)" />
          <circle cx="328" cy="30" r="11" stroke="var(--color-border)" />
        </g>
      </svg>
      <Heading className="mt-6 text-[27px] font-bold leading-tight tracking-tight">{title}</Heading>
      <p className="mb-7 mt-2 text-[var(--color-text-secondary)]">{text}</p>
      <div className="space-y-2.5">{children}</div>
    </div>
  );
}
