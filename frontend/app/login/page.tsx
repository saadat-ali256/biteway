"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useEffect, useState } from "react";
import { AuthShell } from "@/components/auth/AuthShell";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { useAuth } from "@/components/auth/AuthProvider";
import { login } from "@/services/authService";
import { loginDestinationForRole, sanitizeNextPath } from "@/services/authRedirect";
import "./login.css";

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthShell
          variant="customer"
          eyebrow="BITEWAY"
          title="Welcome Back!"
          description="Login to your BiteWay account."
          footer={<Link href="/register">Create an account</Link>}
          loading
          loginMascot
        >
          <BiteWayLoading variant="inline" />
        </AuthShell>
      }
    >
      <UnifiedLoginForm />
    </Suspense>
  );
}

function UnifiedLoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: sessionLoading, refresh } = useAuth();
  const safeNext = sanitizeNextPath(searchParams.get("next"));

  const [emailOrPhone, setEmailOrPhone] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("email") && !url.searchParams.has("password")) return;
    url.searchParams.delete("email");
    url.searchParams.delete("password");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    setError("Credentials in the URL are ignored. Enter them below to sign in.");
  }, []);

  useEffect(() => {
    if (!sessionLoading && user) {
      router.replace(loginDestinationForRole(user.role, safeNext));
    }
  }, [sessionLoading, user, router, safeNext]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const signedInUser = await login({
        emailOrPhone: emailOrPhone.trim(),
        password,
        rememberMe
      });
      const restoredUser = await refresh({ throwOnError: true });
      if (!restoredUser) {
        throw new Error("Sign-in succeeded, but the session could not be established. Please try again.");
      }
      if (restoredUser.id !== signedInUser.id) {
        throw new Error("The restored session does not match the account that signed in. Please try again.");
      }
      router.replace(loginDestinationForRole(restoredUser.role, safeNext));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to sign in.");
    } finally {
      setBusy(false);
    }
  }

  const nextQueryOnly = safeNext ? `?next=${encodeURIComponent(safeNext)}` : "";

  return (
    <AuthShell
      variant="customer"
      eyebrow="BITEWAY"
      title="Welcome Back!"
      description="Login to your BiteWay account."
      footer={<>New to BiteWay? <Link href={`/register${nextQueryOnly}`}>Register</Link></>}
      loading={sessionLoading || busy}
      loginMascot
    >
      <form className="auth-form" method="post" onSubmit={submit}>
        <label className="auth-field">
          <span>Email or Phone Number</span>
          <input
            type="text"
            name="emailOrPhone"
            autoComplete="username"
            placeholder="you@example.com or +92 300 1234567"
            value={emailOrPhone}
            onChange={(event) => setEmailOrPhone(event.target.value)}
            required
          />
        </label>

        <PasswordInput
          id="password"
          label="Password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
        />
        {password !== password.trim() && (
          <p className="auth-password-space-warning" role="status">
            Your password starts or ends with a space. Check whether it was pasted accidentally; spaces are preserved.
          </p>
        )}

        <div className="login-options-row">
          <label className="login-remember-label">
            <input
              type="checkbox"
              name="rememberMe"
              checked={rememberMe}
              onChange={(event) => setRememberMe(event.target.checked)}
            />
            <span>Remember Me</span>
          </label>
          <div className="auth-inline-link">
            <Link href="/forgot-password">Forgot Password?</Link>
          </div>
        </div>

        {error && <p className="auth-message error" role="alert">{error}</p>}

        <button className="auth-submit" type="submit" disabled={busy}>
          {busy ? <><BiteWayLoading variant="button" message="Signing in" /> Signing in…</> : "Login"}
        </button>
      </form>
    </AuthShell>
  );
}
