"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Header } from "@/components/layout/Header";
import { CancellationDialog } from "@/components/orders/CancellationDialog";
import { useAuth } from "@/components/auth/AuthProvider";
import { apiAssetUrl } from "@/services/apiClient";
import { AssetImage } from "@/components/common/AssetImage";
import { openLiveChatBox } from "@/services/floatingDockEvents";
import { cancelCustomerOrder, canShowOrderTracking, listCustomerOrders, needsStripePayment } from "@/services/orderService";
import type { CustomerOrder, CustomerOrderHistory } from "@/services/orderService";
import { formatConfiguredDiscountPercent, formatPercentOff } from "@/utils/discount";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function amount(cents: number) {
  return currency.format(cents / 100);
}

function orderDate(value: string) {
  return new Date(value).toLocaleString();
}

function OrderCard({ order, onCancel, cancelling }: { order: CustomerOrder; onCancel: (order: CustomerOrder) => void; cancelling: boolean }) {
  const itemCount = order.items.reduce((total, item) => total + item.quantity, 0);
  const paymentPending = needsStripePayment(order);
  return <article className="customer-order-card">
    <div className="customer-order-restaurant">
      {order.restaurant?.imageUrl
        ? <AssetImage path={order.restaurant.imageUrl} alt="" fallback={<span aria-hidden="true">B.</span>} />
        : <span aria-hidden="true">B.</span>}
      <div><strong>{order.restaurant?.name ?? "Restaurant unavailable"}</strong><small>#{order.orderReference} · {orderDate(order.createdAt)}</small></div>
      <span className="customer-order-status">{paymentPending ? "PAYMENT PENDING" : order.status.replaceAll("_", " ")}</span>
    </div>
    <div className="customer-order-card-content">
      <p>{itemCount} item{itemCount === 1 ? "" : "s"} · {order.items.map((item) => `${item.quantity} × ${item.itemName}${formatConfiguredDiscountPercent(item.discountPercent) ? ` (${formatConfiguredDiscountPercent(item.discountPercent)})` : ""}`).join(", ")}</p>
      <div className="customer-order-facts">
        <span>{order.type === "DELIVERY" ? "Delivery" : "Pickup"}</span>
        <span>{order.paymentMethod === "COD" ? order.type === "PICKUP" ? "Cash at pickup" : "Cash on delivery" : "Online"} · {order.paymentStatus.replaceAll("_", " ")}{order.paymentCollectionStatus === "COLLECTED" ? " · Cash confirmed" : order.paymentCollectionStatus === "UNVERIFIED" ? " · Payment unverified" : ""}</span>
        <strong>{amount(order.total)}{(order.discountCents ?? 0) > 0 && <small className="csp-inline-5225ca236bd7">Saved {amount(order.discountCents ?? 0)} · {formatPercentOff(
          order.discountCents ?? 0,
          order.offerSnapshots?.reduce((total, offer) => total + offer.items.reduce((sum, item) => sum + item.originalLineTotalCents, 0), 0) ||
            order.offerSnapshots?.[0]?.originalSubtotalCents ||
            order.subtotal
        )}</small>}</strong>
      </div>
      {order.cancellation && <p className="customer-order-muted">Cancelled {orderDate(order.cancellation.occurredAt)} · {order.cancellation.reason}</p>}
      {order.delivery?.deliveredAt && <p className="customer-order-delivered">Delivered {orderDate(order.delivery.deliveredAt)}</p>}
    </div>
    <div className="customer-order-actions">
      {paymentPending && <Link className="commerce-action" href={`/checkout?order_id=${encodeURIComponent(order.id)}`}>Resume payment</Link>}
      <Link className="commerce-action secondary" href={`/orders/${encodeURIComponent(order.id)}`}>View details</Link>
      {canShowOrderTracking(order) && <Link className="commerce-action" href={`/orders/${encodeURIComponent(order.id)}/track`}>{order.type === "PICKUP" ? "Track pickup" : "Track order"}</Link>}
      {order.type === "DELIVERY" && canShowOrderTracking(order) && (
        <button
          className="commerce-action secondary"
          type="button"
          onClick={() => openLiveChatBox({ channelType: "CUSTOMER_RIDER", orderId: order.id })}
        >
          Rider chat
        </button>
      )}
      <button
        className="commerce-action secondary"
        type="button"
        onClick={() => openLiveChatBox({ channelType: "CUSTOMER_SUPPORT", orderId: order.id })}
      >
        Support
      </button>
      {order.canCancel && <button className="commerce-action secondary" type="button" disabled={cancelling} onClick={() => onCancel(order)}>{cancelling ? "Cancelling…" : "Cancel order"}</button>}
    </div>
  </article>;
}

