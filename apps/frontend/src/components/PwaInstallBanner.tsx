"use client";

import { useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { INSTALL_STEPS, useInstall } from "@/hooks/useInstall";
import { rememberDismissed, wasDismissed } from "@/lib/dismissed";
import { getRecentTrips } from "@/lib/recentPlaces";
import BottomNotice from "./BottomNotice";

const KEY = "urbanflow-pwa-banner-dismissed";
const noSubscription = () => () => {};
/** On ne propose d'installer qu'à quelqu'un qui s'est déjà servi de l'app. */
const worthAsking = () => !wasDismissed(KEY) && getRecentTrips().length > 0;

export default function PwaInstallBanner() {
  const pathname = usePathname();
  const { kind, install } = useInstall();
  const eligible = useSyncExternalStore(noSubscription, worthAsking, () => false);
  const [closed, setClosed] = useState(false);
  if (pathname !== "/" || !eligible || closed || !kind) return null;

  const close = () => {
    rememberDismissed(KEY);
    setClosed(true);
  };
  return (
    <BottomNotice
      title="Installer UrbanFlow"
      text={kind === "prompt" ? "L'app s'ouvre en un geste, même hors ligne." : INSTALL_STEPS[kind]}
      action={
        kind === "prompt" ? { label: "Installer", onClick: () => void install().then(close) } : undefined
      }
      onClose={close}
    />
  );
}
