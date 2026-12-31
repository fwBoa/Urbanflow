"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import AuthLayout, { FormError } from "@/components/AuthLayout";
import Field from "@/components/Field";
import { forgotPassword } from "@/services/auth";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "L'envoi a échoué. Réessayez.");
    } finally {
      setLoading(false);
    }
  };

  if (sent) {
    return (
      <AuthLayout
        title="Regardez vos e-mails"
        text={`Si un compte existe pour ${email.trim()}, un lien vient d'y être envoyé. Pensez aux courriers indésirables.`}
      >
        <Link href="/login" replace className="uf-cta">
          Retour à la connexion
        </Link>
        <button type="button" className="uf-cta-quiet mt-2.5" onClick={() => setSent(false)}>
          Corriger l&apos;adresse
        </button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Mot de passe oublié"
      text="Indiquez votre adresse, vous recevrez un lien pour en choisir un nouveau."
    >
      <form onSubmit={submit}>
        <FormError message={error} />
        <Field
          id="forgot-email"
          label="Adresse e-mail"
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="email"
          autoCapitalize="none"
          enterKeyHint="send"
          required
        />
        <button type="submit" className="uf-cta" disabled={loading}>
          {loading ? "Envoi en cours" : "Envoyer le lien"}
        </button>
      </form>
    </AuthLayout>
  );
}
