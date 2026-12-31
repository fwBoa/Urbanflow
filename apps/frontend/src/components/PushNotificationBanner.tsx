"use client";

import { useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { isStandalone } from "@/hooks/useInstall";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { rememberDismissed, wasDismissed } from "@/lib/dismissed";
import BottomNotice from "./BottomNotice";

const KEY = "urbanflow-push-banner-dismissed";
const noSubscription = () => () => {};
/** iOS n'accepte les notifications que dans l'app installée. */
const worthAsking = () => isStandalone() && !wasDismissed(KEY);

/** Propose les alertes une fois l'app installée. Sans compte, aucune ligne à suivre. */
export default function PushNotificationBanner() {
  const pathname = usePathname();
  const { isAuthenticated } = useAuth();
  const eligible = useSyncExternalStore(noSubscription, worthAsking, () => false);
  const { supported, permission, loading, error, subscribe } = usePushNotifications();
  const [closed, setClosed] = useState(false);
  if (pathname !== "/" || !isAuthenticated || !eligible || closed) return null;
  if (!supported || permission !== "default") return null;

  const close = () => {
    rememberDismissed(KEY);
    setClosed(true);
  };
  return (
    <BottomNotice
      title="Être prévenu des perturbations"
      text={error ? "L'activation a échoué. Réessayez." : "Seulement sur les lignes que vous suivez."}
      action={{
        label: loading ? "Activation" : "Activer",
        busy: loading,
        // L'échec reste affiché par `error` ; un refus ferme l'invitation.
        onClick: () => void subscribe().then(close, () => {}),
      }}
      onClose={close}
    />
  );
}
