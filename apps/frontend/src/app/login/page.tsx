"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import AuthLayout, { FormError } from "@/components/AuthLayout";
import Field from "@/components/Field";
import { useAuth } from "@/contexts/AuthContext";
import { safeRedirect } from "@/lib/redirect";

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const { login } = useAuth();
  const router = useRouter();
  const redirect = useSearchParams().get("redirect");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const suffix = redirect ? `?redirect=${encodeURIComponent(redirect)}` : "";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email.trim(), password);
      router.replace(safeRedirect(redirect));
    } catch (err) {
      setError(err instanceof Error ? err.message : "La connexion a échoué. Réessayez.");
      setLoading(false);
    }
  };

  return (
    <AuthLayout title="Bon retour" text="Connectez-vous pour retrouver vos trajets et vos lignes.">
      <form onSubmit={submit}>
        <FormError message={error} />
        <Field
          id="login-email"
          label="Adresse e-mail"
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="email"
          autoCapitalize="none"
          enterKeyHint="next"
          required
        />
        <Field
          id="login-password"
          label="Mot de passe"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          enterKeyHint="go"
          required
        />
        <Link
          href="/forgot-password"
          className="mb-4 inline-flex items-center font-semibold text-[var(--color-primary)]"
        >
          Mot de passe oublié ?
        </Link>
        <button type="submit" className="uf-cta" disabled={loading}>
          {loading ? "Connexion en cours" : "Se connecter"}
        </button>
      </form>
      <Link href={`/register${suffix}`} replace className="uf-cta-quiet mt-2.5">
        Créer un compte
      </Link>
    </AuthLayout>
  );
}
