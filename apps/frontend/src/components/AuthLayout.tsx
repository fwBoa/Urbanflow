import type { ReactNode } from "react";
import Image from "next/image";
import AppShell from "@/components/AppShell";

/** Page de compte : un titre, une phrase, un formulaire. */
export default function AuthLayout({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <AppShell title="" showBack>
      <Image
        src="/assets/urbanflow/brand/urbanflow-pictogramme.svg"
        alt=""
        width={52}
        height={52}
        priority
        className="dark:brightness-150"
      />
      <h2 className="pt-5 text-[32px] font-bold leading-tight tracking-[-0.03em]">{title}</h2>
      <p className="pb-7 pt-2 text-[var(--color-text-secondary)]">{text}</p>
      {children}
    </AppShell>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="uf-warn mb-4 px-4 py-3 text-sm font-medium">
      {message}
    </p>
  );
}
