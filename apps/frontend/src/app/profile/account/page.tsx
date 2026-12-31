"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import AppShell from "@/components/AppShell";
import { FormError } from "@/components/AuthLayout";
import Field from "@/components/Field";
import Sheet from "@/components/Sheet";
import Switch from "@/components/Switch";
import { useAuth } from "@/contexts/AuthContext";
import { hasGeolocConsent, saveGeolocConsent, subscribeToConsent } from "@/lib/consent";
import { forgetRecentTrips } from "@/lib/recentPlaces";
import { changePassword, deleteAccount, exportMyData, updateProfile } from "@/services/auth";
import { clearHistory } from "@/services/favorites";
import { forgetOfflineData } from "@/services/offlineDb";

type Panel = "name" | "password" | "history" | "delete";

export default function AccountPage() {
  const router = useRouter();
  const { user, refreshProfile, logout } = useAuth();
  const geoloc = useSyncExternalStore(subscribeToConsent, hasGeolocConsent, () => false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [message, setMessage] = useState<{ text: string; failed?: boolean } | null>(null);

  const done = (text: string) => {
    setPanel(null);
    setMessage({ text });
  };

  const download = async () => {
    try {
      const url = URL.createObjectURL(await exportMyData());
      const link = document.createElement("a");
      link.href = url;
      link.download = "urbanflow-mes-donnees.json";
      link.click();
      URL.revokeObjectURL(url);
      setMessage({ text: "Vos données sont téléchargées." });
    } catch {
      setMessage({ text: "Le téléchargement a échoué. Réessayez.", failed: true });
    }
  };

  return (
    <AppShell title="Compte et données" showBack>
      {message && (
        <p
          role={message.failed ? "alert" : "status"}
          className={`mb-4 px-4 py-3 text-sm font-medium ${
            message.failed ? "uf-warn" : "rounded-[14px] bg-[var(--color-surface)]"
          }`}
        >
          {message.text}
        </p>
      )}

      {user && (
        <section className="pb-7">
          <h2 className="font-bold tracking-tight">Compte</h2>
          <Row label="Prénom" value={user.displayName ?? ""} onClick={() => setPanel("name")} />
          <Row label="Adresse e-mail" value={user.email} />
          <Row label="Changer le mot de passe" onClick={() => setPanel("password")} />
          {user.role === "admin" && <Row label="Administration" href="/admin" />}
        </section>
      )}

      <section>
        <h2 className="font-bold tracking-tight">Données</h2>
        <Switch
          checked={geoloc}
          onChange={() => saveGeolocConsent(!geoloc, Boolean(user))}
          hint="Arrêts proches et guidage, jamais enregistrée"
        >
          Utiliser ma position
        </Switch>
        <Row label={user ? "Effacer l'historique" : "Effacer les recherches récentes"} onClick={() => setPanel("history")} />
        {user && <Row label="Télécharger mes données" onClick={() => void download()} />}
        <Row label="Confidentialité" href="/privacy" />
        <Row label="Mentions légales" href="/legal" />
        {user && (
          <button
            type="button"
            onClick={() => setPanel("delete")}
            className="uf-row font-medium text-[var(--color-favorite-red)]"
          >
            Supprimer mon compte
          </button>
        )}
      </section>

      <Sheet open={panel === "name"} title="Votre prénom" onClose={() => setPanel(null)}>
        <NameForm
          initial={user?.displayName ?? ""}
          onSave={async (displayName) => {
            await updateProfile({ displayName });
            await refreshProfile();
            done("Prénom enregistré.");
          }}
        />
      </Sheet>
      <Sheet open={panel === "password"} title="Changer le mot de passe" onClose={() => setPanel(null)}>
        <PasswordForm email={user?.email ?? ""} onDone={() => done("Mot de passe changé.")} />
      </Sheet>
      <Sheet
        open={panel === "history"}
        title={user ? "Effacer l'historique ?" : "Effacer les recherches ?"}
        subtitle={user ? "Vos favoris et vos succès ne changent pas." : undefined}
        onClose={() => setPanel(null)}
      >
        <Confirm
          label="Effacer"
          busyLabel="Effacement en cours"
          failure="Rien n'a été effacé. Réessayez."
          onCancel={() => setPanel(null)}
          onConfirm={async () => {
            if (user) await clearHistory();
            forgetRecentTrips();
            await forgetOfflineData();
            done(user ? "Historique effacé." : "Recherches effacées.");
          }}
        />
      </Sheet>
      <Sheet
        open={panel === "delete"}
        title="Supprimer votre compte ?"
        subtitle="Vous serez déconnecté tout de suite. Favoris, trajets et succès seront effacés sous 30 jours, sans retour possible."
        onClose={() => setPanel(null)}
      >
        <Confirm
          label="Supprimer mon compte"
          busyLabel="Suppression en cours"
          failure="La suppression a échoué. Réessayez."
          danger
          onCancel={() => setPanel(null)}
          onConfirm={async () => {
            await deleteAccount();
            logout();
            router.push("/");
          }}
        />
      </Sheet>
    </AppShell>
  );
}

function Row({
  label,
  value,
  href,
  onClick,
}: {
  label: string;
  value?: string;
  href?: string;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span className="shrink-0 font-medium">{label}</span>
      <span className="min-w-0 flex-1 truncate text-right text-[var(--color-text-secondary)]">{value}</span>
      {(href || onClick) && <ChevronRight size={18} aria-hidden="true" className="shrink-0" />}
    </>
  );
  if (href) {
    return (
      <Link href={href} className="uf-row">
        {content}
      </Link>
    );
  }
  return onClick ? (
    <button type="button" onClick={onClick} className="uf-row">
      {content}
    </button>
  ) : (
    <div className="uf-row">{content}</div>
  );
}

function NameForm({ initial, onSave }: { initial: string; onSave: (name: string) => Promise<void> }) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave(name.trim());
    } catch {
      setError("Le prénom n'a pas été enregistré. Réessayez.");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <FormError message={error} />
      <Field
        id="account-name"
        label="Prénom"
        value={name}
        onChange={setName}
        autoComplete="given-name"
        enterKeyHint="done"
        maxLength={50}
        required
      />
      <button type="submit" className="uf-cta" disabled={busy || !name.trim()}>
        {busy ? "Enregistrement" : "Enregistrer"}
      </button>
    </form>
  );
}

