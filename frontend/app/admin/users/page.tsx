"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { logout } from "@/services/authService";
import { createAdminUser, listAdminUsers, updateAdminUser, type AdminUserRecord } from "@/services/marketplaceService";

const AVAILABLE_PERMISSIONS = [
  "platform.dashboard",
  "platform.reporting",
  "platform.settings",
  "customers.manage",
  "restaurants.manage",
  "restaurants.approve",
  "riders.manage",
  "riders.approve",
  "accounts.suspend",
  "support.manage",
  "audit.view"
];

export default function AdminUsersPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [admins, setAdmins] = useState<AdminUserRecord[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [permissions, setPermissions] = useState<string[]>(["platform.dashboard", "platform.reporting", "support.manage"]);
  const [busy, setBusy] = useState(false);
  const [usersRetry, setUsersRetry] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace("/login?next=%2Fadmin%2Fusers"); return; }
    if (user.role !== "SUPER_ADMIN") return;
    setError("");
    listAdminUsers()
      .then(setAdmins)
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load admin users."));
  }, [router, sessionLoading, user, usersRetry]);

  if (sessionLoading || !user) return <AdminSessionLoading />;
  if (user.role !== "SUPER_ADMIN") return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Super Admin access required</h1><Link className="admin-primary-button" href="/admin/dashboard">Back to dashboard</Link></section></main>;

  async function signOut() {
    setLoggingOut(true);
    try { await logout(); clearUser(); router.replace("/login"); } finally { setLoggingOut(false); }
  }

  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="users" />
    <div className="admin-main">
      <AdminHeader user={user} section="Admin users" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((o) => !o)} />
      <main className="admin-content bw-dash-view">
        <section className="admin-page-heading">
          <div><span className="admin-eyebrow">MULTI-ADMIN RBAC</span><h1>Admin Users &amp; Roles</h1><p>Create scoped administrator accounts and manage permissions.</p></div>
        </section>
        <section className="bw-kpi-grid" aria-label="Administrator account counts">
          <article className="bw-kpi-card"><span>Total Administrators</span><strong>{admins.length}</strong><small>Configured accounts</small></article>
          <article className="bw-kpi-card"><span>Active Accounts</span><strong>{admins.filter((a) => a.status === "ACTIVE").length}</strong><small>{admins.filter((a) => a.status !== "ACTIVE").length} suspended</small></article>
        </section>
        {error && (
          <div className="admin-error" role="alert">
            <div><strong>Admin users unavailable</strong><span>{error}</span></div>
            <button type="button" onClick={() => setUsersRetry((c) => c + 1)}>Try again</button>
          </div>
        )}
        {notice && <p className="admin-success" role="status">{notice}</p>}

        <section className="admin-activity">
          <div className="admin-section-heading"><div><span className="admin-eyebrow">CREATE ADMIN</span><h2>New administrator</h2></div></div>
          <form className="admin-payment-filters" onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setBusy(true); setError(""); setNotice("");
            try {
              const created = await createAdminUser({ name: name.trim(), email: email.trim(), password, permissions });
              setAdmins((prev) => [created, ...prev]);
              setName(""); setEmail(""); setPassword("");
              setNotice(`Admin account created for ${created.email}.`);
            } catch (err) {
              setError(err instanceof Error ? err.message : "Unable to create admin user.");
            } finally { setBusy(false); }
          }}>
            <label>Name<input value={name} onChange={(e) => setName(e.target.value)} minLength={2} required /></label>
            <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
            <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required /></label>
            <div className="admin-permissions-grid">
              {AVAILABLE_PERMISSIONS.map((perm) => (
                <label key={perm} className="admin-perm-chip">
                  <input
                    type="checkbox"
                    checked={permissions.includes(perm)}
                    onChange={(e) => setPermissions((prev) => e.target.checked ? [...prev, perm] : prev.filter((p) => p !== perm))}
                  />
                  <span>{perm}</span>
                </label>
              ))}
            </div>
            <button type="submit" className="admin-primary-button admin-promo-btn" disabled={busy}>Create admin</button>
          </form>

          <div className="admin-activity-list">
            {admins.map((admin) => (
              <article className="admin-promo-row" key={admin.id}>
                <div className="admin-promo-meta">
                  <strong>{admin.name} · {admin.role}</strong>
                  <small>{admin.email} · {admin.status} · {admin.permissions.length} permissions</small>
                </div>
                {admin.role === "ADMIN" && (
                  <button type="button" className={admin.status === "ACTIVE" ? "restaurant-action-secondary admin-promo-btn" : "admin-primary-button admin-promo-btn"} disabled={busy} onClick={async () => {
                    setBusy(true);
                    try {
                      const next = admin.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
                      const updated = await updateAdminUser(admin.id, { status: next });
                      setAdmins((prev) => prev.map((a) => (a.id === admin.id ? updated : a)));
                    } finally { setBusy(false); }
                  }}>{admin.status === "ACTIVE" ? "Suspend" : "Activate"}</button>
                )}
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  </div>;
}
