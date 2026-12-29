"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { CancellationDialog } from "@/components/orders/CancellationDialog";
import { OrderItemSnapshotBreakdown } from "@/components/orders/OrderItemSnapshotBreakdown";
import { ApiError } from "@/services/apiClient";
import {
  cancelAdminOrder,
  confirmAdminCashReturn,
  getAdminOrder,
  issueAdminOrderRefund,
  listAdminOrders
} from "@/services/adminOrderService";
import type { AdminOrderDetails, AdminOrderList } from "@/services/adminOrderService";
import { logout } from "@/services/authService";
import { downloadAdminExportCsv } from "@/services/marketplaceService";
import {
  computeOrderConfiguredItemSavings,
  formatConfiguredDiscountPercent,
  formatDiscountWithAmount,
  formatPercentOff,
  summarizeConfiguredDiscounts
} from "@/utils/discount";
import "@/app/admin/orders/orders.css";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const formatMoney = (cents: number) => money.format(cents / 100);
const readable = (value: string) => value.replaceAll("_", " ");

function refundableBalance(details: AdminOrderDetails): number {
  const refunded = details.payment.history
    .filter((event) => ["PAYMENT_REFUNDED", "PAYMENT_PARTIALLY_REFUNDED"].includes(event.eventType))
    .reduce((total, event) => total + event.amount, 0);
  return Math.max(0, details.payment.payableAmount - refunded);
}

function canIssueRefund(details: AdminOrderDetails): boolean {
  return details.payment.paymentMethod === "STRIPE" &&
    ["PAID", "PARTIALLY_REFUNDED"].includes(details.payment.paymentStatus) &&
    ["DELIVERED", "COMPLETED", "CANCELLED"].includes(details.status) &&
    refundableBalance(details) > 0;
}

function configuredItemSavings(details: AdminOrderDetails): number {
  return computeOrderConfiguredItemSavings(details.items, details.offerSnapshots);
}

