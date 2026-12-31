"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import AuthLayout, { FormError } from "@/components/AuthLayout";
import Field from "@/components/Field";
import { useAuth } from "@/contexts/AuthContext";
import { safeRedirect } from "@/lib/redirect";

const MIN_PASSWORD = 8;

export default function RegisterPage() {
  return (
    <Suspense>
      <RegisterForm />
    </Suspense>
  );
}

function RegisterForm() {
  const { register } = useAuth();
  const router = useRouter();
  const redirect = useSearchParams().get("redirect");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = MIN_PASSWORD - password.length;
  const suffix = redirect ? `?redirect=${encodeURIComponent(redirect)}` : "";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (missing > 0) {
      setError(`Le mot de passe doit contenir au moins ${MIN_PASSWORD} caractères.`);
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await register(email.trim(), password, name.trim() || undefined);
      router.replace(safeRedirect(redirect));
    } catch (err) {
      setError(err instanceof Error ? err.message : "L'inscription a échoué. Réessayez.");
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Créer un compte"
      text="Vos trajets et vos lignes vous suivent sur tous vos appareils."
    >
      <form onSubmit={submit}>
        <FormError message={error} />
        <Field
          id="register-name"
          label="Prénom (facultatif)"
          value={name}
          onChange={setName}
          autoComplete="given-name"
          enterKeyHint="next"
          maxLength={50}
        />
        <Field
          id="register-email"
          label="Adresse e-mail"
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="email"
          autoCapitalize="none"
          enterKeyHint="next"
          required
        />
        {/* L'œil permet de relire : inutile de demander deux fois la même saisie. */}
        <Field
          id="register-password"
          label="Mot de passe"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          enterKeyHint="go"
          hint={
            password.length === 0
              ? `${MIN_PASSWORD} caractères au moins`
              : missing > 0
                ? `Encore ${missing} caractère${missing > 1 ? "s" : ""}`
                : "Longueur suffisante"
          }
          required
        />
        <button type="submit" className="uf-cta mt-2" disabled={loading}>
          {loading ? "Création en cours" : "Créer mon compte"}
        </button>
      </form>
      <Link href={`/login${suffix}`} replace className="uf-cta-quiet mt-2.5">
        J&apos;ai déjà un compte
      </Link>
      <p className="pt-5 text-[13px] text-[var(--color-text-secondary)]">
        En créant un compte, vous acceptez notre{" "}
        <Link href="/privacy" className="underline">
          politique de confidentialité
        </Link>
        .
      </p>
    </AuthLayout>
  );
}
