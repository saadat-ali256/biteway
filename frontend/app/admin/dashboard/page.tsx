"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminOverviewPanel } from "@/components/admin/AdminOverviewPanel";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import { ApiError } from "@/services/apiClient";
import { getAdminDashboardSummary } from "@/services/adminService";
import { logout } from "@/services/authService";
import type { AdminDashboardSummary } from "@/types/admin";

export default function AdminDashboardPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, error: sessionError, refresh, clearUser } = useAuth();
  const [summary, setSummary] = useState<AdminDashboardSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const loadSummary = useCallback(async (signal?: AbortSignal) => {
    setError("");
    setLoading(true);
    try {
      setSummary(await getAdminDashboardSummary(signal));
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (requestError instanceof ApiError && requestError.status === 403) {
        setForbidden(true);
      } else if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setError(requestError instanceof Error ? requestError.message : "Unable to load dashboard statistics.");
      }
    } finally {
      setLoading(false);
    }
  }, [clearUser, router]);

  useEffect(() => {
    if (sessionLoading) return;
    if (sessionError) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") {
      setForbidden(true);
      return;
    }
    const controller = new AbortController();
    void loadSummary(controller.signal);
    return () => controller.abort();
  }, [user, sessionLoading, sessionError, router, loadSummary]);

  async function signOut() {
    setLoggingOut(true);
    try {
      await logout();
      clearUser();
      router.replace("/login");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to sign out.");
    } finally {
      setLoggingOut(false);
    }
  }

  if (sessionError) {
    return <main className="admin-gate"><section><span className="admin-gate-icon">!</span><h1>Session unavailable</h1><p>{sessionError}</p><button className="admin-primary-button" onClick={() => void refresh()}>Retry session</button></section></main>;
  }
  if (sessionLoading || !user) {
    return <AdminSessionLoading description="Checking administrator access…" />;
  }
  if (forbidden || (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN")) {
    return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><p>This account does not have permission to view the dashboard.</p><Link className="admin-primary-button" href="/">Return to BiteWay</Link></section></main>;
  }

  const isEmpty = summary !== null && [
    summary.totalCustomers,
    summary.totalRestaurantOwners,
    summary.totalRiders,
    summary.totalRestaurants,
    summary.totalOrders
  ].every((value) => value === 0);

  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} />
    <div className="admin-main">
      <AdminHeader user={user} menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((open) => !open)} />
      <main className="admin-content">
        {error && <div className="admin-error" role="alert"><div><strong>Couldn’t load dashboard data</strong><span>{error}</span></div><button onClick={() => void loadSummary()}>Try again</button></div>}

        {loading && !summary && (
          <section className="admin-stats-grid" aria-label="Loading platform statistics">
            {[0, 1, 2, 3].map((idx) => (
              <div className="admin-stat-skeleton" key={idx} aria-label="Loading statistic card" />
            ))}
          </section>
        )}

        {summary && (
          <AdminOverviewPanel
            summary={summary}
            onRefreshSummary={() => void loadSummary()}
          />
        )}

        {isEmpty && <section className="admin-empty-state"><span>▦</span><div><h2>No operational records yet</h2><p>Statistics will appear here as real platform records are added.</p></div></section>}

        <footer className="admin-content-footer">BiteWay Admin <span>·</span> Statistics are counted directly from MongoDB.</footer>
      </main>
    </div>
  </div>;
}
