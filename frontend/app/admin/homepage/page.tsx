"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminHomepageEditor } from "@/components/admin/AdminHomepageEditor";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { logout } from "@/services/authService";
import { getPublicAnnouncement, updateAdminAnnouncement, type PlatformAnnouncement } from "@/services/marketplaceService";

export default function AdminHomepagePage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [announcement, setAnnouncement] = useState<PlatformAnnouncement>({ enabled: false, text: "", linkUrl: "", tone: "INFO" });
  const [annBusy, setAnnBusy] = useState(false);
  const [annLoaded, setAnnLoaded] = useState(false);
  const [annReload, setAnnReload] = useState(0);
  const [annError, setAnnError] = useState("");
  const [annNotice, setAnnNotice] = useState("");

  useEffect(() => {
    setAnnError("");
    getPublicAnnouncement()
      .then((loaded) => {
        setAnnouncement(loaded);
        setAnnLoaded(true);
      })
      .catch((err) => {
        setAnnError(err instanceof Error ? err.message : "Unable to load current platform announcement.");
      });
  }, [annReload]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login?next=%2Fadmin%2Fhomepage");
      return;
    }
    setForbidden(user.role !== "SUPER_ADMIN" && user.role !== "ADMIN");
  }, [router, sessionLoading, user]);

  if (sessionLoading || !user) {
    return <AdminSessionLoading description="Checking administrator access…" />;
  }
  if (forbidden || (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN")) {
    return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><p>Homepage settings are restricted to Super Administrators.</p><Link className="admin-primary-button" href="/">Return to BiteWay</Link></section></main>;
  }

  async function signOut() {
    setLoggingOut(true);
    try {
      await logout();
      clearUser();
      router.replace("/login");
    } catch (requestError) {
      setLogoutError(requestError instanceof Error ? requestError.message : "Unable to sign out.");
    } finally {
      setLoggingOut(false);
    }
  }

  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="homepage" />
    <div className="admin-main">
      <AdminHeader user={user} menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((open) => !open)} section="CMS" />
      <main className="admin-content bw-dash-view">
        <section className="admin-page-heading">
          <div><span className="admin-eyebrow">SITE MANAGEMENT</span><h1>CMS</h1><p>Manage the public homepage carousel, reorder banner, category images, section copy and footer.</p></div>
          <Link className="admin-primary-button" href="/">View homepage</Link>
        </section>
        {logoutError && <p className="admin-error-message" role="alert">{logoutError}</p>}
        <section className="admin-activity csp-inline-171b297a5125" >
          <div className="admin-section-heading"><div><span className="admin-eyebrow">SITE-WIDE NOTICE</span><h2>Platform Announcement Banner</h2></div></div>
          {annError && (
            <div className="admin-error" role="alert">
              <div><strong>Announcement unavailable</strong><span>{annError}</span></div>
              <button type="button" onClick={() => setAnnReload((c) => c + 1)}>Try again</button>
            </div>
          )}
          {annNotice && <p className="admin-success" role="status">{annNotice}</p>}
          <form className="admin-payment-filters" onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setAnnBusy(true); setAnnError(""); setAnnNotice("");
            try {
              const saved = await updateAdminAnnouncement(announcement);
              setAnnouncement(saved);
              setAnnNotice("Platform announcement saved.");
            } catch (err) {
              setAnnError(err instanceof Error ? err.message : "Unable to update announcement.");
            } finally { setAnnBusy(false); }
          }}>
            <label className="bw-inline-check-md">
              <input type="checkbox" checked={announcement.enabled} onChange={(e) => setAnnouncement((prev) => ({ ...prev, enabled: e.target.checked }))} />
              Show announcement banner
            </label>
            <label>Banner text<input maxLength={240} value={announcement.text} onChange={(e) => setAnnouncement((prev) => ({ ...prev, text: e.target.value }))} placeholder="e.g. Free delivery weekend on participating restaurants!" /></label>
            <label>Optional path link<input maxLength={300} value={announcement.linkUrl} onChange={(e) => setAnnouncement((prev) => ({ ...prev, linkUrl: e.target.value }))} placeholder="/restaurants" /></label>
            <label>Tone
              <select value={announcement.tone} onChange={(e) => setAnnouncement((prev) => ({ ...prev, tone: e.target.value as PlatformAnnouncement["tone"] }))}>
                <option value="INFO">Info</option>
                <option value="PROMO">Promotion</option>
                <option value="WARNING">Notice / Warning</option>
              </select>
            </label>
            <button type="submit" className="admin-primary-button" disabled={annBusy}>{annBusy ? "Saving…" : "Save announcement"}</button>
          </form>
        </section>
        <AdminHomepageEditor />
        <footer className="admin-content-footer">Homepage changes are stored in the platform settings and shown to all visitors.</footer>
      </main>
    </div>
  </div>;
}