export default function AdminOrdersPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [result, setResult] = useState<AdminOrderList | null>(null);
  const [details, setDetails] = useState<AdminOrderDetails | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [cancellationDialogOpen, setCancellationDialogOpen] = useState(false);
  const [cashReturnDialogOpen, setCashReturnDialogOpen] = useState(false);
  const [refundFormOpen, setRefundFormOpen] = useState(false);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login?next=%2Fadmin%2Forders");
      return;
    }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") { setForbidden(true); return; }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setResult(null);
    listAdminOrders({ page, limit: 20, ...(appliedSearch ? { search: appliedSearch } : {}), ...(status ? { status } : {}) }, controller.signal)
      .then(setResult)
      .catch((requestError) => {
        if (requestError instanceof ApiError && requestError.status === 401) {
          clearUser();
          router.replace("/login");
        } else if (requestError instanceof ApiError && requestError.status === 403) {
          setForbidden(true);
        } else if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load orders.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [appliedSearch, clearUser, page, retry, router, sessionLoading, status, user]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setDetailsLoading(true);
    setDetails(null);
    getAdminOrder(selectedId, controller.signal).then(setDetails).catch((requestError) => {
      if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setError(requestError instanceof Error ? requestError.message : "Unable to load order details.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setDetailsLoading(false);
    });
    return () => controller.abort();
  }, [selectedId, retry]);

  useEffect(() => {
    setRefundFormOpen(false);
    setRefundAmount("");
    setRefundReason("");
  }, [selectedId]);

  async function reloadSelected() {
    setRetry((current) => current + 1);
  }

  async function signOut() {
    setLoggingOut(true);
    try { await logout(); clearUser(); router.replace("/login"); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Unable to sign out."); }
    finally { setLoggingOut(false); }
  }

  async function cancelOrder(reason: string, confirmed: boolean) {
    if (!details?.canCancel) return;
    const exceptionalPickup = details.requiresNotHandedOffConfirmation;
    if (exceptionalPickup && !confirmed) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      const cancellation = await cancelAdminOrder(details.id, reason, exceptionalPickup);
      setSuccess(`Order #${cancellation.orderReference} was cancelled and audited.`);
      setCancellationDialogOpen(false);
      await reloadSelected();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to cancel this order.");
    } finally { setBusy(false); }
  }

  async function returnCash(reason: string, confirmed: boolean) {
    if (!details || details.payment.cashReturnStatus !== "RETURN_DUE") return;
    const amount = details.payment.payableAmount;
    if (!confirmed) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      const returned = await confirmAdminCashReturn(details.id, amount, reason);
      setSuccess(`${formatMoney(returned.returnedAmount)} cash return was recorded.`);
      setCashReturnDialogOpen(false);
      await reloadSelected();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to record the cash return.");
    } finally { setBusy(false); }
  }

  async function submitOrderRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!details || !canIssueRefund(details)) return;
    const dollars = Number(refundAmount);
    const amountCents = Math.round(dollars * 100);
    if (!Number.isFinite(dollars) || !Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > refundableBalance(details)) {
      setError("Enter a valid refund amount within the remaining refundable balance.");
      return;
    }
    if (refundReason.trim().length < 5) {
      setError("Enter a refund reason with at least 5 characters.");
      return;
    }
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const refund = await issueAdminOrderRefund(details.id, amountCents, refundReason.trim());
      if (refund.status === "FAILED") {
        setError(refund.failureReason || "Stripe could not complete this refund.");
      } else {
        setSuccess(`${formatMoney(refund.amount)} refund ${refund.status.toLowerCase().replaceAll("_", " ")} for Order #${details.orderReference}.`);
      }
      setRefundFormOpen(false);
      setRefundAmount("");
      setRefundReason("");
      await reloadSelected();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to issue this order refund.");
    } finally {
      setBusy(false);
    }
  }

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSelectedId("");
    setDetails(null);
    setAppliedSearch(search.trim());
  }

  if (sessionLoading || !user) return <AdminSessionLoading description="Checking administrator access…" />;
  if (forbidden || (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN")) return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><p>Order cancellation and return reporting are restricted to Super Admins.</p><Link className="admin-primary-button" href="/">Return to BiteWay</Link></section></main>;

  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="orders" />
    <div className="admin-main">
      <AdminHeader user={user} section="Orders" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((open) => !open)} />
      <main className="admin-content bw-dash-view">
        <section className="admin-page-heading"><div><span className="admin-eyebrow">ORDER OPERATIONS</span><h1>Orders</h1><p>Search orders, inspect payment history, issue eligible refunds, and record confirmed cash returns.</p></div><div className="bw-row-gap-md"><button type="button" className="admin-primary-button" onClick={() => void downloadAdminExportCsv("orders").catch((err) => setError(err instanceof Error ? err.message : "Export failed."))}>Export Orders CSV</button><div className="admin-live-tag"><i /> Database records</div></div></section>
        {error && <div className="admin-error" role="alert"><div><strong>Order action unavailable</strong><span>{error}</span></div><button onClick={() => setRetry((current) => current + 1)}>Try again</button></div>}
        {success && <p className="admin-order-success" role="status">{success}</p>}
        <section className="bw-kpi-grid" aria-label="Order listing summary">
          <article className="bw-kpi-card"><span>Matching Orders</span><strong>{result ? result.pagination.total : loading ? "…" : 0}</strong><small>{status ? readable(status) : "All order statuses"}</small></article>
          <article className="bw-kpi-card"><span>Current Page</span><strong>{result ? `${page} / ${Math.max(1, result.pagination.totalPages)}` : "1"}</strong><small>{result?.orders.length ?? 0} orders shown</small></article>
          <article className="bw-kpi-card"><span>Active Inspect</span><strong>{details ? `#${details.orderReference}` : "None"}</strong><small>{details ? `${details.payment.paymentMethod} · ${readable(details.status)}` : "Select an order below"}</small></article>
          <article className="bw-kpi-card"><span>Search Scope</span><strong>{appliedSearch || "All"}</strong><small>{status ? `Status: ${readable(status)}` : "Unfiltered feed"}</small></article>
        </section>
        <form className="admin-order-filters" onSubmit={applySearch}>
          <label>Order number / coupon<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search reference or coupon" maxLength={80} /></label>
          <label>Status<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); setSelectedId(""); setDetails(null); }}><option value="">All statuses</option>{["PLACED", "ACCEPTED", "PREPARING", "READY", "COMPLETED", "DELIVERED", "CANCELLED"].map((item) => <option value={item} key={item}>{readable(item)}</option>)}</select></label>
          <button type="submit" className="admin-primary-button">Search</button>
        </form>
        <section className="admin-order-layout">
          <div className="admin-activity admin-order-list">
            <div className="admin-section-heading"><div><span className="admin-eyebrow">ORDER RECORDS</span><h2>{result ? `${result.pagination.total} orders` : loading ? "Loading orders…" : "— orders"}</h2></div></div>
            {loading ? <p className="admin-order-empty" role="status">Loading orders…</p>
              : result?.orders.length ? result.orders.map((order) => <button type="button" className={`admin-order-row${selectedId === order.id ? " selected" : ""}`} key={order.id} onClick={() => setSelectedId(order.id)}>
                <span><strong>Order #{order.orderReference}</strong><small>{order.restaurantName} · {order.type}{order.couponCode ? ` · Coupon: ${order.couponCode}` : ""} · {new Date(order.createdAt).toLocaleString()}</small></span>
                <span><strong>{formatMoney(order.total)}</strong><small>{readable(order.status)} · {readable(order.paymentStatus)} · {readable(order.cashReturnStatus)}</small></span>
              </button>) : <p className="admin-order-empty">No orders match these filters.</p>}
            {result && result.pagination.totalPages > 1 && <nav className="admin-order-pagination" aria-label="Order pages">
              <button type="button" disabled={!result.pagination.hasPreviousPage} onClick={() => { setSelectedId(""); setDetails(null); setPage((current) => current - 1); }}>Previous</button><span>Page {page} of {result.pagination.totalPages}</span><button type="button" disabled={!result.pagination.hasNextPage} onClick={() => { setSelectedId(""); setDetails(null); setPage((current) => current + 1); }}>Next</button>
            </nav>}
          </div>
          <aside className="admin-activity admin-order-details">
            <div className="admin-section-heading"><div><span className="admin-eyebrow">ORDER & AUDIT</span><h2>{details ? `Order #${details.orderReference}` : "Order details"}</h2></div></div>
            {detailsLoading && <p className="admin-order-empty" role="status">Loading order details…</p>}
            {!detailsLoading && details && <>
              <dl><div><dt>Restaurant</dt><dd>{details.restaurantName}</dd></div><div><dt>Type / status</dt><dd>{details.type} · {readable(details.status)}</dd></div><div><dt>Amount</dt><dd>{formatMoney(details.total)}</dd></div>{(details.couponCode || details.discountCents > 0) && <div><dt>Coupon</dt><dd>{details.couponCode ?? "Auto discount"}{details.discountCents > 0 ? ` (-${formatMoney(details.discountCents)})` : ""}</dd></div>}<div><dt>Payment</dt><dd>{details.payment.paymentMethod} · {readable(details.payment.paymentStatus)}</dd></div><div><dt>Delivery</dt><dd>{details.delivery ? `${readable(details.delivery.deliveryStatus)} · ${readable(details.delivery.assignmentStatus)}` : "Not applicable"}</dd></div><div><dt>Cash return</dt><dd>{readable(details.payment.cashReturnStatus)}</dd></div>{details.payment.cashReturnedAt && <div><dt>Cash returned at</dt><dd>{new Date(details.payment.cashReturnedAt).toLocaleString()}</dd></div>}</dl>
              <section className="admin-order-section"><h3>Items</h3>{details.items.map((item, index) => {
                const appliedItemOffer = details.offerSnapshots
                  .flatMap((offer) => offer.items.map((offerItem) => ({ offerTitle: offer.offerTitle, ...offerItem })))
                  .find((offerItem) => offerItem.menuItemId === item.menuItemId);
                const configuredDiscount = formatConfiguredDiscountPercent(item.discountPercent);
                const itemSavingsCents = item.itemDiscountCents && item.itemDiscountCents > 0
                  ? item.itemDiscountCents
                  : Math.max(0, (item.originalUnitPrice ?? item.unitPrice) * item.quantity - item.lineTotal);
                const originalLineTotal = Math.max(
                  (item.originalUnitPrice ?? item.unitPrice) * item.quantity,
                  item.lineTotal + itemSavingsCents
                );
                const finalLineTotal = appliedItemOffer?.finalLineTotalCents ?? item.lineTotal;
                const savingsCents = (appliedItemOffer?.discountCents ?? 0) + itemSavingsCents;
                const linePctLabel = appliedItemOffer
                  ? formatPercentOff(appliedItemOffer.discountCents, appliedItemOffer.originalLineTotalCents)
                  : configuredDiscount;
                return <div key={`${item.itemName}-${index}`}>
                  <p>
                    {item.quantity} × {item.itemName}
                    {configuredDiscount
                      ? ` · ${formatDiscountWithAmount(itemSavingsCents, configuredDiscount, formatMoney)}`
                      : ""}{" "}
                    · {savingsCents > 0 ? <><s>{formatMoney(originalLineTotal)}</s> {formatMoney(finalLineTotal)}</> : formatMoney(finalLineTotal)}
                    {savingsCents > 0 && (
                      <small className="admin-order-item-discount">
                        {" "}
                        {appliedItemOffer?.offerTitle ? `${appliedItemOffer.offerTitle}: ` : ""}
                        {formatDiscountWithAmount(savingsCents, linePctLabel, formatMoney)}
                      </small>
                    )}
                  </p>
                  <OrderItemSnapshotBreakdown
                    basePriceCents={item.basePriceCents}
                    selectedOptions={item.selectedOptions}
                    specialInstructions={item.specialInstructions}
                    quantity={item.quantity}
                    unitPriceCents={item.unitPrice}
                  />
                </div>;
              })}</section>
              {details.offerSnapshots.length > 0 && (
                <section className="admin-order-section">
                  <h3>Applied offers</h3>
                  {details.offerSnapshots.map((offer) => {
                    const offerPct =
                      formatPercentOff(
                        offer.discountCents,
                        offer.items.reduce((sum, item) => sum + item.originalLineTotalCents, 0) || details.subtotal
                      ) ?? (offer.discountType === "PERCENT" ? `${offer.discountValue}% off` : null);
                    return (
                      <p key={offer.offerId}>
                        {offer.offerTitle} · {formatDiscountWithAmount(offer.discountCents, offerPct, formatMoney)}
                      </p>
                    );
                  })}
                </section>
              )}
              <section className="admin-order-section">
                <h3>Price breakdown</h3>
                {(() => {
                  const configuredSummary = summarizeConfiguredDiscounts(details.items.map((item) => item.discountPercent));
                  const configuredSavings = configuredItemSavings(details);
                  const originalItemsSubtotal = details.subtotal + configuredSavings;
                  const couponOriginalBase =
                    details.offerSnapshots.reduce(
                      (total, offer) => total + offer.items.reduce((sum, item) => sum + item.originalLineTotalCents, 0),
                      0
                    ) || details.subtotal;
                  const couponPct = formatPercentOff(details.discountCents, couponOriginalBase);
                  return (
                    <>
                      {(configuredSummary || configuredSavings > 0) && (
                        <p className="csp-inline-238c9625e404">
                          <span>Configured item offers</span>
                          <strong>{formatDiscountWithAmount(configuredSavings, configuredSummary, formatMoney)}</strong>
                        </p>
                      )}
                      <p className="csp-inline-238c9625e404">
                        <span>Subtotal</span>
                        <strong>
                          {configuredSavings > 0
                            ? <><s>{formatMoney(originalItemsSubtotal)}</s> {formatMoney(details.subtotal)}</>
                            : formatMoney(details.subtotal)}
                        </strong>
                      </p>
                      <p className="csp-inline-238c9625e404"><span>Delivery fee</span><strong>{(details.deliveryFee ?? 0) > 0 ? formatMoney(details.deliveryFee ?? 0) : "Free"}</strong></p>
                      {(details.platformFeeCents ?? 0) > 0 && <p className="csp-inline-238c9625e404"><span>Platform fee</span><strong>{formatMoney(details.platformFeeCents ?? 0)}</strong></p>}
                      {(details.taxCents ?? 0) > 0 && <p className="csp-inline-238c9625e404"><span>Tax</span><strong>{formatMoney(details.taxCents ?? 0)}</strong></p>}
                      {details.offerSnapshots.map((offer) => {
                        const offerPct =
                          formatPercentOff(
                            offer.discountCents,
                            offer.items.reduce((sum, item) => sum + item.originalLineTotalCents, 0) || details.subtotal
                          ) ?? (offer.discountType === "PERCENT" ? `${offer.discountValue}% off` : null);
                        return (
                          <p key={`bd-${offer.offerId}`} className="csp-inline-fa5b228c67fa">
                            <span>Offer ({offer.offerTitle})</span>
                            <strong>{formatDiscountWithAmount(offer.discountCents, offerPct, formatMoney)}</strong>
                          </p>
                        );
                      })}
                      {(details.discountCents > 0 || details.couponCode) && (
                        <p className="csp-inline-fa5b228c67fa">
                          <span>Coupon / Discount{details.couponCode ? ` (${details.couponCode})` : ""}</span>
                          <strong>{formatDiscountWithAmount(details.discountCents, couponPct, formatMoney)}</strong>
                        </p>
                      )}
                      <p className="csp-inline-295f0a4c028f">
                        <strong>Total</strong>
                        <strong>{formatMoney(details.total)}</strong>
                      </p>
                    </>
                  );
                })()}
              </section>
              <section className="admin-order-section admin-order-timeline"><h3>Lifecycle timeline</h3>{details.timeline.length ? <ol>{details.timeline.map((event) => <li className={`timeline-${event.state.toLowerCase()}`} key={event.id}><strong>{event.label}</strong><time>{event.at ? new Date(event.at).toLocaleString() : event.state === "UPCOMING" ? "Not yet" : "Time unavailable"}</time><small>{readable(event.status)}{event.actorRole ? ` · ${readable(event.actorRole)}` : ""}</small>{event.reason && <small>{event.reason}</small>}</li>)}</ol> : <p>No lifecycle events are recorded.</p>}</section>
              {details.cancellation && <section className="admin-order-cancellation"><h3>Cancellation audit metadata</h3><p><strong>{details.cancellation.actorRole}</strong> · actor {details.cancellation.actorId}</p><small>{readable(details.cancellation.previousOrderStatus)} → CANCELLED · delivery {details.cancellation.deliveryStatusAtCancellation ?? "none"} · assignment {details.cancellation.assignmentStatusAtCancellation ?? "none"} · payment {details.cancellation.paymentStatusAtCancellation ?? "unknown"} · cash return {readable(details.cancellation.cashReturnStatusAtCancellation)}</small>{details.cancellation.confirmNotHandedOff && <small>Admin attested food was not handed off.</small>}</section>}
              <section className="admin-order-section"><h3>Payment audit</h3>{details.payment.history.length ? details.payment.history.map((event) => <article key={event.id}><strong>{readable(event.eventType)} · {formatMoney(event.amount)}</strong><span>{event.actorRole} · actor {event.actorId} · {new Date(event.occurredAt).toLocaleString()}</span>{event.reason && <small>{event.reason}</small>}</article>) : <p>No payment ledger events.</p>}</section>
              <div className="admin-order-actions">
                {details.canCancel && <button className="admin-primary-button" type="button" disabled={busy} onClick={() => { setError(""); setCancellationDialogOpen(true); }}>Cancel order</button>}
                {details.payment.cashReturnStatus === "RETURN_DUE" && <button className="admin-primary-button admin-return-button" type="button" disabled={busy} onClick={() => { setError(""); setCashReturnDialogOpen(true); }}>Confirm full cash return · {formatMoney(details.payment.payableAmount)}</button>}
                {user.role === "SUPER_ADMIN" && canIssueRefund(details) && <button
                  className="admin-primary-button admin-refund-button"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setRefundAmount((refundableBalance(details) / 100).toFixed(2));
                    setRefundReason("");
                    setRefundFormOpen(true);
                  }}
                >
                  Refund order
                </button>}
              </div>
              {user.role === "SUPER_ADMIN" && refundFormOpen && canIssueRefund(details) && <form className="admin-order-section admin-order-refund-form" onSubmit={(event) => void submitOrderRefund(event)}>
                <h3>Refund to original payment method</h3>
                <p>Refundable balance: {formatMoney(refundableBalance(details))}. The refund will be sent through Stripe and recorded in the order audit.</p>
                <label>Amount in USD<input type="number" min="0.01" step="0.01" max={(refundableBalance(details) / 100).toFixed(2)} value={refundAmount} onChange={(event) => setRefundAmount(event.target.value)} required /></label>
                <label>Reason<textarea minLength={5} maxLength={1000} value={refundReason} onChange={(event) => setRefundReason(event.target.value)} required /></label>
                <div className="admin-order-refund-actions">
                  <button className="admin-primary-button admin-refund-button" type="submit" disabled={busy}>{busy ? "Processing refund…" : "Confirm refund"}</button>
                  <button className="admin-order-refund-cancel" type="button" disabled={busy} onClick={() => setRefundFormOpen(false)}>Cancel</button>
                </div>
              </form>}
            </>}
            {!detailsLoading && !details && <p className="admin-order-empty">Select an order to inspect its lifecycle and audit history.</p>}
          </aside>
        </section>
        <footer className="admin-content-footer">Cash returns require confirmation of the full amount. Eligible Stripe refunds are issued to the original payment method by a Super Admin.</footer>
      </main>
    </div>
    <CancellationDialog
      open={cancellationDialogOpen && Boolean(details)}
      title={details ? `Cancel order #${details.orderReference}?` : "Cancel order?"}
      description={details?.requiresNotHandedOffConfirmation
        ? "Exceptional cancellation of a READY pickup is allowed only after you confirm the food was not handed to the customer."
        : "Cancellation is permitted only while the order remains eligible and before a delivery rider picks it up. This action is recorded in the admin audit log."}
      confirmLabel="Record cancellation"
      loading={busy}
      error={error}
      confirmationText={details?.requiresNotHandedOffConfirmation ? "I confirm the pickup order was not handed to the customer." : undefined}
      onClose={() => setCancellationDialogOpen(false)}
      onConfirm={(reason, confirmed) => void cancelOrder(reason, confirmed)}
    />
    <CancellationDialog
      open={cashReturnDialogOpen && Boolean(details)}
      title={details ? `Confirm cash return · ${formatMoney(details.payment.payableAmount)}` : "Confirm cash return"}
      description="Only the full, previously collected COD amount can be recorded. This creates an immutable ledger entry and changes payment status to REFUNDED."
      confirmLabel="Record cash returned"
      loading={busy}
      error={error}
      confirmationText="I confirm the full cash amount was actually returned to the customer."
      onClose={() => setCashReturnDialogOpen(false)}
      onConfirm={(reason, confirmed) => void returnCash(reason, confirmed)}
    />
  </div>;
}
