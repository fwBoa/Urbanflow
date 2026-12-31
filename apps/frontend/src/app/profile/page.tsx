"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Accessibility,
  Bell,
  Check,
  ChevronRight,
  Contrast,
  Download,
  Flag,
  Heart,
  Leaf,
  Lock,
  LogOut,
  Medal,
  Moon,
  Route,
  Smartphone,
  UserRoundCog,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import AppShell from "@/components/AppShell";
import MilestoneLine, { MILESTONES } from "@/components/MilestoneLine";
import Sheet from "@/components/Sheet";
import Switch from "@/components/Switch";
import { useAuth } from "@/contexts/AuthContext";
import { useDarkMode } from "@/hooks/useDarkMode";
import { INSTALL_STEPS, useInstall } from "@/hooks/useInstall";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { readVoice, saveVoice } from "@/lib/voice";
import { setNotificationsPreference, updateProfile, type AuthUser } from "@/services/auth";
import {
  fetchStats,
  getBadges,
  getPreferences,
  savePreferences,
  type Badge,
  type UserStats,
} from "@/services/favorites";

/** Émissions d'une voiture par kilomètre, facteur ADEME. */
const CAR_CO2_PER_KM = 170;

export default function ProfilePage() {
  const { user, loading } = useAuth();
  return (
    <AppShell title="Profil">
      {/* Réglages et capacités n'existent que dans le navigateur : on attend la
          session, sinon la page reçue ne correspond pas à la page affichée. */}
      {loading ? (
        <div role="status" aria-label="Chargement du profil" className="space-y-7 py-2">
          <span className="block h-8 w-2/5 rounded-full bg-[var(--color-surface)]" />
          <span className="block h-4 w-3/5 rounded-full bg-[var(--color-surface)]" />
        </div>
      ) : (
        <>
          {user ? <Progress name={user.displayName} /> : <Invitation />}
          <Settings key={user?.id ?? "anonymous"} user={user} />
        </>
      )}
    </AppShell>
  );
}

function Invitation() {
  return (
    <section className="pb-6">
      <h2 className="text-[27px] font-bold leading-tight tracking-tight">
        Vos trajets sur tous vos appareils
      </h2>
      <p className="pb-5 pt-2 text-[var(--color-text-secondary)]">
        Un compte garde vos favoris et vous prévient quand vos lignes sont perturbées.
      </p>
      <Link href="/login?redirect=/profile" className="uf-cta">
        Se connecter
      </Link>
      <Link href="/register?redirect=/profile" className="uf-cta-quiet mt-2.5">
        Créer un compte
      </Link>
    </section>
  );
}

function formatCo2(grams: number): { value: string; unit: string } {
  return grams >= 1000
    ? {
        value: (grams / 1000).toLocaleString("fr-FR", { maximumFractionDigits: grams < 10_000 ? 1 : 0 }),
        unit: "kg",
      }
    : { value: String(Math.round(grams)), unit: "g" };
}

