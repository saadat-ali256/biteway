"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { logout } from "@/services/authService";
import { getAdminAuditAndSecurity, type AdminSecurityOverview } from "@/services/marketplaceService";

export default function AdminSecurityPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [data, setData] = useState<AdminSecurityOverview | null>(null);
  const [entityType, setEntityType] = useState("ALL");
  const [actionFilter, setActionFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadData = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const overview = await getAdminAuditAndSecurity({ entityType, action: actionFilter, limit: 60 }, signal);
      setData(overview);
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortError")) {
        setError(err instanceof Error ? err.message : "Unable to load security and audit data.");
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [actionFilter, entityType]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace("/login"); return; }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") return;
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [loadData, router, sessionLoading, user]);

  if (sessionLoading || !user) return <AdminSessionLoading />;
  if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><Link className="admin-primary-button" href="/">Return to BiteWay</Link></section></main>;

  async function signOut() {
    setLoggingOut(true);
    try { await logout(); clearUser(); router.replace("/login"); } finally { setLoggingOut(false); }
  }

  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="security" />
    <div className="admin-main">
      <AdminHeader user={user} section="Security & Audit" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((o) => !o)} />
      <main className="admin-content">
        <section className="admin-page-heading">
          <div>
            <span className="admin-eyebrow">GOVERNANCE &amp; COMPLIANCE</span>
            <h1>Security &amp; Audit Logs</h1>
            <p>Monitor moderation alerts, suspended accounts, rate-limited AI traffic, and immutable administrative audit history.</p>
          </div>
          <button type="button" className="admin-primary-button" onClick={() => void loadData()} disabled={loading}>Refresh</button>
        </section>

        {error && <div className="admin-error" role="alert"><span>{error}</span></div>}

        {data && (
          <>
            <section className="admin-stats-grid" aria-label="Security telemetry counters">
              {[
                ["Suspended users", data.securityAlerts.counters.suspendedUsers, "Active suspensions"],
                ["Suspended restaurants", data.securityAlerts.counters.suspendedRestaurants, "Delisted storefronts"],
                ["Suspended riders", data.securityAlerts.counters.suspendedRiders, "Blocked couriers"],
                ["Pending reports", data.securityAlerts.counters.pendingChatReports + data.securityAlerts.counters.pendingCommunityReports, "Chat + community queue"],
                ["Escalated tickets", data.securityAlerts.counters.escalatedTickets, "Awaiting admin reply"],
                ["AI rate limits (24h)", data.securityAlerts.counters.aiRateLimited24h, `${data.securityAlerts.counters.aiErrors24h} AI errors (24h)`]
              ].map(([label, count, detail]) => (
                <article key={String(label)} className="admin-stat-card" style={{ display: "grid", gap: 6, alignContent: "start" }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: "#657079" }}>{label}</span>
                  <strong style={{ fontSize: 24, lineHeight: 1.1 }}>{count}</strong>
                  <small style={{ fontSize: 12, color: "#657079" }}>{detail}</small>
                </article>
              ))}
            </section>

            <section className="admin-activity" style={{ marginTop: "1.25rem" }}>
              <div className="admin-section-heading">
                <div><span className="admin-eyebrow">LIVE ALERTS</span><h2>Operational Security Alerts</h2></div>
              </div>
              {data.securityAlerts.alerts.length === 0 ? (
                <p>No active security or moderation alerts right now.</p>
              ) : (
                <div className="admin-activity-list">
                  {data.securityAlerts.alerts.map((alert) => (
                    <article key={alert.id} className="admin-activity-row">
                      <span className="admin-activity-badge">{alert.severity}</span>
                      <div><strong>{alert.title}</strong><small>{alert.count} active item{alert.count === 1 ? "" : "s"}</small></div>
                      <Link className="restaurant-action-secondary" href={alert.href}>Review</Link>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="admin-activity" style={{ marginTop: "1.25rem" }}>
              <div className="admin-section-heading" style={{ flexWrap: "wrap", gap: 10 }}>
                <div><span className="admin-eyebrow">IMMUTABLE TRAIL</span><h2>Admin Audit Logs ({data.auditLogs.length})</h2></div>
                <div className="admin-payment-filters" style={{ margin: 0 }}>
                  <select aria-label="Filter audit entity type" value={entityType} onChange={(e) => setEntityType(e.target.value)}>
                    <option value="ALL">All entities</option>
                    <option value="USER">Admin Users</option>
                    <option value="CUSTOMER">Customers</option>
                    <option value="RESTAURANT">Restaurants</option>
                    <option value="RIDER_PROFILE">Riders</option>
                    <option value="ORDER">Orders</option>
                    <option value="REFUND_REQUEST">Refunds</option>
                    <option value="RESTAURANT_PAYOUT_REQUEST">Restaurant Payouts</option>
                    <option value="COUPON">Coupons</option>
                    <option value="SUPPORT_TICKET">Support</option>
                    <option value="SITE_SETTINGS">Site Settings</option>
                  </select>
                  <select aria-label="Filter audit action" value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
                    <option value="ALL">All actions</option>
                    <option value="RESTAURANT_APPROVE">Restaurant Approve</option>
                    <option value="RESTAURANT_SUSPEND">Restaurant Suspend</option>
                    <option value="RESTAURANT_REACTIVATE">Restaurant Reactivate</option>
                    <option value="RIDER_APPROVE">Rider Approve</option>
                    <option value="RIDER_SUSPEND">Rider Suspend</option>
                    <option value="CUSTOMER_SUSPEND">Customer Suspend</option>
                    <option value="REFUND_APPROVE">Refund Approve</option>
                    <option value="RESTAURANT_PAYOUT_APPROVE">Payout Approve</option>
                    <option value="INFRASTRUCTURE_UPDATE">AI / Feature Flags</option>
                    <option value="ANNOUNCEMENT_UPDATE">Announcement Update</option>
                    <option value="PLATFORM_SETTINGS_UPDATE">Platform Settings</option>
                    <option value="ADMIN_USER_CREATE">Admin User Create</option>
                  </select>
                </div>
              </div>

              {data.auditLogs.length === 0 ? (
                <p>No audit events match the selected filters.</p>
              ) : (
                <div className="restaurant-table-wrap">
                  <table className="admin-restaurant-table">
                    <thead>
                      <tr><th>Action</th><th>Entity</th><th>Administrator</th><th>Details</th><th>Timestamp</th></tr>
                    </thead>
                    <tbody>
                      {data.auditLogs.map((log) => (
                        <tr key={log.id}>
                          <td data-label="Action"><strong>{log.action}</strong></td>
                          <td data-label="Entity">{log.entityType}<br /><small>{log.entityId}</small></td>
                          <td data-label="Administrator">{log.administratorName}<br /><small>{log.administratorEmail}</small></td>
                          <td data-label="Details">{log.reason || "—"}</td>
                          <td data-label="Timestamp">{new Date(log.at).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  </div>;
}
