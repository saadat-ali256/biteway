"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import { ApiError } from "@/services/apiClient";
import {
  listAdminCustomizations,
  setAdminCustomizationGroupDisabled,
  setAdminCustomizationOptionDisabled,
  type AdminCustomizationAuditLog,
  type AdminCustomizationGroupOverview
} from "@/services/adminRestaurantService";
import { logout } from "@/services/authService";
import "@/components/restaurant/customization-ui.css";
import "@/app/admin/orders/orders.css";

function money(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export default function AdminCustomizationsPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [groups, setGroups] = useState<AdminCustomizationGroupOverview[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminCustomizationAuditLog[]>([]);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "DISABLED" | "ADMIN_DISABLED">("ALL");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [reasonPrompt, setReasonPrompt] = useState<{
    kind: "group" | "option";
    groupId: string;
    optionId?: string;
    label: string;
    nextDisabled: boolean;
  } | null>(null);
  const [actionReason, setActionReason] = useState("");

  const loadCustomizations = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const data = await listAdminCustomizations(
        { ...(appliedSearch ? { search: appliedSearch } : {}), status: statusFilter },
        signal
      );
      setGroups(data.groups);
      setAuditLogs(data.auditLogs);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (requestError instanceof ApiError && requestError.status === 403) {
        setForbidden(true);
      } else if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setError(requestError instanceof Error ? requestError.message : "Unable to load customizations.");
      }
    } finally {
      setLoading(false);
    }
  }, [appliedSearch, clearUser, router, statusFilter]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") {
      setForbidden(true);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadCustomizations(controller.signal);
    return () => controller.abort();
  }, [loadCustomizations, router, sessionLoading, user]);

  async function signOut() {
    setLoggingOut(true);
    try { await logout(); clearUser(); router.replace("/login"); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Unable to sign out."); }
    finally { setLoggingOut(false); }
  }

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppliedSearch(search.trim());
  }

  async function submitModeration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reasonPrompt) return;
    if (reasonPrompt.nextDisabled && actionReason.trim().length < 5) {
      setError("Provide an audit reason of at least 5 characters when disabling customization configurations.");
      return;
    }
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const reason = actionReason.trim() || "Re-enabled by Super Admin";
      if (reasonPrompt.kind === "group") {
        await setAdminCustomizationGroupDisabled(reasonPrompt.groupId, reasonPrompt.nextDisabled, reason);
      } else if (reasonPrompt.optionId) {
        await setAdminCustomizationOptionDisabled(reasonPrompt.groupId, reasonPrompt.optionId, reasonPrompt.nextDisabled, reason);
      }
      setSuccess(`Updated "${reasonPrompt.label}" (${reasonPrompt.nextDisabled ? "Admin Disabled" : "Enabled"}).`);
      setReasonPrompt(null);
      setActionReason("");
      await loadCustomizations();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to update customization status.");
    } finally {
      setBusy(false);
    }
  }

  if (sessionLoading || !user) return <AdminSessionLoading description="Checking administrator access…" />;
  if (forbidden || (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN")) {
    return (
      <main className="admin-gate">
        <section>
          <span className="admin-gate-icon">403</span>
          <h1>Administrator access required</h1>
          <p>Platform-wide customization oversight is restricted to administrators.</p>
          <Link className="admin-primary-button" href="/">Return to BiteWay</Link>
        </section>
      </main>
    );
  }

  return (
    <div className="admin-shell">
      <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="customizations" />
      <div className="admin-main">
        <AdminHeader user={user} menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((open) => !open)} />
        <main className="admin-content bw-dash-view">
          <section className="admin-page-heading">
            <div>
              <span className="admin-eyebrow">PRODUCT CUSTOMIZATION GOVERNANCE</span>
              <h1>Customizations &amp; Add-ons</h1>
              <p>Inspect restaurant customization groups, option pricing history, order impact, and disable invalid or abusive options.</p>
            </div>
            <div className="bw-row-gap-md">
              <Link className="admin-primary-button" href="/admin/orders">Inspect Orders</Link>
            </div>
          </section>

          <section className="bw-kpi-grid" aria-label="Customization governance summary">
            <article className="bw-kpi-card"><span>Total Groups</span><strong>{groups.length}</strong><small>Matching current filter</small></article>
            <article className="bw-kpi-card"><span>Active Groups</span><strong>{groups.filter((g) => g.isActive && !g.adminDisabled).length}</strong><small>Enabled on storefronts</small></article>
            <article className="bw-kpi-card"><span>Admin Disabled</span><strong>{groups.filter((g) => g.adminDisabled).length}</strong><small>Moderated configurations</small></article>
            <article className="bw-kpi-card"><span>Audit Events</span><strong>{auditLogs.length}</strong><small>Logged moderation actions</small></article>
          </section>

          {error && <div className="admin-error" role="alert"><div><strong>Action error</strong><span>{error}</span></div></div>}
          {success && <p className="admin-order-success" role="status">{success}</p>}

          <form className="admin-order-filters" onSubmit={applySearch}>
            <label>
              Search restaurant, product, group, or option
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="e.g. Zinger, Extra Cheese, Burger"
                maxLength={80}
              />
            </label>
            <label>
              Status
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
                <option value="ALL">All groups</option>
                <option value="ACTIVE">Active</option>
                <option value="DISABLED">Owner disabled</option>
                <option value="ADMIN_DISABLED">Admin disabled</option>
              </select>
            </label>
            <button type="submit" className="admin-primary-button">Search</button>
          </form>

          {reasonPrompt && (
            <form className="bw-builder-card" style={{ marginBottom: 18 }} onSubmit={(e) => void submitModeration(e)}>
              <h3>{reasonPrompt.nextDisabled ? "Disable" : "Re-enable"} {reasonPrompt.kind === "group" ? "group" : "option"}: {reasonPrompt.label}</h3>
              <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                Audit reason
                <input
                  required={reasonPrompt.nextDisabled}
                  minLength={reasonPrompt.nextDisabled ? 5 : 0}
                  maxLength={300}
                  placeholder="Explain why this configuration is being moderated…"
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                />
              </label>
              <div className="bw-row-gap-md">
                <button type="submit" className="admin-primary-button" disabled={busy}>
                  {busy ? "Saving…" : reasonPrompt.nextDisabled ? "Confirm disable" : "Confirm re-enable"}
                </button>
                <button type="button" className="admin-order-refund-cancel" disabled={busy} onClick={() => { setReasonPrompt(null); setActionReason(""); }}>
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="bw-builder-layout">
            <section className="admin-activity">
              <div className="admin-section-heading">
                <div>
                  <span className="admin-eyebrow">CATALOG CONFIGURATIONS</span>
                  <h2>{loading ? "Loading…" : `${groups.length} customization group(s)`}</h2>
                </div>
              </div>
              {loading ? (
                <p className="admin-order-empty" role="status">Loading restaurant customization groups…</p>
              ) : groups.length === 0 ? (
                <p className="admin-order-empty">No customization groups match these filters.</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {groups.map((group) => (
                    <article key={group.id} className="bw-builder-card">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
                        <div>
                          <small style={{ color: "#0f766e", fontWeight: 700 }}>{group.restaurantName} ({group.restaurantStatus})</small>
                          <h3 style={{ margin: "2px 0" }}>{group.name}</h3>
                          <div className="bw-cust-badges">
                            <span className="bw-chip bw-chip--optional">{group.categoryType}</span>
                            <span className={`bw-chip ${group.isRequired ? "bw-chip--required" : "bw-chip--optional"}`}>
                              {group.selectionType} · {group.isRequired ? `Required ${group.minSelections}–${group.maxSelections}` : `Max ${group.maxSelections}`}
                            </span>
                            {group.adminDisabled ? (
                              <span className="bw-chip" style={{ background: "#fee2e2", color: "#991b1b" }}>Admin Disabled</span>
                            ) : !group.isActive ? (
                              <span className="bw-chip" style={{ background: "#f1f5f9", color: "#64748b" }}>Owner Inactive</span>
                            ) : (
                              <span className="bw-chip bw-chip--rating">Active</span>
                            )}
                          </div>
                        </div>
                        <div className="bw-row-gap-md">
                          <Link className="admin-order-refund-cancel" href={`/restaurant/dashboard?restaurantId=${encodeURIComponent(group.restaurantId)}`}>
                            Manage Restaurant
                          </Link>
                          <button
                            type="button"
                            className="admin-primary-button"
                            disabled={busy}
                            onClick={() => {
                              setActionReason("");
                              setReasonPrompt({
                                kind: "group",
                                groupId: group.id,
                                label: `${group.restaurantName} · ${group.name}`,
                                nextDisabled: !group.adminDisabled
                              });
                            }}
                          >
                            {group.adminDisabled ? "Re-enable Group" : "Disable Group"}
                          </button>
                        </div>
                      </div>

                      {group.adminDisabledReason && (
                        <small style={{ color: "#b91c1c" }}>Disabled reason: {group.adminDisabledReason}</small>
                      )}

                      <small style={{ color: "#334155" }}>
                        <strong>Attached products ({group.attachedProducts.length}):</strong>{" "}
                        {group.attachedProducts.length
                          ? group.attachedProducts.map((p) => `${p.name} (${money(p.price)})`).join(", ")
                          : "Unattached"}
                      </small>

                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {group.options.map((opt) => (
                          <div key={opt.id} className="bw-custom-breakdown-row" style={{ background: "#f8fafc", padding: "6px 10px", borderRadius: 8 }}>
                            <span>
                              <strong>{opt.name}</strong> ({opt.priceCents === 0 ? "Free" : `+${money(opt.priceCents)}`})
                              {!opt.isAvailable ? " · Out of stock" : ""}
                              {opt.adminDisabled ? " · Admin disabled" : !opt.isActive ? " · Owner disabled" : ""}
                            </span>
                            <button
                              type="button"
                              className="admin-order-refund-cancel"
                              disabled={busy}
                              onClick={() => {
                                setActionReason("");
                                setReasonPrompt({
                                  kind: "option",
                                  groupId: group.id,
                                  optionId: opt.id,
                                  label: `${group.name} -> ${opt.name}`,
                                  nextDisabled: !opt.adminDisabled
                                });
                              }}
                            >
                              {opt.adminDisabled ? "Re-enable Option" : "Disable Option"}
                            </button>
                          </div>
                        ))}
                      </div>

                      {group.pricingHistory && group.pricingHistory.length > 0 && (
                        <details>
                          <summary style={{ cursor: "pointer", fontSize: 12.5, fontWeight: 700, color: "#0f766e" }}>
                            Pricing &amp; configuration history ({group.pricingHistory.length})
                          </summary>
                          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12, color: "#475569" }}>
                            {group.pricingHistory.slice(0, 8).map((entry, idx) => (
                              <li key={idx}>
                                <strong>{entry.actorRole}</strong> ({new Date(entry.at).toLocaleString()}): {entry.summary}
                                {entry.priceChanges?.length > 0 && (
                                  <span>
                                    {" "}— {entry.priceChanges.map((pc) => `${pc.optionName}: ${pc.previousPriceCents === null ? "new" : money(pc.previousPriceCents)} → ${pc.newPriceCents === null ? "removed" : money(pc.newPriceCents)}`).join("; ")}
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>

            <aside className="admin-activity">
              <div className="admin-section-heading">
                <div>
                  <span className="admin-eyebrow">AUDIT TRAIL</span>
                  <h2>Recent moderation logs</h2>
                </div>
              </div>
              {auditLogs.length === 0 ? (
                <p className="admin-order-empty">No customization moderation actions logged yet.</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {auditLogs.map((log) => (
                    <article key={log.id} className="bw-custom-breakdown-row" style={{ flexDirection: "column", alignItems: "flex-start", background: "#f8fafc", padding: 10, borderRadius: 10 }}>
                      <strong>{log.action.replaceAll("_", " ")}</strong>
                      <small>{log.reason}</small>
                      <small style={{ color: "#64748b" }}>{new Date(log.at).toLocaleString()}</small>
                    </article>
                  ))}
                </div>
              )}
            </aside>
          </div>
        </main>
      </div>
    </div>
  );
}