/** Ce que les trajets terminés ont apporté, et le prochain palier. */
function Progress({ name }: { name: string | null }) {
  const [stats, setStats] = useState<UserStats | null>(null);
  const [badges, setBadges] = useState<Badge[]>([]);
  const [failed, setFailed] = useState(false);
  const [listOpen, setListOpen] = useState(false);

  useEffect(() => {
    let active = true;
    // Le serveur signale une seule fois les paliers jamais vus.
    Promise.all([fetchStats(), getBadges(true)]).then(
      ([loadedStats, loadedBadges]) => {
        if (!active) return;
        setStats(loadedStats);
        setBadges(loadedBadges);
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, []);

  const trips = stats?.totalTrips ?? 0;
  const next = MILESTONES.find((step) => trips < step);
  const fresh = badges.filter((b) => b.newlyUnlocked);
  const co2 = formatCo2(stats?.co2Saved ?? 0);
  const km = Math.round((stats?.co2Saved ?? 0) / CAR_CO2_PER_KM);

  return (
    <section className="pb-4">
      <h2 className="truncate text-[32px] font-bold leading-tight tracking-[-0.03em]">
        {name || "Votre compte"}
      </h2>
      {failed ? (
        <p role="status" className="pt-1 text-[var(--color-text-secondary)]">
          Vos trajets n&apos;ont pas pu être chargés.
        </p>
      ) : (
        <>
          <p className="min-h-6 pt-1 text-[var(--color-text-secondary)]">
            {stats &&
              (trips === 0
                ? "Terminez un trajet avec le guidage pour le compter ici."
                : `${trips} trajet${trips > 1 ? "s" : ""} terminé${trips > 1 ? "s" : ""}`)}
          </p>

          {fresh.length > 0 && (
            <p role="status" className="mt-4 rounded-[14px] bg-[var(--color-surface)] px-4 py-3 font-semibold">
              {fresh.length > 1 ? "Nouveaux paliers" : "Nouveau palier"} :{" "}
              {fresh.map((b) => b.label).join(", ")}
            </p>
          )}

          {stats && stats.co2Saved > 0 && (
            <p className="flex items-end gap-3 pt-5">
              <span className="text-[56px] font-bold leading-[0.9] tracking-[-0.06em] text-[var(--color-eco-green)]">
                {co2.value}
                <span className="pl-1 text-[28px] tracking-[-0.03em]">{co2.unit}</span>
              </span>
              <span className="text-[15px] leading-snug text-[var(--color-text-secondary)]">
                de CO₂ évités
                <br />
                {km > 0 ? `soit ${km} km en voiture` : "par rapport à la voiture"}
              </span>
            </p>
          )}

          {stats && (
            <>
              <h3 className="pt-7 font-bold tracking-tight">
                {next === undefined
                  ? "Tous les paliers sont atteints"
                  : next === 1
                    ? "Premier palier : 1 trajet"
                    : `Prochain palier : ${next} trajets`}
              </h3>
              <MilestoneLine trips={trips} />
              <button
                type="button"
                onClick={() => setListOpen(true)}
                className="text-sm font-semibold text-[var(--color-primary)]"
              >
                Voir les {badges.length} succès
              </button>
            </>
          )}
        </>
      )}

      <Sheet
        open={listOpen}
        title="Succès"
        subtitle={`${badges.filter((b) => b.unlocked).length} sur ${badges.length}`}
        onClose={() => setListOpen(false)}
      >
        <ul>
          {badges.map((badge) => (
            <AchievementRow key={badge.key} badge={badge} />
          ))}
        </ul>
      </Sheet>
    </section>
  );
}

const BADGE_ICONS: Record<string, LucideIcon> = {
  first_trip: Flag,
  explorer: Route,
  regular: Route,
  eco_warrior: Leaf,
  carbon_neutral: Leaf,
  velib_fan: Heart,
};

function AchievementRow({ badge }: { badge: Badge }) {
  const Icon = BADGE_ICONS[badge.key] ?? Medal;
  return (
    <li className="uf-row">
      <span
        aria-hidden="true"
        className={`grid size-10 shrink-0 place-items-center rounded-full ${
          badge.unlocked
            ? "bg-[var(--uf-cta)] text-[var(--uf-on-cta)]"
            : "bg-[var(--color-surface)] text-[var(--color-text-secondary)]"
        }`}
      >
        <Icon size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{badge.label}</span>
        <span className="block text-[13px] text-[var(--color-text-secondary)]">{badge.description}</span>
      </span>
      {badge.unlocked ? (
        <Check size={19} role="img" aria-label="Obtenu" className="text-[var(--color-eco-green)]" />
      ) : (
        <Lock size={17} role="img" aria-label="À débloquer" className="text-[var(--color-text-secondary)]" />
      )}
    </li>
  );
}

function Settings({ user }: { user: AuthUser | null }) {
  const router = useRouter();
  const { logout, refreshProfile } = useAuth();
  const { isDark, toggleDarkMode } = useDarkMode();
  const { kind: installKind, install } = useInstall();
  const push = usePushNotifications();
  const [prefs, setPrefs] = useState(getPreferences);
  const [mode, setMode] = useState(
    user ? (user.preferredMode === "eco" ? "eco" : "fast") : prefs.defaultMode,
  );
  const [stepFree, setStepFree] = useState(user?.accessibilityNeeds ?? prefs.stepFree ?? false);
  const [alerts, setAlerts] = useState(user?.notificationsEnabled ?? true);
  const [voice, setVoice] = useState(readVoice);
  const [sheet, setSheet] = useState<"logout" | "install" | null>(null);
  const [failed, setFailed] = useState(false);

  /** Applique tout de suite, et revient en arrière si le compte refuse. */
  const sync = (save: () => Promise<unknown>, revert: () => void) => {
    if (!user) return;
    setFailed(false);
    save().then(refreshProfile, () => {
      revert();
      setFailed(true);
    });
  };

  const chooseMode = (value: "fast" | "eco") => {
    const previous = mode;
    setMode(value);
    savePreferences({ defaultMode: value });
    sync(
      () => updateProfile({ preferredMode: value === "eco" ? "eco" : "rapide" }),
      () => {
        setMode(previous);
        savePreferences({ defaultMode: previous });
      },
    );
  };

  const toggleStepFree = () => {
    setStepFree(!stepFree);
    savePreferences({ stepFree: !stepFree });
    sync(
      () => updateProfile({ accessibilityNeeds: !stepFree }),
      () => {
        setStepFree(stepFree);
        savePreferences({ stepFree });
      },
    );
  };

  const toggleAlerts = () => {
    setAlerts(!alerts);
    sync(
      () => setNotificationsPreference(!alerts),
      () => setAlerts(alerts),
    );
  };

  const toggleContrast = () => {
    const enabled = !prefs.accessibility;
    setPrefs(savePreferences({ accessibility: enabled }));
    document.documentElement.toggleAttribute("data-accessibility", enabled);
    if (enabled) document.documentElement.setAttribute("data-accessibility", "true");
  };

  const togglePush = () => {
    setFailed(false);
    void (push.subscribed ? push.unsubscribe() : push.subscribe()).catch(() => setFailed(true));
  };

  return (
    <>
      {failed && (
        <p role="alert" className="uf-warn mb-2 px-4 py-3 text-sm font-medium">
          Le réglage n&apos;a pas été enregistré. Réessayez.
        </p>
      )}
      <div className="border-t border-[var(--color-border)]">
        {user && <RowLink href="/favorites" icon={Heart} label="Favoris et historique" />}
        {user && (
          <Switch checked={alerts} onChange={toggleAlerts} icon={<Bell size={21} strokeWidth={1.9} />}>
            Alertes sur mes lignes
          </Switch>
        )}
        {user && alerts && push.supported && (
          <Switch
            checked={push.subscribed}
            onChange={togglePush}
            disabled={push.loading || push.permission === "denied"}
            icon={<Smartphone size={21} strokeWidth={1.9} />}
            hint={
              push.permission === "denied"
                ? "Bloquées dans les réglages du navigateur"
                : "Même quand l'app est fermée"
            }
          >
            Prévenir sur cet appareil
          </Switch>
        )}
        <Switch
          checked={voice}
          onChange={() => {
            saveVoice(!voice);
            setVoice(!voice);
          }}
          icon={<Volume2 size={21} strokeWidth={1.9} />}
        >
          Guidage vocal
        </Switch>
        <div role="group" aria-labelledby="mode-label" className="uf-row flex-wrap">
          <Route size={21} strokeWidth={1.9} aria-hidden="true" className="shrink-0" />
          <span id="mode-label" className="min-w-0 flex-1 font-medium">
            Montrer d&apos;abord
          </span>
          <span className="flex gap-1.5">
            {(["fast", "eco"] as const).map((value) => (
              <button
                key={value}
                type="button"
                className="uf-chip !px-3"
                aria-pressed={mode === value}
                onClick={() => chooseMode(value)}
              >
                {value === "fast" ? "Le plus rapide" : "Moins de CO₂"}
              </button>
            ))}
          </span>
        </div>
        <Switch
          checked={stepFree}
          onChange={toggleStepFree}
          icon={<Accessibility size={21} strokeWidth={1.9} />}
          hint="Seulement des trajets accessibles en fauteuil"
        >
          Sans escaliers
        </Switch>
        <Switch
          checked={prefs.accessibility}
          onChange={toggleContrast}
          icon={<Contrast size={21} strokeWidth={1.9} />}
          hint="Et moins d'animations"
        >
          Contraste renforcé
        </Switch>
        <Switch checked={isDark} onChange={toggleDarkMode} icon={<Moon size={21} strokeWidth={1.9} />}>
          Mode sombre
        </Switch>
        {installKind && (
          <RowButton
            icon={Download}
            label="Installer l'application"
            onClick={() => (installKind === "prompt" ? void install() : setSheet("install"))}
          />
        )}
        <RowLink href="/profile/account" icon={UserRoundCog} label="Compte et données" />
        {user && <RowButton icon={LogOut} label="Se déconnecter" onClick={() => setSheet("logout")} />}
      </div>

      <Sheet open={sheet === "install"} title="Installer l'application" onClose={() => setSheet(null)}>
        <p className="pb-6 text-[var(--color-text-secondary)]">
          {installKind && installKind !== "prompt" && INSTALL_STEPS[installKind]}
        </p>
        <button type="button" className="uf-cta" onClick={() => setSheet(null)}>
          Compris
        </button>
      </Sheet>

      <Sheet
        open={sheet === "logout"}
        title="Se déconnecter ?"
        subtitle="Vos recherches récentes et vos adresses Maison et Travail quitteront cet appareil. Vos favoris restent sur votre compte."
        onClose={() => setSheet(null)}
      >
        <div className="space-y-2.5">
          <button
            type="button"
            className="uf-cta"
            onClick={() => {
              setSheet(null);
              logout();
              router.push("/");
            }}
          >
            Se déconnecter
          </button>
          <button type="button" className="uf-cta-quiet" onClick={() => setSheet(null)}>
            Rester connecté
          </button>
        </div>
      </Sheet>
    </>
  );
}

function RowLink({ href, icon: Icon, label }: { href: string; icon: LucideIcon; label: string }) {
  return (
    <Link href={href} className="uf-row">
      <Icon size={21} strokeWidth={1.9} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 flex-1 font-medium">{label}</span>
      <ChevronRight size={18} aria-hidden="true" />
    </Link>
  );
}

function RowButton({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="uf-row">
      <Icon size={21} strokeWidth={1.9} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 flex-1 font-medium">{label}</span>
    </button>
  );
}
