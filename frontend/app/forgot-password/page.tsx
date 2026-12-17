"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { AuthShell } from "@/components/auth/AuthShell";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { requestPasswordReset } from "@/services/authService";

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await requestPasswordReset(email);
      window.sessionStorage.setItem("biteway-reset-code-requested-at", String(Date.now()));
      router.push(`/reset-password?email=${encodeURIComponent(email.trim().toLowerCase())}`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to request a reset code.");
    } finally {
      setBusy(false);
    }
  }

  return <AuthShell variant="customer" eyebrow="A FRESH START" title="Forgot password?" description="Enter your email and we’ll send a one-time reset code if an eligible account exists." footer={<>Remembered it? <Link href="/login">Back to sign in</Link></>} loading={busy}>
    <form className="auth-form" onSubmit={submit}>
      <label className="auth-field"><span>Email address</span><input type="email" name="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
      {error && <p className="auth-message error" role="alert">{error}</p>}
      <button className="auth-submit" type="submit" disabled={busy}>{busy ? <><BiteWayLoading variant="button" message="Sending reset code" /> Sending…</> : "Send reset code"}</button>
    </form>
  </AuthShell>;
}