function PasswordForm({ email, onDone }: { email: string; onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 8) {
      setError("Le nouveau mot de passe doit contenir au moins 8 caractères.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next, next);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Le changement a échoué. Réessayez.");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <FormError message={error} />
      {/* Rattache le nouveau mot de passe au bon compte dans le trousseau. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <Field
        id="currentPassword"
        label="Mot de passe actuel"
        type="password"
        value={current}
        onChange={setCurrent}
        autoComplete="current-password"
        enterKeyHint="next"
        required
      />
      <Field
        id="newPassword"
        label="Nouveau mot de passe"
        type="password"
        value={next}
        onChange={setNext}
        autoComplete="new-password"
        enterKeyHint="done"
        hint="8 caractères au moins"
        required
      />
      <button type="submit" className="uf-cta mt-2" disabled={busy}>
        {busy ? "Enregistrement" : "Changer le mot de passe"}
      </button>
    </form>
  );
}

function Confirm({
  label,
  busyLabel,
  failure,
  danger,
  onConfirm,
  onCancel,
}: {
  label: string;
  busyLabel: string;
  failure: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const confirm = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await onConfirm();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5">
      {failed && <FormError message={failure} />}
      <button
        type="button"
        className={`uf-cta ${danger ? "!bg-[#C22B2B] !text-white" : ""}`}
        disabled={busy}
        onClick={() => void confirm()}
      >
        {busy ? busyLabel : label}
      </button>
      <button type="button" className="uf-cta-quiet" onClick={onCancel}>
        Annuler
      </button>
    </div>
  );
}
