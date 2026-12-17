"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { ApiError } from "@/services/apiClient";
import { logout } from "@/services/authService";
import {
  listAdminAllPayouts,
  updateAdminPayoutLifecycle,
  type AdminUnifiedPayoutItem,
  type AdminUnifiedPayoutResponse
} from "@/services/payoutService";
import "@/components/payouts/payout-ui.css";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const formatMoney = (cents: number) => money.format(cents / 100);

type PayoutTab = "ALL" | "RESTAURANT" | "RIDER" | "PENDING" | "PROCESSING" | "PAID" | "REJECTED";

export default function AdminPayoutManagementPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [tab, setTab] = useState<PayoutTab>("ALL");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminUnifiedPayoutResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const [paidModalItem, setPaidModalItem] = useState<AdminUnifiedPayoutItem | null>(null);
  const [txReference, setTxReference] = useState("");
  const [paidNote, setPaidNote] = useState("");

  const [rejectModalItem, setRejectModalItem] = useState<AdminUnifiedPayoutItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const loadPayouts = useCallback(async (signal?: AbortSignal) => {
    if (!user || (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN")) return;
    setLoading(true);
    setError("");
    const recipientType = tab === "RESTAURANT" || tab === "RIDER" ? tab : "ALL";
    const status = ["PENDING", "PROCESSING", "PAID", "REJECTED"].includes(tab) ? tab : "ALL";
    try {
      const res = await listAdminAllPayouts({ recipientType, status, page, limit: 25 }, signal);
      setData(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (!(err instanceof Error && err.name === "AbortError")) {
        setError(err instanceof Error ? err.message : "Unable to load payout requests.");
      }
    } finally {
      setLoading(false);
    }
  }, [clearUser, page, router, tab, user]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    const controller = new AbortController();
    void loadPayouts(controller.signal);
    return () => controller.abort();
  }, [loadPayouts, sessionLoading, user]);

  if (sessionLoading || !user) {
    return <AdminSessionLoading description="Checking administrator access…" />;
  }
  if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") {
    return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><Link className="admin-primary-button" href="/">Return to BiteWay</Link></section></main>;
  }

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

  async function runAction(
    item: AdminUnifiedPayoutItem,
    action: "APPROVE" | "PROCESS" | "MARK_PAID" | "REJECT",
    extra?: { transactionReference?: string; reason?: string }
  ) {
    setBusyId(item.id);
    setError("");
    setNotice("");
    try {
      await updateAdminPayoutLifecycle(item.recipientType, item.id, { action, ...extra });
      setNotice(`${item.recipientName} payout (${formatMoney(item.amountCents)}) updated: ${action}.`);
      setPaidModalItem(null);
      setRejectModalItem(null);
      setTxReference("");
      setPaidNote("");
      setRejectReason("");
      await loadPayouts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update payout status.");
    } finally {
      setBusyId("");
    }
  }

  const tabs: Array<{ key: PayoutTab; label: string }> = [
    { key: "ALL", label: "All Requests" },
    { key: "RESTAURANT", label: "Restaurant Payouts" },
    { key: "RIDER", label: "Rider Payouts" },
    { key: "PENDING", label: "Pending Requests" },
    { key: "PROCESSING", label: "Processing" },
    { key: "PAID", label: "Paid" },
    { key: "REJECTED", label: "Rejected" }
  ];

  return (
    <div className="admin-shell">
      <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="payouts" />
      <div className="admin-main">
        <AdminHeader user={user} menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((v) => !v)} />
        <main className="admin-content">
          <section className="admin-page-heading">
            <div>
              <span className="admin-eyebrow">PAYOUT MANAGEMENT</span>
              <h1>Restaurant &amp; Rider Payouts</h1>
              <p>Review payout requests, verify destinations, process manual transfers, and record transaction references.</p>
            </div>
            <div className="bw-row-gap-md"><Link href="/admin/financial-sheet" className="admin-primary-button">Open financial sheet</Link><div className="admin-live-tag"><i /> Manual Transfer Mode</div></div>
          </section>

          {data && (
            <section className="payout-panel" style={{ marginBottom: 16 }}>
              <span className="payout-eyebrow">PROVIDER INTEGRATION STATUS</span>
              <div className="payout-wallet-grid">
                {Object.values(data.providerCapabilities).map((cap) => (
                  <article key={cap.methodType} className="payout-wallet-card">
                    <span>{cap.providerName}</span>
                    <strong style={{ fontSize: 15 }}>{cap.configured ? "Automated API Ready" : "Manual Transfer"}</strong>
                    <small>{cap.reason}</small>
                  </article>
                ))}
              </div>
            </section>
          )}

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                className={tab === t.key ? "payout-btn-primary" : "payout-btn-secondary"}
                onClick={() => { setTab(t.key); setPage(1); }}
              >
                {t.label}
              </button>
            ))}
          </div>

          {error && <p className="payout-msg-error" role="alert" style={{ marginBottom: 12 }}>{error}</p>}
          {notice && <p className="payout-msg-success" role="status" style={{ marginBottom: 12 }}>{notice}</p>}

          <section className="payout-panel">
            {loading ? (
              <p style={{ margin: 0, color: "#5c7572", fontSize: 13 }}>Loading payout requests…</p>
            ) : !data?.requests.length ? (
              <p style={{ margin: 0, color: "#5c7572", fontSize: 13 }}>No payout requests match this tab.</p>
            ) : (
              <div className="payout-accounts-list">
                {data.requests.map((item) => (
                  <div key={`${item.recipientType}-${item.id}`} className="payout-account-row">
                    <div className="payout-account-meta">
                      <strong>
                        [{item.recipientType}] {item.recipientName} · {formatMoney(item.amountCents)}{" "}
                        <span className={`payout-status-badge ${item.status.toLowerCase()}`}>{item.status}</span>
                      </strong>
                      <small>
                        Requested {new Date(item.requestedAt).toLocaleString()} · Available wallet: {formatMoney(item.availableBalanceCents)}
                      </small>
                      {item.payoutAccountSnapshot && (
                        <small>
                          Destination: {item.payoutAccountSnapshot.methodType} {item.payoutAccountSnapshot.bankName ? `(${item.payoutAccountSnapshot.bankName})` : ""} · {item.payoutAccountSnapshot.accountHolderName} · {item.payoutAccountSnapshot.maskedAccountNumber}
                        </small>
                      )}
                      {item.payoutReference && <small>Transfer Ref: {item.payoutReference} ({item.transferMode})</small>}
                      {item.reviewReason && <small>Note: {item.reviewReason}</small>}
                    </div>

                    <div className="payout-account-actions">
                      {item.status === "PENDING" && (
                        <button type="button" className="payout-btn-secondary" disabled={busyId === item.id} onClick={() => void runAction(item, "APPROVE")}>
                          Approve
                        </button>
                      )}
                      {(item.status === "PENDING" || item.status === "APPROVED") && (
                        <button type="button" className="payout-btn-secondary" disabled={busyId === item.id} onClick={() => void runAction(item, "PROCESS")}>
                          Mark Processing
                        </button>
                      )}
                      {(item.status === "APPROVED" || item.status === "PROCESSING") && (
                        <button type="button" className="payout-btn-primary" disabled={busyId === item.id} onClick={() => setPaidModalItem(item)}>
                          Confirm Manual Transfer &amp; Mark Paid
                        </button>
                      )}
                      {["PENDING", "APPROVED", "PROCESSING"].includes(item.status) && (
                        <button type="button" className="payout-btn-danger" disabled={busyId === item.id} onClick={() => setRejectModalItem(item)}>
                          Reject
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </main>
      </div>

      {paidModalItem && (
        <div className="owner-cash-modal-backdrop" role="presentation" style={{ position: "fixed", inset: 0, background: "rgba(15,41,39,0.45)", display: "grid", placeItems: "center", padding: 20, zIndex: 70 }}>
          <section className="payout-panel" style={{ width: "min(100%, 460px)" }} role="dialog" aria-modal="true">
            <span className="payout-eyebrow">MANUAL TRANSFER CONFIRMATION</span>
            <h3 style={{ margin: 0 }}>Confirm Paid · {formatMoney(paidModalItem.amountCents)}</h3>
            <p style={{ margin: 0, fontSize: 13, color: "#46605d" }}>
              Enter the actual bank / Easypaisa / JazzCash transaction reference ID for {paidModalItem.recipientName}.
            </p>
            <div className="payout-form-grid">
              <label style={{ gridColumn: "1 / -1" }}>
                Transaction Reference / Transfer ID
                <input required minLength={3} maxLength={200} value={txReference} onChange={(e) => setTxReference(e.target.value)} placeholder="e.g. IBFT-20261210-99412" />
              </label>
              <label style={{ gridColumn: "1 / -1" }}>
                Admin Note (optional)
                <input value={paidNote} onChange={(e) => setPaidNote(e.target.value)} placeholder="Manual transfer completed" />
              </label>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" className="payout-btn-secondary" onClick={() => setPaidModalItem(null)}>Cancel</button>
              <button
                type="button"
                className="payout-btn-primary"
                disabled={busyId === paidModalItem.id || txReference.trim().length < 3}
                onClick={() => void runAction(paidModalItem, "MARK_PAID", { transactionReference: txReference.trim(), reason: paidNote.trim() || undefined })}
              >
                {busyId === paidModalItem.id ? "Saving…" : "Mark as PAID"}
              </button>
            </div>
          </section>
        </div>
      )}

      {rejectModalItem && (
        <div className="owner-cash-modal-backdrop" role="presentation" style={{ position: "fixed", inset: 0, background: "rgba(15,41,39,0.45)", display: "grid", placeItems: "center", padding: 20, zIndex: 70 }}>
          <section className="payout-panel" style={{ width: "min(100%, 460px)" }} role="dialog" aria-modal="true">
            <span className="payout-eyebrow">REJECT PAYOUT</span>
            <h3 style={{ margin: 0 }}>Reject {formatMoney(rejectModalItem.amountCents)}</h3>
            <div className="payout-form-grid">
              <label style={{ gridColumn: "1 / -1" }}>
                Rejection Reason (min 5 chars)
                <input required minLength={5} maxLength={1000} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Explain why this payout is rejected" />
              </label>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" className="payout-btn-secondary" onClick={() => setRejectModalItem(null)}>Cancel</button>
              <button
                type="button"
                className="payout-btn-danger"
                disabled={busyId === rejectModalItem.id || rejectReason.trim().length < 5}
                onClick={() => void runAction(rejectModalItem, "REJECT", { reason: rejectReason.trim() })}
              >
                {busyId === rejectModalItem.id ? "Rejecting…" : "Confirm Reject"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
