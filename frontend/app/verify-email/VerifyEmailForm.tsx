"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { AuthShell } from "@/components/auth/AuthShell";
import { useAuth } from "@/components/auth/AuthProvider";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { resendOtp, verifyEmail, verifyRestaurantOwnerEmail, verifyRiderEmail } from "@/services/authService";
import { sanitizeNextPath } from "@/services/authRedirect";

export function VerifyEmailForm({
  email,
  restaurantOwner = false,
  rider = false,
  nextPath
}: {
  email: string;
  restaurantOwner?: boolean;
  rider?: boolean;
  nextPath?: string;
}) {
  const safeNext = sanitizeNextPath(nextPath);
  const router = useRouter();
  const { refresh } = useAuth();
  const [otp, setOtp] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [countdown, setCountdown] = useState(60);

  useEffect(() => {
    const timer = window.setInterval(() => setCountdown((current) => Math.max(0, current - 1)), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const verifiedUser = restaurantOwner
        ? await verifyRestaurantOwnerEmail({ email, otp })
        : rider
          ? await verifyRiderEmail({ email, otp })
          : await verifyEmail({ email, otp });
      const restoredUser = await refresh({ throwOnError: true });
      if (!restoredUser) {
        throw new Error("Email verified, but the session could not be established. Please sign in.");
      }
      if (restoredUser.id !== verifiedUser.id) {
        throw new Error("The restored session does not match the verified account. Please sign in.");
      }
      router.replace(restaurantOwner ? "/restaurant/dashboard" : rider ? "/rider/dashboard" : (safeNext ?? "/"));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to verify your email.");
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError("");
    setMessage("");
    try {
      await resendOtp({ email, purpose: "verification" });
      setMessage("If this address has an unverified account, a fresh code has been sent.");
      setCountdown(60);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to request another code.");
      setCountdown(60);
    }
  }

  return <AuthShell variant={!restaurantOwner && !rider ? "customer" : "workspace"} eyebrow="ONE LAST STEP" title="Check your inbox" description={email ? `Enter the 6-digit code sent to ${email}. It expires in 10 minutes.` : "Enter the 6-digit code sent to your email. It expires in 10 minutes."} footer={<>Wrong email? <Link href="/register">Create your account again</Link></>} loading={busy}>
    <form className="auth-form" onSubmit={submit}>
      <label className="auth-field"><span>Verification code</span><input className="otp-input" name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))} required /></label>
      {error && <p className="auth-message error" role="alert">{error}</p>}
      {message && <p className="auth-message success" role="status">{message}</p>}
      <button className="auth-submit" type="submit" disabled={busy || !email || otp.length !== 6}>{busy ? <><BiteWayLoading variant="button" message="Verifying email" /> Verifying…</> : "Verify email"}</button>
      <button className="auth-text-button" type="button" disabled={countdown > 0} onClick={resend}>{countdown > 0 ? `Resend code in 00:${String(countdown).padStart(2, "0")}` : "Resend code"}</button>
    </form>
  </AuthShell>;
}
