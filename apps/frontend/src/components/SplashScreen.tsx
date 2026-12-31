"use client";

import { useEffect, useRef, useState } from "react";
import { LivingLine, LOGO_LINE, navBarPose } from "@/lib/line";
import { finishOpening, takeOverLogo } from "@/lib/opening";

const HOLD_MS = 90;
const LEAVE_MS = 460;

const isShown = (element: HTMLElement) => {
  const { display, visibility } = getComputedStyle(element);
  return display !== "none" && visibility !== "hidden";
};

/**
 * Ouverture de l'app installée : la ligne du logo se trace, puis devient la
 * barre d'onglets. Le tracé est en CSS pour commencer avant le chargement du
 * code ; si celui-ci tarde, l'écran s'efface tout seul.
 */
export default function SplashScreen() {
  const splashRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<SVGSVGElement>(null);
  const lineRef = useRef<SVGPathElement>(null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    const splash = splashRef.current;
    const logo = logoRef.current;
    const path = lineRef.current;
    if (!splash || !logo || !path || !isShown(splash)) {
      finishOpening(null);
      return;
    }
    splash.dataset.held = "";
    let cancelled = false;

    const leave = async () => {
      await Promise.allSettled(logo.getAnimations({ subtree: true }).map((a) => a.finished));
      await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
      if (cancelled) return;
      const place = logo.getBoundingClientRect();
      finishOpening(place);
      // À la première utilisation, l'écran d'accueil reprend la ligne lui-même.
      if (!document.documentElement.hasAttribute("data-welcome")) {
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const line = new LivingLine(path);
        takeOverLogo(line, place);
        splash.dataset.leaving = "";
        await line.moveTo(navBarPose(), reduced ? 0 : LEAVE_MS);
      }
      if (!cancelled) setGone(true);
    };
    void leave();
    return () => {
      cancelled = true;
    };
  }, []);

  if (gone) return null;
  return (
    <div ref={splashRef} className="uf-splash" aria-hidden="true">
      <svg ref={logoRef} viewBox="0 0 262 264" className="uf-splash-logo">
        <path className="uf-splash-line" pathLength={1} d={LOGO_LINE} />
        <circle className="uf-splash-stop" cx="148.2" cy="216.6" r="10" fill="#5E8C2A" />
        <circle className="uf-splash-stop" cx="180.2" cy="216.5" r="10.5" fill="#D4551F" />
        <circle className="uf-splash-stop" cx="211.8" cy="216.6" r="10" fill="#2E7D9B" />
        <path
          className="uf-splash-pin"
          fill="#5E8C2A"
          fillRule="evenodd"
          d="M198.8 31.3C183 31.3 170.3 44.1 170.3 59.8C170.3 68.8 174.2 75.6 179.8 82.1L198.8 103.8L217.8 82.1C223.4 75.6 227.3 68.8 227.3 59.8C227.3 44.1 214.6 31.3 198.8 31.3ZM198.8 44.6A14.4 14.4 0 1 0 198.8 73.4A14.4 14.4 0 0 0 198.8 44.6Z"
        />
      </svg>
      <svg className="absolute inset-0 size-full">
        <path ref={lineRef} className="uf-living-line" />
      </svg>
    </div>
  );
}