export default function CustomerOrdersPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, error: sessionError } = useAuth();
  const [result, setResult] = useState<CustomerOrderHistory | null>(null);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [cancellationMessage, setCancellationMessage] = useState("");
  const [cancellingId, setCancellingId] = useState("");
  const [cancellationTarget, setCancellationTarget] = useState<CustomerOrder | null>(null);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace("/login"); return; }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    listCustomerOrders({ page, limit: 10, ...(status ? { status } : {}) }, controller.signal)
      .then(setResult)
      .catch((requestError) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load your order history.");
        }
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [page, retry, router, sessionLoading, status, user]);

  async function cancelOrder(reason: string) {
    const order = cancellationTarget;
    if (!order?.canCancel) return;
    setCancellingId(order.id);
    setError("");
    setCancellationMessage("");
    try {
      const cancellation = await cancelCustomerOrder(order.id, reason);
      setResult((current) => current ? {
        ...current,
        orders: current.orders.map((item) => item.id === order.id ? {
          ...item,
          status: "CANCELLED",
          canCancel: false,
          cancellation: {
            previousOrderStatus: cancellation.previousOrderStatus,
            actorRole: cancellation.actorRole,
            reason: cancellation.reason,
            occurredAt: cancellation.occurredAt
          }
        } : item)
      } : current);
      setCancellationMessage(`Order #${order.orderReference} was cancelled.`);
      setCancellationTarget(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to cancel this order.");
    } finally {
      setCancellingId("");
    }
  }

  return <main className="commerce-page">
    <Header />
    <section className="commerce-shell customer-orders-shell">
      <Link className="commerce-back" href="/account">← My account</Link>
      <span className="commerce-eyebrow">YOUR BITEWAY</span>
      <h1>Order history</h1>
      <p>Review your orders, payment details, and delivery progress.</p>
      {cancellationMessage && <p className="commerce-success" role="status">{cancellationMessage}</p>}
      {sessionError && <p className="commerce-error" role="alert">{sessionError}</p>}
      <label className="customer-orders-filter">Filter by status
        <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
          <option value="">All orders</option>
          <option value="PLACED">Placed</option>
          <option value="ACCEPTED">Accepted</option>
          <option value="PREPARING">Preparing</option>
          <option value="READY">Ready</option>
          <option value="DELIVERED">Delivered</option>
          <option value="COMPLETED">Completed</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </label>
      {loading && <div className="commerce-empty" role="status">Loading your orders…</div>}
      {!loading && error && <div className="commerce-empty"><p className="commerce-error" role="alert">{error}</p><button className="commerce-action" type="button" onClick={() => setRetry((current) => current + 1)}>Try again</button></div>}
      {!loading && !error && result?.orders.length === 0 && <div className="commerce-empty"><h2>No orders found</h2><p>{status ? "No orders match this status." : "Your order history will appear here after your first order."}</p><Link className="commerce-action" href="/restaurants">Explore restaurants</Link></div>}
      {!loading && !error && Boolean(result?.orders.length) && <div className="customer-order-list">
        {result?.orders.map((order) => <OrderCard key={order.id} order={order} onCancel={(item) => { setError(""); setCancellationTarget(item); }} cancelling={cancellingId === order.id} />)}
      </div>}
      {!loading && result && result.pagination.totalPages > 1 && <nav className="customer-order-pagination" aria-label="Order history pages">
        <button type="button" className="commerce-action secondary" disabled={!result.pagination.hasPreviousPage} onClick={() => setPage((current) => current - 1)}>Previous</button>
        <span>Page {result.pagination.page} of {result.pagination.totalPages}</span>
        <button type="button" className="commerce-action secondary" disabled={!result.pagination.hasNextPage} onClick={() => setPage((current) => current + 1)}>Next</button>
      </nav>}
    </section>
    <CancellationDialog
      open={Boolean(cancellationTarget)}
      title={cancellationTarget ? `Cancel order #${cancellationTarget.orderReference}?` : "Cancel order?"}
      description="Customers may cancel only while an order is still PLACED, before the restaurant accepts it. This action will be recorded in the order history."
      confirmLabel="Cancel order"
      loading={Boolean(cancellationTarget && cancellingId === cancellationTarget.id)}
      error={error}
      onClose={() => setCancellationTarget(null)}
      onConfirm={(reason) => void cancelOrder(reason)}
    />
  </main>;
}
