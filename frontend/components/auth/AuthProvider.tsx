"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { getCurrentUser } from "@/services/authService";
import type { AuthUser } from "@/types/auth";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  refresh: (options?: { throwOnError?: boolean }) => Promise<AuthUser | null>;
  clearUser: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const sessionRequestId = useRef(0);

  const refresh = useCallback(async (options?: { throwOnError?: boolean }) => {
    const requestId = ++sessionRequestId.current;
    setError(null);
    try {
      const currentUser = await getCurrentUser();
      if (requestId === sessionRequestId.current) setUser(currentUser);
      return currentUser;
    } catch (requestError) {
      if (requestId === sessionRequestId.current) {
        setError(requestError instanceof Error ? requestError.message : "Unable to check your session.");
        setUser(null);
      }
      if (options?.throwOnError) throw requestError;
      return null;
    } finally {
      if (requestId === sessionRequestId.current) setLoading(false);
    }
  }, []);

  const clearUser = useCallback(() => setUser(null), []);

  useEffect(() => {
    const controller = new AbortController();
    const requestId = ++sessionRequestId.current;
    setError(null);
    getCurrentUser(controller.signal)
      .then((currentUser) => {
        if (requestId === sessionRequestId.current) setUser(currentUser);
      })
      .catch((requestError: unknown) => {
        if (controller.signal.aborted || requestError instanceof Error && requestError.name === "AbortError") return;
        if (requestId === sessionRequestId.current) {
          setError(requestError instanceof Error ? requestError.message : "Unable to check your session.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && requestId === sessionRequestId.current) setLoading(false);
      });
    return () => {
      controller.abort();
      if (sessionRequestId.current === requestId) sessionRequestId.current++;
    };
  }, []);

  const value = useMemo(() => ({ user, loading, error, refresh, clearUser }), [user, loading, error, refresh, clearUser]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider.");
  return context;
}
