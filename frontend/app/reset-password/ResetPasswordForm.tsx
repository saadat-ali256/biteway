"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { AuthShell } from "@/components/auth/AuthShell";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { resendOtp, resetPassword } from "@/services/authService";

export function ResetPasswordForm({ email }: { email: string }) {
  const router = useRouter();
  const [resetEmail, setResetEmail] = useState(email);
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const [resendCountdown, setResendCountdown] = useState(0);

  useEffect(() => {
    setResetEmail(email);
    const requestedAt = Number(window.sessionStorage.getItem("biteway-reset-code-requested-at"));
    if (Number.isFinite(requestedAt) && requestedAt > 0) {
      setResendCountdown(Math.max(0, 60 - Math.floor((Date.now() - requestedAt) / 1000)));
    }
  }, [email]);

  useEffect(() => {
    if (resendCountdown <= 0) return;
    const timer = window.setTimeout(() => setResendCountdown((current) => Math.max(0, current - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendCountdown]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      await resetPassword({ email: resetEmail, otp, password });
      setSuccess("Password updated. Taking you to sign in…");
      window.setTimeout(() => router.replace("/login"), 900);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to reset your password.");
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    setError("");
    setSuccess("");
    setBusy(true);
    try {
      await resendOtp({ email: resetEmail, purpose: "password-reset" });
      window.sessionStorage.setItem("biteway-reset-code-requested-at", String(Date.now()));
      setResendCountdown(60);
      setSuccess("If an eligible account exists, a fresh reset code has been sent.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to request another code.");
      setResendCountdown(60);
    } finally {
      setBusy(false);
    }
  }

  return <AuthShell variant="customer" eyebrow="SECURE YOUR ACCOUNT" title="Set a new password" description={resetEmail ? `Enter the reset code sent to ${resetEmail} and choose a new password.` : "Enter your email, reset code and a new password."} footer={<>Need another code? <Link href="/forgot-password">Request a fresh one</Link></>} loading={busy}>
    <form className="auth-form" onSubmit={submit}>
      <label className="auth-field"><span>Email address</span><input type="email" name="email" autoComplete="email" value={resetEmail} readOnly={Boolean(email)} onChange={(event) => setResetEmail(event.target.value)} required /></label>
      <label className="auth-field"><span>Reset code</span><input className="otp-input" name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></label>
      <PasswordInput id="password" label="New password" value={password} onChange={setPassword} autoComplete="new-password" />
      <PasswordStrength password={password} />
      {error && <p className="auth-message error" role="alert">{error}</p>}
      {success && <p className="auth-message success" role="status">{success}</p>}
      <button className="auth-submit" type="submit" disabled={busy || otp.length !== 6}>{busy ? <><BiteWayLoading variant="button" message="Updating password" /> Updating…</> : "Update password"}</button>
      <button className="auth-text-button" type="button" disabled={busy || resendCountdown > 0 || !resetEmail} onClick={resendCode}>
        {resendCountdown > 0 ? `Resend code in 00:${String(resendCountdown).padStart(2, "0")}` : "Resend reset code"}
      </button>
    </form>
  </AuthShell>;
}
