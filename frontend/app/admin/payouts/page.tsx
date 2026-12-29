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
      router.replace("/login?next=%2Fadmin%2Fpayouts");
      return;
    }
    const controller = new AbortController();
    void loadPayouts(controller.signal);
    return () => controller.abort();
  }, [loadPayouts, sessionLoading, user]);

  useEffect(() => {
    if (!paidModalItem && !rejectModalItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPaidModalItem(null);
        setRejectModalItem(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paidModalItem, rejectModalItem]);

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
        <AdminHeader user={user} section="Payouts" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((v) => !v)} />
        <main className="admin-content bw-dash-view">
          <section className="admin-page-heading">
            <div>
              <span className="admin-eyebrow">PAYOUT MANAGEMENT</span>
              <h1>Restaurant &amp; Rider Payouts</h1>
              <p>Review payout requests, verify destinations, process manual transfers, and record transaction references.</p>
            </div>
            <div className="bw-row-gap-md"><Link href="/admin/financial-sheet" className="admin-primary-button">Open financial sheet</Link><div className="admin-live-tag"><i /> Manual Transfer Mode</div></div>
          </section>

          {data && (
            <section className="bw-kpi-grid" aria-label="Payout queue summary">
              <article className="bw-kpi-card"><span>Total Visible Requests</span><strong>{data.requests.length}</strong><small>Active filter: {tab}</small></article>
              <article className="bw-kpi-card"><span>Pending Review</span><strong>{data.requests.filter((r) => r.status === "PENDING").length}</strong><small>Awaiting approval</small></article>
              <article className="bw-kpi-card"><span>Processing</span><strong>{data.requests.filter((r) => r.status === "PROCESSING" || r.status === "APPROVED").length}</strong><small>Ready for transfer</small></article>
              <article className="bw-kpi-card"><span>Total Amount</span><strong>{formatMoney(data.requests.reduce((acc, r) => acc + r.amountCents, 0))}</strong><small>Sum of listed items</small></article>
            </section>
          )}

          {data && (
            <section className="payout-panel csp-inline-90441d48fe4b" >
              <span className="payout-eyebrow">PROVIDER INTEGRATION STATUS</span>
              <div className="payout-wallet-grid">
                {Object.values(data.providerCapabilities).map((cap) => (
                  <article key={cap.methodType} className="payout-wallet-card">
                    <span>{cap.providerName}</span>
                    <strong className="csp-inline-5b14307251ee">{cap.configured ? "Automated API Ready" : "Manual Transfer"}</strong>
                    <small>{cap.reason}</small>
                  </article>
                ))}
              </div>
            </section>
          )}

          <div className="bw-seg-tabs" role="tablist" aria-label="Filter payout requests">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                className={tab === t.key ? "is-active" : ""}
                onClick={() => { setTab(t.key); setPage(1); }}
              >
                {t.label}
              </button>
            ))}
          </div>

          {error && (
            <div className="admin-error" role="alert">
              <div><strong>Payouts unavailable</strong><span>{error}</span></div>
              <button type="button" onClick={() => void loadPayouts()}>Try again</button>
            </div>
          )}
          {notice && <p className="payout-msg-success csp-inline-6e82ebe0bbb8" role="status" >{notice}</p>}

          <section className="payout-panel">
            {loading ? (
              <p className="csp-inline-e7bbc1ed139d">Loading payout requests…</p>
            ) : !data?.requests.length ? (
              <p className="csp-inline-e7bbc1ed139d">No payout requests match this tab.</p>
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
            {data && data.pagination.totalPages > 1 && (
              <nav className="admin-order-pagination" aria-label="Payout request pages">
                <button
                  type="button"
                  disabled={!data.pagination.hasPreviousPage || loading}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                >
                  Previous
                </button>
                <span>Page {data.pagination.page} of {data.pagination.totalPages} ({data.pagination.total} total)</span>
                <button
                  type="button"
                  disabled={!data.pagination.hasNextPage || loading}
                  onClick={() => setPage((current) => current + 1)}
                >
                  Next
                </button>
              </nav>
            )}
          </section>
        </main>
      </div>

      {paidModalItem && (
        <div className="owner-cash-modal-backdrop csp-inline-9f94c8b02ebd" role="presentation" >
          <section className="payout-panel csp-inline-4822cd0b9c60"  role="dialog" aria-modal="true">
            <span className="payout-eyebrow">MANUAL TRANSFER CONFIRMATION</span>
            <h3 className="csp-inline-eeaf79207963">Confirm Paid · {formatMoney(paidModalItem.amountCents)}</h3>
            <p className="csp-inline-7fcb3ac61950">
              Enter the actual bank / Easypaisa / JazzCash transaction reference ID for {paidModalItem.recipientName}.
            </p>
            <div className="payout-form-grid">
              <label className="csp-inline-d7ae553bc555">
                Transaction Reference / Transfer ID
                <input required minLength={3} maxLength={200} value={txReference} onChange={(e) => setTxReference(e.target.value)} placeholder="e.g. IBFT-20261210-99412" />
              </label>
              <label className="csp-inline-d7ae553bc555">
                Admin Note (optional)
                <input value={paidNote} onChange={(e) => setPaidNote(e.target.value)} placeholder="Manual transfer completed" />
              </label>
            </div>
            <div className="csp-inline-820872603b31">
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
        <div className="owner-cash-modal-backdrop csp-inline-9f94c8b02ebd" role="presentation" >
          <section className="payout-panel csp-inline-4822cd0b9c60"  role="dialog" aria-modal="true">
            <span className="payout-eyebrow">REJECT PAYOUT</span>
            <h3 className="csp-inline-eeaf79207963">Reject {formatMoney(rejectModalItem.amountCents)}</h3>
            <div className="payout-form-grid">
              <label className="csp-inline-d7ae553bc555">
                Rejection Reason (min 5 chars)
                <input required minLength={5} maxLength={1000} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Explain why this payout is rejected" />
              </label>
            </div>
            <div className="csp-inline-820872603b31">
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
