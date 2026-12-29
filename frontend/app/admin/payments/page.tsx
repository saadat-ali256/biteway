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
  decideAdminRefundRequest,
  approveAdminRestaurantPayout,
  rejectAdminRestaurantPayout,
  getAdminPaymentDetails,
  listAdminPayments,
  listAdminRefundRequests,
  listAdminRestaurantPayoutRequests
} from "@/services/adminPaymentService";
import type { AdminPaymentDetails, AdminPaymentList, AdminRefundRequest, AdminRestaurantPayoutList, AdminRestaurantPayoutRequest } from "@/services/adminPaymentService";
import { logout } from "@/services/authService";
import { downloadAdminExportCsv } from "@/services/marketplaceService";
import "@/app/admin/payments/payments.css";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const formatMoney = (cents: number) => money.format(cents / 100);
const readable = (value: string) => value.replaceAll("_", " ");

export default function AdminPaymentsPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [result, setResult] = useState<AdminPaymentList | null>(null);
  const [details, setDetails] = useState<AdminPaymentDetails | null>(null);
  const [refundRequests, setRefundRequests] = useState<AdminRefundRequest[]>([]);
  const [selectedRefundId, setSelectedRefundId] = useState("");
  const [refundReviewReason, setRefundReviewReason] = useState("");
  const [refundWorking, setRefundWorking] = useState(false);
  const [refundNotice, setRefundNotice] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("");
  const [restaurantId, setRestaurantId] = useState("");
  const [collectionType, setCollectionType] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [payoutRequests, setPayoutRequests] = useState<AdminRestaurantPayoutRequest[]>([]);
  const [payoutPagination, setPayoutPagination] = useState<AdminRestaurantPayoutList["pagination"] | null>(null);
  const [payoutPage, setPayoutPage] = useState(1);
  const [selectedPayoutId, setSelectedPayoutId] = useState("");
  const [payoutReference, setPayoutReference] = useState("");
  const [payoutMethod, setPayoutMethod] = useState<"BANK_TRANSFER" | "CHECK" | "CASH" | "OTHER">("BANK_TRANSFER");
  const [paidAt, setPaidAt] = useState("");
  const [payoutReason, setPayoutReason] = useState("");
  const [payoutWorking, setPayoutWorking] = useState(false);
  const [payoutNotice, setPayoutNotice] = useState("");
  const [payoutConfirmed, setPayoutConfirmed] = useState(false);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login?next=%2Fadmin%2Fpayments");
      return;
    }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") { setForbidden(true); return; }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setResult(null);
    listAdminPayments({
      page,
      limit: 20,
      ...(appliedSearch ? { search: appliedSearch } : {}),
      ...(paymentMethod ? { paymentMethod } : {}),
      ...(paymentStatus ? { paymentStatus } : {}),
      ...(restaurantId ? { restaurantId } : {}),
      ...(collectionType ? { collectionType } : {}),
      ...(fromDate ? { fromDate } : {}),
      ...(toDate ? { toDate } : {})
    }, controller.signal).then((data) => {
      setResult(data);
    }).catch((requestError) => {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (requestError instanceof ApiError && requestError.status === 403) {
        setForbidden(true);
      } else if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setError(requestError instanceof Error ? requestError.message : "Unable to load payment records.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [appliedSearch, clearUser, collectionType, fromDate, page, paymentMethod, paymentStatus, restaurantId, retry, router, sessionLoading, toDate, user]);

  useEffect(() => {
    if (sessionLoading || !user || (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN")) return;
    const controller = new AbortController();
    listAdminRefundRequests(controller.signal).then(setRefundRequests).catch((requestError) => {
      if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setError(requestError instanceof Error ? requestError.message : "Unable to load refund requests.");
      }
    });
    return () => controller.abort();
  }, [retry, sessionLoading, user]);

  useEffect(() => {
    if (sessionLoading || !user || (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN")) return;
    const controller = new AbortController();
    listAdminRestaurantPayoutRequests(payoutPage, 20, controller.signal).then((data) => {
      setPayoutRequests(data.requests);
      setPayoutPagination(data.pagination);
    }).catch((requestError) => {
      if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setError(requestError instanceof Error ? requestError.message : "Unable to load payout requests.");
      }
    });
    return () => controller.abort();
  }, [payoutPage, retry, sessionLoading, user]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setDetailsLoading(true);
    setDetails(null);
    getAdminPaymentDetails(selectedId, controller.signal).then(setDetails).catch((requestError) => {
      if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setError(requestError instanceof Error ? requestError.message : "Unable to load payment details.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setDetailsLoading(false);
    });
    return () => controller.abort();
  }, [selectedId]);

  if (sessionLoading || !user) return <AdminSessionLoading description="Checking administrator access…" />;
  if (forbidden || (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN")) return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><p>Payment reporting is restricted to authorized administrators.</p><Link className="admin-primary-button" href="/">Return to BiteWay</Link></section></main>;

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

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSelectedId("");
    setDetails(null);
    setAppliedSearch(search.trim());
  }

  async function reviewRefund(decision: "approve" | "reject") {
    if (!selectedRefundId || refundReviewReason.trim().length < 5) return;
    setRefundWorking(true);
    setError("");
    setRefundNotice("");
    try {
      const request = await decideAdminRefundRequest(selectedRefundId, decision, refundReviewReason.trim());
      setRefundNotice(decision === "approve"
        ? `Refund request ${request.status.toLowerCase().replaceAll("_", " ")}.`
        : "Refund request rejected and recorded.");
      setSelectedRefundId("");
      setRefundReviewReason("");
      setRetry((current) => current + 1);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to update the refund request.");
    } finally {
      setRefundWorking(false);
    }
  }

  async function reviewPayout(decision: "approve" | "reject") {
    if (!selectedPayoutId || payoutReason.trim().length < 5) return;
    if (decision === "approve" && (!payoutConfirmed || !payoutReference.trim() || !paidAt)) return;
    setPayoutWorking(true);
    setError("");
    setPayoutNotice("");
    try {
      if (decision === "approve") {
        await approveAdminRestaurantPayout({
          payoutId: selectedPayoutId,
          payoutReference: payoutReference.trim(),
          payoutMethod,
          paidAt,
          reason: payoutReason.trim()
        });
        setPayoutNotice("Payout approved and recorded. No automatic transfer was made.");
      } else {
        await rejectAdminRestaurantPayout(selectedPayoutId, payoutReason.trim());
        setPayoutNotice("Payout rejected and no balance was deducted.");
      }
      setSelectedPayoutId("");
      setPayoutReference("");
      setPaidAt("");
      setPayoutReason("");
      setPayoutConfirmed(false);
      setRetry((current) => current + 1);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to update the payout request.");
    } finally {
      setPayoutWorking(false);
    }
  }

  return <div className="admin-shell admin-payments">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="payments" />
    <div className="admin-main">
      <AdminHeader user={user} menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((open) => !open)} />
      <main className="admin-content bw-dash-view">
        <section className="admin-page-heading"><div><span className="admin-eyebrow">FINANCIAL REPORTING</span><h1>Payments</h1><p>Payment states and cash collection records from the order ledger.</p></div><div className="bw-row-gap-md"><Link href="/admin/financial-sheet" className="admin-primary-button">Open financial sheet</Link><button type="button" className="restaurant-action-secondary" onClick={() => void downloadAdminExportCsv("payments").catch((err) => setError(err instanceof Error ? err.message : "Export failed."))}>Payments CSV</button><button type="button" className="restaurant-action-secondary" onClick={() => void downloadAdminExportCsv("commissions").catch((err) => setError(err instanceof Error ? err.message : "Export failed."))}>Commissions CSV</button><div className="admin-live-tag"><i /> Database records</div></div></section>
        {error && <div className="admin-error" role="alert"><div><strong>Payment data unavailable</strong><span>{error}</span></div><button onClick={() => setRetry((current) => current + 1)}>Try again</button></div>}
        <section className="admin-activity" aria-labelledby="refund-requests-heading">
          <div className="admin-section-heading"><div><span className="admin-eyebrow">CUSTOMER SUPPORT</span><h2 id="refund-requests-heading">Refund requests</h2></div></div>
          {refundNotice && <p className="admin-success" role="status">{refundNotice}</p>}
          {refundRequests.length === 0
            ? <p className="admin-payment-empty">No refund requests have been submitted.</p>
            : <div className="admin-payment-filters">
              <label>Request<select value={selectedRefundId} onChange={(event) => {
                setSelectedRefundId(event.target.value);
                setRefundReviewReason(refundRequests.find((request) => request.id === event.target.value)?.reviewReason ?? "");
              }}>
                <option value="">Select a refund request</option>
                {refundRequests.map((request) => <option value={request.id} key={request.id}>
                  Order #{request.orderReference} · {formatMoney(request.amount)} · {readable(request.status)}
                </option>)}
              </select></label>
              {selectedRefundId && (() => {
                const request = refundRequests.find((item) => item.id === selectedRefundId);
                if (!request) return null;
                return <div>
                  <p className="admin-payment-refund-reason"><strong>Customer reason:</strong> {request.reason}</p>
                  {request.failureReason && <p className="admin-error" role="alert">{request.failureReason}</p>}
                  {["PENDING", "PROCESSING"].includes(request.status) && <form onSubmit={(event) => {
                    event.preventDefault();
                    void reviewRefund("approve");
                  }}>
                    <label>Decision note<textarea value={refundReviewReason} onChange={(event) => setRefundReviewReason(event.target.value)} minLength={5} maxLength={1000} required /></label>
                    <div className="admin-payment-pagination">
                      <button type="submit" className="admin-primary-button" disabled={refundWorking || refundReviewReason.trim().length < 5}>
                        {refundWorking ? "Submitting…" : request.status === "PROCESSING" ? "Retry Stripe refund" : "Approve Stripe refund"}
                      </button>
                      {request.status === "PENDING" && <button type="button" disabled={refundWorking || refundReviewReason.trim().length < 5} onClick={() => void reviewRefund("reject")}>Reject request</button>}
                    </div>
                  </form>}
                  {request.status === "PROCESSING" && <p className="admin-payment-empty">Stripe is processing this refund. A later webhook will update the status.</p>}
                </div>;
              })()}
            </div>}
        </section>
        <section className="admin-activity" aria-labelledby="restaurant-payouts-heading">
          <div className="admin-section-heading"><div><span className="admin-eyebrow">MANUAL SETTLEMENTS</span><h2 id="restaurant-payouts-heading">Restaurant payout requests</h2></div></div>
          {payoutNotice && <p className="admin-success" role="status">{payoutNotice}</p>}
          {payoutRequests.length === 0
            ? <p className="admin-payment-empty">No restaurant payout requests have been submitted.</p>
            : <div className="admin-payment-filters">
              <label>Payout request<select value={selectedPayoutId} onChange={(event) => setSelectedPayoutId(event.target.value)}>
                <option value="">Select a payout request</option>
                {payoutRequests.map((request) => <option value={request.id} key={request.id}>{request.restaurantName} · {formatMoney(request.amountCents)} · {readable(request.status)}</option>)}
              </select></label>
              {selectedPayoutId && (() => {
                const request = payoutRequests.find((item) => item.id === selectedPayoutId);
                if (!request) return null;
                return <div>
                  <p><strong>Available balance:</strong> {formatMoney(request.balance?.availableCents ?? 0)} · <strong>Pending:</strong> {formatMoney(request.balance?.pendingCents ?? 0)} · <strong>Settled:</strong> {formatMoney(request.balance?.settledCents ?? 0)}</p>
                  {request.note && <p><strong>Restaurant note:</strong> {request.note}</p>}
                  {request.status === "PENDING" && <form onSubmit={(event) => { event.preventDefault(); void reviewPayout("approve"); }}>
                    <label>Payout reference<input value={payoutReference} onChange={(event) => setPayoutReference(event.target.value)} minLength={3} maxLength={200} required /></label>
                    <label>Payment method<select value={payoutMethod} onChange={(event) => setPayoutMethod(event.target.value as typeof payoutMethod)}><option value="BANK_TRANSFER">Bank transfer</option><option value="CHECK">Check</option><option value="CASH">Cash</option><option value="OTHER">Other</option></select></label>
                    <label>Manual payout date<input type="datetime-local" value={paidAt} onChange={(event) => setPaidAt(event.target.value)} required /></label>
                    <label>Approval/rejection reason<textarea value={payoutReason} onChange={(event) => setPayoutReason(event.target.value)} minLength={5} maxLength={1000} required /></label>
                    <label className="admin-payout-confirm"><input type="checkbox" checked={payoutConfirmed} onChange={(event) => setPayoutConfirmed(event.target.checked)} /> I confirm this manual payout was recorded and reference details are correct.</label>
                    <div className="admin-payment-pagination">
                      <button type="submit" className="admin-primary-button" disabled={payoutWorking || !payoutConfirmed || !payoutReference.trim() || !paidAt || payoutReason.trim().length < 5}>{payoutWorking ? "Recording…" : "Approve manual payout"}</button>
                      <button type="button" disabled={payoutWorking || payoutReason.trim().length < 5} onClick={() => void reviewPayout("reject")}>Reject request</button>
                    </div>
                  </form>}
                  {request.status !== "PENDING" && <p><strong>Reference:</strong> {request.payoutReference ?? "Not recorded"} · <strong>Reason:</strong> {request.reviewReason ?? "No reason recorded"}</p>}
                </div>;
              })()}
              {payoutPagination && payoutPagination.totalPages > 1 && <div className="admin-payment-pagination">
                <button type="button" disabled={!payoutPagination.hasPreviousPage} onClick={() => {
                  setSelectedPayoutId("");
                  setPayoutPage((current) => current - 1);
                }}>Previous</button>
                <span>Page {payoutPagination.page} of {payoutPagination.totalPages}</span>
                <button type="button" disabled={!payoutPagination.hasNextPage} onClick={() => {
                  setSelectedPayoutId("");
                  setPayoutPage((current) => current + 1);
                }}>Next</button>
              </div>}
            </div>}
        </section>
        <section className="admin-stats-grid admin-payment-summary" aria-label="Payment reconciliation totals">
          <article className="admin-stat-card"><div className="admin-stat-top">Delivery COD collected</div><strong className="admin-stat-value">{result ? formatMoney(result.summary.deliveryCodCollected) : "—"}</strong><small>Confirmed rider collection ledger events.</small></article>
          <article className="admin-stat-card"><div className="admin-stat-top">Pickup cash collected</div><strong className="admin-stat-value">{result ? formatMoney(result.summary.pickupCashCollected) : "—"}</strong><small>Confirmed restaurant pickup ledger events.</small></article>
          <article className="admin-stat-card"><div className="admin-stat-top">COD collected total</div><strong className="admin-stat-value">{result ? formatMoney(result.summary.totalCodCollected) : "—"}</strong><small>Delivery and restaurant pickup collections.</small></article>
          <article className="admin-stat-card"><div className="admin-stat-top">COD outstanding</div><strong className="admin-stat-value">{result ? formatMoney(result.summary.totalCodOutstanding) : "—"}</strong><small>COD without a recorded collection event.</small></article>
          <article className="admin-stat-card"><div className="admin-stat-top">Paid orders</div><strong className="admin-stat-value">{result ? result.summary.paidOrders : "—"}</strong><small>Confirmed by payment status or cash ledger.</small></article>
          <article className="admin-stat-card"><div className="admin-stat-top">Unpaid orders</div><strong className="admin-stat-value">{result ? result.summary.unpaidOrders : "—"}</strong><small>Unpaid, pending, or failed payment.</small></article>
          <article className="admin-stat-card"><div className="admin-stat-top">Unverified paid COD</div><strong className="admin-stat-value">{result ? result.summary.unverifiedPaidCodCount : "—"}</strong><small>Stored as paid without a matching collection event.</small></article>
          <article className="admin-stat-card"><div className="admin-stat-top">Platform commission earned</div><strong className="admin-stat-value">{result?.summary.commission ? formatMoney(result.summary.commission.earnedCommissionCents) : "—"}</strong><small>Configured platform commission on eligible restaurant food subtotal.</small></article>
          <article className="admin-stat-card"><div className="admin-stat-top">Commission reversals</div><strong className="admin-stat-value">{result?.summary.commission ? formatMoney(result.summary.commission.reversedCommissionCents) : "—"}</strong><small>Successful partial and full refund adjustments.</small></article>
          <article className="admin-stat-card"><div className="admin-stat-top">Net platform commission</div><strong className="admin-stat-value">{result?.summary.commission ? formatMoney(result.summary.commission.payableCommissionCents) : "—"}</strong><small>Earned minus reversed; no payout status is claimed.</small></article>
        </section>
        <form className="admin-payment-filters" onSubmit={applySearch}>
          <label>Order number<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search reference" maxLength={80} /></label>
          <label>Restaurant<select value={restaurantId} onChange={(event) => { setRestaurantId(event.target.value); setPage(1); setSelectedId(""); setDetails(null); }}><option value="">All restaurants</option>{result?.restaurants.map((restaurant) => <option value={restaurant.id} key={restaurant.id}>{restaurant.name}</option>)}</select></label>
          <label>Method<select value={paymentMethod} onChange={(event) => { setPaymentMethod(event.target.value); setPage(1); setSelectedId(""); setDetails(null); }}><option value="">All methods</option><option value="COD">Cash on delivery</option><option value="STRIPE">Stripe online</option></select></label>
          <label>Payment status<select value={paymentStatus} onChange={(event) => { setPaymentStatus(event.target.value); setPage(1); setSelectedId(""); setDetails(null); }}><option value="">All statuses</option><option value="UNPAID">Unpaid</option><option value="PENDING">Pending</option><option value="PAID">Paid</option><option value="PARTIALLY_REFUNDED">Partially refunded</option><option value="FAILED">Failed</option><option value="REFUNDED">Refunded</option></select></label>
          <label>Collection<select value={collectionType} onChange={(event) => { setCollectionType(event.target.value); setPage(1); setSelectedId(""); setDetails(null); }}><option value="">All collection states</option><option value="DELIVERY_COD">Delivery COD collected</option><option value="PICKUP_CASH">Pickup cash collected</option><option value="OUTSTANDING">COD outstanding</option><option value="UNVERIFIED">COD paid, unverified</option></select></label>
          <label>From date<input type="date" value={fromDate} onChange={(event) => { setFromDate(event.target.value); setPage(1); setSelectedId(""); setDetails(null); }} /></label>
          <label>To date<input type="date" value={toDate} onChange={(event) => { setToDate(event.target.value); setPage(1); setSelectedId(""); setDetails(null); }} /></label>
          <button type="submit" className="admin-primary-button">Search</button>
        </form>
        <section className="admin-payment-layout">
          <div className="admin-activity admin-payment-list">
            <div className="admin-section-heading"><div><span className="admin-eyebrow">ORDER PAYMENTS</span><h2>{result ? `${result.pagination.total} records` : loading ? "Loading records…" : "— records"}</h2></div></div>
            {loading ? <p className="admin-payment-empty" role="status">Loading payment records…</p>
              : result?.payments.length ? result.payments.map((record) => <button className={`admin-payment-row${selectedId === record.id ? " selected" : ""}`} type="button" key={record.id} onClick={() => setSelectedId(record.id)}>
                <span><strong>Order #{record.orderReference}</strong><small>{record.restaurantName} · {new Date(record.createdAt).toLocaleString()}</small></span>
                <span><strong>{formatMoney(record.payableAmount)}</strong><small>{record.paymentMethod === "COD" ? "COD" : "Stripe online"} · {readable(record.paymentStatus)} · {readable(record.collectionStatus)}</small></span>
              </button>) : <p className="admin-payment-empty">No payment records match these filters.</p>}
            {result && result.pagination.totalPages > 1 && <nav className="admin-payment-pagination" aria-label="Payment pages">
              <button type="button" disabled={!result.pagination.hasPreviousPage} onClick={() => { setSelectedId(""); setDetails(null); setPage((current) => current - 1); }}>Previous</button><span>Page {page} of {result.pagination.totalPages}</span><button type="button" disabled={!result.pagination.hasNextPage} onClick={() => { setSelectedId(""); setDetails(null); setPage((current) => current + 1); }}>Next</button>
            </nav>}
          </div>
          <aside className="admin-activity admin-payment-details">
            <div className="admin-section-heading"><div><span className="admin-eyebrow">AUDIT HISTORY</span><h2>{details ? `Order #${details.orderReference}` : "Payment details"}</h2></div></div>
            {detailsLoading && <p className="admin-payment-empty" role="status">Loading details…</p>}
            {!detailsLoading && details && <>
              <dl><div><dt>Restaurant</dt><dd>{details.restaurantName}</dd></div><div><dt>Amount payable</dt><dd>{formatMoney(details.payableAmount)}</dd></div><div><dt>Method</dt><dd>{details.paymentMethod === "COD" ? "Cash on delivery" : "Stripe online"}</dd></div><div><dt>Payment status</dt><dd>{readable(details.paymentStatus)}</dd></div><div><dt>Collection</dt><dd>{readable(details.collectionStatus)}{details.collectionType ? ` · ${readable(details.collectionType)}` : ""}</dd></div><div><dt>Order status</dt><dd>{readable(details.orderStatus)}</dd></div>{details.collectedAt && <div><dt>Collected at</dt><dd>{new Date(details.collectedAt).toLocaleString()}</dd></div>}</dl>
              {details.history.length ? <ol>{details.history.map((event) => <li key={event.id}><strong>{readable(event.eventType)}</strong><span>{formatMoney(event.amount)} · {readable(event.previousStatus ?? "Initial")} → {readable(event.newStatus)}</span><time>{new Date(event.occurredAt).toLocaleString()}</time><small>{event.actorRole} · {event.actorId}</small></li>)}</ol> : <p className="admin-payment-empty">No payment audit events are recorded for this historical order.</p>}
            </>}
            {!detailsLoading && !details && <p className="admin-payment-empty">Select an order to inspect its recorded payment history.</p>}
          </aside>
        </section>
        <footer className="admin-content-footer">Stripe refunds require configured server credentials. Customer card data remains on Stripe Checkout.</footer>
      </main>
    </div>
  </div>;
}
