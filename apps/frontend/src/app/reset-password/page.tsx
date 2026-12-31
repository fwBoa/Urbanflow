"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import AuthLayout, { FormError } from "@/components/AuthLayout";
import Field from "@/components/Field";
import { resetPassword } from "@/services/auth";

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}

function ResetPasswordForm() {
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      setError("Le mot de passe doit contenir au moins 8 caractères.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await resetPassword(token, password, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Le changement a échoué. Réessayez.");
    } finally {
      setLoading(false);
    }
  };

  if (!token) {
    return (
      <AuthLayout
        title="Lien incomplet"
        text="Ce lien n'est plus valable. Demandez-en un nouveau, il arrivera par e-mail."
      >
        <Link href="/forgot-password" replace className="uf-cta">
          Demander un nouveau lien
        </Link>
      </AuthLayout>
    );
  }

  if (done) {
    return (
      <AuthLayout title="C'est changé" text="Connectez-vous avec votre nouveau mot de passe.">
        <Link href="/login" replace className="uf-cta">
          Se connecter
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Nouveau mot de passe" text="Choisissez-en un que vous n'utilisez pas ailleurs.">
      <form onSubmit={submit}>
        <FormError message={error} />
        <Field
          id="reset-password"
          label="Nouveau mot de passe"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          enterKeyHint="go"
          hint="8 caractères au moins"
          required
        />
        <button type="submit" className="uf-cta mt-2" disabled={loading}>
          {loading ? "Enregistrement" : "Enregistrer"}
        </button>
      </form>
    </AuthLayout>
  );
}
