"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { ApiError } from "@/services/apiClient";
import {
  confirmAdminCashReturn,
  getAdminCashReturn,
  listAdminCashReturns,
  rejectAdminCashReturn
} from "@/services/adminCashReturnService";
import type { AdminCashReturnDetails, AdminCashReturnList } from "@/services/adminCashReturnService";
import { logout } from "@/services/authService";
import "@/app/admin/cash-returns/cash-returns.css";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const formatMoney = (cents: number) => money.format(cents / 100);
const readable = (value: string) => value.replaceAll("_", " ");

export default function AdminCashReturnsPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [result, setResult] = useState<AdminCashReturnList | null>(null);
  const [details, setDetails] = useState<AdminCashReturnDetails | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [status, setStatus] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [rejectionReason, setRejectionReason] = useState("");

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login?next=%2Fadmin%2Fcash-returns");
      return;
    }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") { setForbidden(true); return; }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    listAdminCashReturns({
      page,
      limit: 20,
      ...(appliedSearch ? { search: appliedSearch } : {}),
      ...(status ? { status } : {})
    }, controller.signal).then(setResult).catch((requestError) => {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (requestError instanceof ApiError && requestError.status === 403) {
        setForbidden(true);
      } else if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setError(requestError instanceof Error ? requestError.message : "Unable to load rider cash submissions.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [appliedSearch, clearUser, page, retry, router, sessionLoading, status, user]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setDetailsLoading(true);
    setDetails(null);
    getAdminCashReturn(selectedId, controller.signal).then(setDetails).catch((requestError) => {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setError(requestError instanceof Error ? requestError.message : "Unable to load cash submission details.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setDetailsLoading(false);
    });
    return () => controller.abort();
  }, [clearUser, retry, router, selectedId]);

  if (sessionLoading || !user) return <AdminSessionLoading description="Checking administrator access…" />;
  if (forbidden || (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN")) return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><p>Rider cash submissions are restricted to authorized administrators.</p><Link className="admin-primary-button" href="/">Return to BiteWay</Link></section></main>;

  async function signOut() {
    setLoggingOut(true);
    try {
      await logout();
      clearUser();
      router.replace("/login");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to sign out.");
    } finally { setLoggingOut(false); }
  }

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSelectedId("");
    setDetails(null);
    setAppliedSearch(search.trim());
  }

  async function confirmReceipt() {
    if (!details || details.status !== "PENDING" || busy) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      await confirmAdminCashReturn(details.id);
      setSuccess(`${formatMoney(details.amount)} received from ${details.rider.name}.`);
      setConfirmOpen(false);
      setRetry((current) => current + 1);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else {
        setError(requestError instanceof Error ? requestError.message : "Unable to confirm cash receipt.");
      }
    } finally { setBusy(false); }
  }

  async function rejectSubmission() {
    if (!details || details.status !== "PENDING" || busy || rejectionReason.trim().length < 5) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      await rejectAdminCashReturn(details.id, rejectionReason.trim());
      setSuccess(`Submission from ${details.rider.name} was rejected. Its reservation is released.`);
      setRejectionReason("");
      setRetry((current) => current + 1);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else {
        setError(requestError instanceof Error ? requestError.message : "Unable to reject the submission.");
      }
    } finally { setBusy(false); }
  }

  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="cash-returns" />
    <div className="admin-main">
      <AdminHeader user={user} section="Cash returns" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((open) => !open)} />
      <main className="admin-content bw-dash-view">
        <section className="admin-page-heading"><div><span className="admin-eyebrow">CASH RECONCILIATION</span><h1>Rider cash returns</h1><p>Review rider remittance submissions and record cash physically received by the platform.</p></div><div className="bw-row-gap-md"><Link href="/admin/financial-sheet" className="admin-primary-button">Open financial sheet</Link><div className="admin-live-tag"><i /> Ledger-backed records</div></div></section>
        {error && <div className="admin-error" role="alert"><div><strong>Cash reconciliation unavailable</strong><span>{error}</span></div><button type="button" onClick={() => setRetry((current) => current + 1)}>Try again</button></div>}
        {success && <p className="admin-cash-return-success" role="status">{success}</p>}
        <section className="admin-stats-grid admin-cash-return-stats" aria-label="Rider cash return totals">
          {(["pending", "confirmed", "rejected"] as const).map((key) => <article className="admin-stat-card" key={key}>
            <div className="admin-stat-top">{readable(key)} submissions</div>
            <strong className="admin-stat-value">{result ? result.summary[key]?.count ?? 0 : "—"}</strong>
            <small>{result ? formatMoney(result.summary[key]?.amount ?? 0) : "—"} recorded</small>
          </article>)}
        </section>
        <form className="admin-cash-return-filters" onSubmit={applySearch}>
          <label>Rider or order reference<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search rider, email, or order" maxLength={80} /></label>
          <label>Status<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); setSelectedId(""); setDetails(null); }}><option value="">All statuses</option><option value="PENDING">Pending</option><option value="CONFIRMED">Confirmed</option><option value="REJECTED">Rejected</option></select></label>
          <button type="submit" className="admin-primary-button">Search</button>
        </form>
        <section className="admin-cash-return-layout">
          <div className="admin-activity admin-cash-return-list">
            <div className="admin-section-heading"><div><span className="admin-eyebrow">RIDER SUBMISSIONS</span><h2>{result ? `${result.pagination.total} records` : loading ? "Loading records…" : "— records"}</h2></div></div>
            {loading ? <p className="admin-cash-return-empty" role="status">Loading cash submissions…</p>
              : result?.returns.length ? result.returns.map((record) => <button className={`admin-cash-return-row${selectedId === record.id ? " selected" : ""}`} type="button" key={record.id} onClick={() => { setSelectedId(record.id); setError(""); }}>
                <span><strong>{record.riderName}</strong><small>{record.riderEmail} · {new Date(record.submittedAt).toLocaleString()}</small><small>Orders: {record.allocations.map((item) => `#${item.orderReference}`).join(", ")}</small></span>
                <span><strong>{formatMoney(record.amount)}</strong><small className={`admin-cash-return-badge ${record.status.toLowerCase()}`}>{readable(record.status)}</small></span>
              </button>) : <p className="admin-cash-return-empty">No cash submissions match these filters.</p>}
            {result && result.pagination.totalPages > 1 && <nav className="admin-cash-return-pagination" aria-label="Cash return pages">
              <button type="button" disabled={!result.pagination.hasPreviousPage} onClick={() => { setSelectedId(""); setDetails(null); setPage((current) => current - 1); }}>Previous</button>
              <span>Page {page} of {result.pagination.totalPages}</span>
              <button type="button" disabled={!result.pagination.hasNextPage} onClick={() => { setSelectedId(""); setDetails(null); setPage((current) => current + 1); }}>Next</button>
            </nav>}
          </div>
          <aside className="admin-activity admin-cash-return-details">
            <div className="admin-section-heading"><div><span className="admin-eyebrow">RECONCILIATION DETAIL</span><h2>{details ? `${formatMoney(details.amount)} submission` : "Select a submission"}</h2></div></div>
            {detailsLoading && <p className="admin-cash-return-empty" role="status">Loading submission details…</p>}
            {!detailsLoading && details && <>
              <span className={`admin-cash-return-badge ${details.status.toLowerCase()}`}>{readable(details.status)}</span>
              <dl className="admin-cash-return-dl">
                <div><dt>Rider</dt><dd>{details.rider.name}</dd></div>
                <div><dt>Email / phone</dt><dd>{details.rider.email}<br />{details.rider.phone ?? "Phone unavailable"}</dd></div>
                <div><dt>Submitted</dt><dd>{new Date(details.submittedAt).toLocaleString()}</dd></div>
                <div><dt>Submission amount</dt><dd>{formatMoney(details.amount)}</dd></div>
                <div><dt>Total COD collected</dt><dd>{formatMoney(details.ledger.totalCollected)}</dd></div>
                <div><dt>Admin-confirmed returns</dt><dd>{formatMoney(details.ledger.confirmedReturns)}</dd></div>
                <div><dt>Pending reservations</dt><dd>{formatMoney(details.ledger.pendingReturns)}</dd></div>
                <div><dt>Available after reservations</dt><dd>{formatMoney(details.ledger.available)}</dd></div>
              </dl>
              {details.note && <p className="admin-cash-return-note"><strong>Rider note:</strong> {details.note}</p>}
              <section className="admin-cash-return-allocations">
                <h3>Collected delivery records</h3>
                {details.allocations.map((allocation) => <article key={allocation.collectionEventId}>
                  <strong>Order #{allocation.orderReference}</strong>
                  <span>{allocation.restaurantName} · Order {readable(allocation.orderStatus ?? "UNAVAILABLE")} · Delivery {readable(allocation.deliveryStatus ?? "UNAVAILABLE")}</span>
                  <span>Collected {formatMoney(allocation.collectedAmount)} · This return {formatMoney(allocation.amount)}</span>
                  {allocation.deliveryId && <small>Delivery {allocation.deliveryId}</small>}
                  <time>{new Date(allocation.collectedAt).toLocaleString()}</time>
                </article>)}
              </section>
              <section className="admin-cash-return-history"><h3>Audit history</h3><ol>{details.history.map((entry, index) => <li key={`${entry.status}-${entry.at}-${index}`}><strong>{readable(entry.status)} · {entry.actorRole}</strong><time>{new Date(entry.at).toLocaleString()}</time>{entry.reason && <small>{entry.reason}</small>}</li>)}</ol></section>
              {details.status === "PENDING" && <div className="admin-cash-return-actions">
                <button type="button" className="admin-primary-button" disabled={busy} onClick={() => setConfirmOpen(true)}>Confirm cash physically received · {formatMoney(details.amount)}</button>
                <label>Rejection reason<textarea value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} minLength={5} maxLength={1000} rows={3} placeholder="Explain why this submission is rejected." /></label>
                <button type="button" className="admin-cash-return-reject" disabled={busy || rejectionReason.trim().length < 5} onClick={() => void rejectSubmission()}>{busy ? "Updating…" : "Reject submission"}</button>
              </div>}
              {details.rejectionReason && <p className="admin-cash-return-note"><strong>Rejection reason:</strong> {details.rejectionReason}</p>}
            </>}
            {!detailsLoading && !details && <p className="admin-cash-return-empty">Select a rider submission to verify its cash allocation and audit history.</p>}
          </aside>
        </section>
        <footer className="admin-content-footer">Confirmation records the exact submitted amount only after physical receipt. Rejection releases the reserved amount to the rider’s available balance.</footer>
      </main>
    </div>
    {confirmOpen && details && <div className="admin-cash-return-modal-backdrop" role="presentation">
      <section className="admin-cash-return-modal" role="dialog" aria-modal="true" aria-labelledby="cash-return-confirm-title">
        <span className="admin-eyebrow">FINAL RECEIPT CHECK</span>
        <h2 id="cash-return-confirm-title">Confirm cash received?</h2>
        <p>Confirm that you physically received <strong>{formatMoney(details.amount)}</strong> from {details.rider.name}. This action is recorded in the immutable audit history.</p>
        <div><button type="button" disabled={busy} onClick={() => setConfirmOpen(false)}>Cancel</button><button type="button" className="admin-primary-button" disabled={busy} onClick={() => void confirmReceipt()}>{busy ? "Recording…" : "Yes, cash received"}</button></div>
      </section>
    </div>}
  </div>;
}
