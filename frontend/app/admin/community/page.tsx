"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { AdminCommunityOverviewPanel } from "@/components/admin/community/AdminCommunityOverviewPanel";
import { AdminCommunityUsersPanel } from "@/components/admin/community/AdminCommunityUsersPanel";
import { AdminCommunityPostsPanel } from "@/components/admin/community/AdminCommunityPostsPanel";
import { AdminCommunityImagesPanel } from "@/components/admin/community/AdminCommunityImagesPanel";
import { AdminCommunityCommentsEngagementPanel } from "@/components/admin/community/AdminCommunityCommentsEngagementPanel";
import { AdminCommunityReportsHashtagsPanel } from "@/components/admin/community/AdminCommunityReportsHashtagsPanel";
import { AdminCommunitySettingsNotificationsPanel } from "@/components/admin/community/AdminCommunitySettingsNotificationsPanel";
import { AdminCommunityGovernancePanel } from "@/components/admin/community/AdminCommunityGovernancePanel";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { ApiError } from "@/services/apiClient";
import { logout } from "@/services/authService";
import { getAdminCommunityOverview, type AdminCommunityOverview } from "@/services/communityAdminService";

type CommunityAdminSection =
  | "overview"
  | "users"
  | "posts"
  | "images"
  | "comments"
  | "reports"
  | "hashtags"
  | "settings"
  | "notifications"
  | "governance";

const TABS: Array<{ id: CommunityAdminSection; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "users", label: "Users & Profiles" },
  { id: "posts", label: "Posts" },
  { id: "images", label: "Images" },
  { id: "comments", label: "Comments & Engagement" },
  { id: "reports", label: "Reports" },
  { id: "hashtags", label: "Hashtags" },
  { id: "settings", label: "Settings" },
  { id: "notifications", label: "Notifications" },
  { id: "governance", label: "Audit & Recovery" }
];

export default function AdminCommunityPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [activeTab, setActiveTab] = useState<CommunityAdminSection>("overview");
  const [overview, setOverview] = useState<AdminCommunityOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);

  const loadOverview = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const data = await getAdminCommunityOverview(signal);
      if (!signal?.aborted) setOverview(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (err instanceof ApiError && err.status === 403) {
        setForbidden(true);
      } else if (!(err instanceof Error && err.name === "AbortError")) {
        setError(err instanceof Error ? err.message : "Unable to load community management overview.");
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [clearUser, router]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (user.role !== "SUPER_ADMIN") {
      setForbidden(true);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadOverview(controller.signal);
    return () => controller.abort();
  }, [sessionLoading, user, router, loadOverview]);

  async function signOut() {
    setLoggingOut(true);
    try {
      await logout();
      clearUser();
      router.replace("/login");
    } finally {
      setLoggingOut(false);
    }
  }

  if (sessionLoading || !user) {
    return <AdminSessionLoading />;
  }
  if (forbidden || user.role !== "SUPER_ADMIN") {
    return (
      <main className="admin-gate">
        <section>
          <span className="admin-gate-icon">403</span>
          <h1>Super Admin access required</h1>
          <p>Complete BiteWay Community Management is restricted to authorized Super Administrators.</p>
          <Link className="admin-primary-button" href="/admin/dashboard">Return to dashboard</Link>
        </section>
      </main>
    );
  }

  return (
    <div className="admin-shell">
      <AdminSidebar
        user={user}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onLogout={() => void signOut()}
        loggingOut={loggingOut}
        currentSection="community"
      />
      <div className="admin-main">
        <AdminHeader user={user} menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((o) => !o)} section="Community Management" />
        <main className="admin-content admin-restaurant-content">
          <section className="admin-page-heading">
            <div>
              <span className="admin-eyebrow">SUPER ADMIN COMMUNITY CONTROL</span>
              <h1>Community Management</h1>
              <p>Complete A-to-Z administration of profiles, posts, images, comments, reports, hashtags, settings, announcements, and audit logs.</p>
            </div>
            <Link href="/community" className="admin-primary-button">View Public Community</Link>
          </section>

          <nav aria-label="Community management sections" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 20 }}>
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={activeTab === t.id ? "restaurant-action-approve" : "restaurant-action-secondary"}
                style={{ minHeight: 36, padding: "0 13px", borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                onClick={() => setActiveTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>

          {error && (
            <div className="admin-error" role="alert">
              <div><strong>Error</strong><span>{error}</span></div>
              <button type="button" onClick={() => void loadOverview()}>Retry</button>
            </div>
          )}

          {activeTab === "overview" && (
            loading || !overview ? (
              <div className="admin-stats-grid">
                {[1, 2, 3, 4].map((i) => <div key={i} className="admin-stat-skeleton" />)}
              </div>
            ) : (
              <AdminCommunityOverviewPanel overview={overview} onNavigateTab={(t) => setActiveTab(t as CommunityAdminSection)} />
            )
          )}
          {activeTab === "users" && <AdminCommunityUsersPanel />}
          {activeTab === "posts" && <AdminCommunityPostsPanel />}
          {activeTab === "images" && <AdminCommunityImagesPanel />}
          {activeTab === "comments" && <AdminCommunityCommentsEngagementPanel />}
          {activeTab === "reports" && <AdminCommunityReportsHashtagsPanel initialMode="reports" />}
          {activeTab === "hashtags" && <AdminCommunityReportsHashtagsPanel initialMode="hashtags" />}
          {activeTab === "settings" && <AdminCommunitySettingsNotificationsPanel initialMode="settings" />}
          {activeTab === "notifications" && <AdminCommunitySettingsNotificationsPanel initialMode="notifications" />}
          {activeTab === "governance" && <AdminCommunityGovernancePanel />}
        </main>
      </div>
    </div>
  );
}
