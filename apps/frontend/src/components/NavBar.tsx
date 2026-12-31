"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { Map, Route, TriangleAlert, UserRound, type LucideIcon } from "lucide-react";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";

interface Tab {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Pages rattachées à l'onglet, où la barre reste visible. */
  paths: string[];
}

const tabs: Tab[] = [
  { href: "/", label: "Trajet", icon: Route, paths: ["/", "/favorites", "/notifications"] },
  { href: "/around", label: "Autour", icon: Map, paths: ["/around"] },
  { href: "/alerts", label: "Trafic", icon: TriangleAlert, paths: ["/alerts"] },
  { href: "/profile", label: "Profil", icon: UserRound, paths: ["/profile", "/profile/account"] },
];

/**
 * Barre d'onglets, montée une seule fois dans la mise en page : le repère
 * glisse d'une station à l'autre au lieu de réapparaître à chaque page.
 * Elle s'efface pendant une recherche ou un trajet, pour libérer l'écran.
 */
export default function NavBar() {
  const pathname = usePathname();
  const reducedMotion = usePrefersReducedMotion();
  const activeIndex = tabs.findIndex((tab) => tab.paths.includes(pathname));
  const visible = activeIndex >= 0;

  return (
    <nav
      aria-label="Navigation principale"
      inert={!visible}
      data-visible={visible}
      className="uf-navbar fixed inset-x-0 bottom-0 z-50 bg-background pb-[env(safe-area-inset-bottom,0px)]"
    >
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] bg-[var(--color-border)]" />
      <div className="relative mx-auto flex h-[68px] max-w-lg">
        {visible && (
          <motion.span
            aria-hidden="true"
            className="absolute left-0 top-0 w-1/4"
            initial={false}
            animate={{ x: `${activeIndex * 100}%` }}
            transition={
              reducedMotion ? { duration: 0 } : { type: "spring", bounce: 0.2, duration: 0.45 }
            }
          >
            <span className="absolute left-1/2 top-[-6px] block size-[15px] -translate-x-1/2 rounded-full border-4 border-[var(--color-primary)] bg-background" />
          </motion.span>
        )}
        {tabs.map(({ href, label, icon: Icon }, i) => (
          <Link
            key={href}
            href={href}
            aria-current={i === activeIndex ? "page" : undefined}
            className={`uf-press flex flex-1 flex-col items-center justify-center gap-1 pt-2 text-xs font-medium ${
              i === activeIndex
                ? "text-[var(--uf-cta)]"
                : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            <Icon size={23} strokeWidth={1.9} aria-hidden="true" />
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
