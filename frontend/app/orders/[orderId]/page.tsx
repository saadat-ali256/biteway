"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Header } from "@/components/layout/Header";
import { CustomerStateBanner, SkeletonTwoColumnLayout } from "@/components/loading/CustomerSkeletons";
import { CancellationDialog } from "@/components/orders/CancellationDialog";
import { OrderItemSnapshotBreakdown } from "@/components/orders/OrderItemSnapshotBreakdown";
import { OrderReviewPrompt } from "@/components/orders/OrderReviewPrompt";
import { useAuth } from "@/components/auth/AuthProvider";
import { AssetImage } from "@/components/common/AssetImage";
import { openLiveChatBox } from "@/services/floatingDockEvents";
import {
  cancelCustomerOrder,
  canShowOrderTracking,
  getCustomerOrder,
  getCustomerPaymentDetails,
  listCustomerRefundRequests,
  needsStripePayment,
  reorderCustomerOrder
} from "@/services/orderService";
import type { CustomerOrder, CustomerPaymentDetails, CustomerRefundRequest } from "@/services/orderService";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";
import { computeOrderConfiguredItemSavings, formatConfiguredDiscountPercent, formatDiscountWithAmount, formatPercentOff, summarizeConfiguredDiscounts } from "@/utils/discount";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function amount(cents: number) {
  return currency.format(cents / 100);
}

function recordedDate(value: string | null, state: string) {
  if (value) return new Date(value).toLocaleString();
  return state === "UPCOMING" ? "Not yet" : "Time unavailable";
}

export default function OrderDetailsPage() {
  const params = useParams<{ orderId: string }>();
  const router = useRouter();
  const { user, loading: sessionLoading } = useAuth();
  const [order, setOrder] = useState<CustomerOrder | null>(null);
  const [payment, setPayment] = useState<CustomerPaymentDetails | null>(null);
  const [refundRequests, setRefundRequests] = useState<CustomerRefundRequest[]>([]);
  const [refundRequestsLoading, setRefundRequestsLoading] = useState(true);
  const [refundRequestsError, setRefundRequestsError] = useState("");
  const [paymentLoading, setPaymentLoading] = useState(true);
  const [paymentError, setPaymentError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [error, setError] = useState("");
  const [reordering, setReordering] = useState(false);
  const [reorderMessage, setReorderMessage] = useState("");
  const [reorderError, setReorderError] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancellationMessage, setCancellationMessage] = useState("");
  const [cancellationError, setCancellationError] = useState("");
  const [cancellationDialogOpen, setCancellationDialogOpen] = useState(false);
  const orderId = Array.isArray(params.orderId) ? params.orderId[0] : params.orderId;

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace(`/login?next=${encodeURIComponent(`/orders/${orderId}`)}`); return; }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setPaymentLoading(true);
    setPaymentError("");
    getCustomerOrder(orderId, controller.signal)
      .then((loadedOrder) => {
        if (!controller.signal.aborted) {
          setOrder(loadedOrder);
        }
      })
      .catch((requestError) => {
        if (!controller.signal.aborted && !(requestError instanceof Error && requestError.name === "AbortError")) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load this order.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
    getCustomerPaymentDetails(orderId, controller.signal)
      .then((loadedPayment) => {
        if (!controller.signal.aborted) {
          setPayment(loadedPayment);
        }
      })
      .catch((requestError) => {
        if (!controller.signal.aborted && !(requestError instanceof Error && requestError.name === "AbortError")) {
          setPaymentError(requestError instanceof Error ? requestError.message : "Unable to load payment information.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setPaymentLoading(false);
        }
      });
    let refundRequestSequence = 0;
    const loadRefundRequests = (signal?: AbortSignal) => {
      const sequence = ++refundRequestSequence;
      setRefundRequestsLoading(true);
      setRefundRequestsError("");
      return listCustomerRefundRequests(orderId, signal)
        .then((requests) => {
          if (!controller.signal.aborted && sequence === refundRequestSequence) setRefundRequests(requests);
        })
        .catch((requestError) => {
          if (!controller.signal.aborted && sequence === refundRequestSequence) {
            setRefundRequests([]);
            setRefundRequestsError(requestError instanceof Error ? requestError.message : "Unable to load refund history.");
          }
        })
        .finally(() => {
          if (!controller.signal.aborted && sequence === refundRequestSequence) setRefundRequestsLoading(false);
        });
    };
    void loadRefundRequests(controller.signal);
    const socket = acquireSharedSocket();
    if (socket.connected) {
      socket.emit("order:join", { orderId });
    }
    const onSocketConnect = () => {
      socket.emit("order:join", { orderId });
    };
    const onOrderStatus = (event: unknown) => {
      if (typeof event === "object" && event !== null && (event as { orderId?: string }).orderId === orderId) {
        getCustomerOrder(orderId).then((loaded) => { setOrder(loaded); setError(""); }).catch(() => {});
        getCustomerPaymentDetails(orderId).then((loaded) => { setPayment(loaded); setPaymentError(""); }).catch(() => {});
        void loadRefundRequests();
      }
    };
    socket.on("connect", onSocketConnect);
    socket.on("order:status", onOrderStatus);

    return () => {
      controller.abort();
      socket.emit("order:leave", { orderId });
      socket.off("connect", onSocketConnect);
      socket.off("order:status", onOrderStatus);
      releaseSharedSocket();
    };
  }, [orderId, retryCount, router, sessionLoading, user]);

  async function reorder() {
    if (!order) return;
    setReordering(true);
    setReorderError("");
    setReorderMessage("");
    try {
      const result = await reorderCustomerOrder(order.id);
      if (result.addedItems.length === 0) {
        setReorderError("None of the items from this order are currently available to reorder.");
        return;
      }
      const unavailable = result.unavailableItems.map((item) => item.itemName);
      setReorderMessage(unavailable.length
        ? `Available items were added to your cart. Unavailable: ${unavailable.join(", ")}.`
        : "All available items were added to your current cart at today's prices.");
    } catch (requestError) {
      setReorderError(requestError instanceof Error ? requestError.message : "Unable to reorder these items.");
    } finally {
      setReordering(false);
    }
  }

  async function cancelOrder(reason: string) {
    if (!order?.canCancel) return;
    setCancelling(true);
    setCancellationError("");
    setCancellationMessage("");
    try {
      const cancellation = await cancelCustomerOrder(order.id, reason);
      setOrder((current) => current ? {
        ...current,
        status: "CANCELLED",
        canCancel: false,
        cancellation: {
          previousOrderStatus: cancellation.previousOrderStatus,
          actorRole: cancellation.actorRole,
          reason: cancellation.reason,
          occurredAt: cancellation.occurredAt
        },
        timeline: [
          ...(current.timeline ?? []).filter((event) => event.key !== "CANCELLED"),
          {
            id: cancellation.id,
            key: "CANCELLED",
            type: "ORDER_CANCELLED",
            label: "Order cancelled",
            state: "CANCELLED",
            at: cancellation.occurredAt,
            status: "CANCELLED",
            actorRole: cancellation.actorRole,
            reason: cancellation.reason
          }
        ]
      } : current);
      setCancellationMessage(order.paymentMethod === "STRIPE" &&
        ["PAID", "PARTIALLY_REFUNDED"].includes(order.paymentStatus)
        ? "Your order was cancelled. A refund has been started to the original payment method; your bank or card provider may take a few business days to post it."
        : "Your order was cancelled.");
      setCancellationDialogOpen(false);
      getCustomerPaymentDetails(order.id).then(setPayment).catch(() => {});
      listCustomerRefundRequests(order.id)
        .then((requests) => {
          setRefundRequests(requests);
          setRefundRequestsError("");
        })
        .catch(() => {});
    } catch (requestError) {
      setCancellationError(requestError instanceof Error ? requestError.message : "Unable to cancel this order.");
    } finally {
      setCancelling(false);
    }
  }

  if (sessionLoading || loading) {
    return (
      <main className="commerce-page" aria-busy="true">
        <Header />
        <section className="commerce-shell customer-order-detail">
          <div className="bw-skel-line bw-skel-line--short bw-shimmer" />
          <SkeletonTwoColumnLayout />
        </section>
      </main>
    );
  }
  if (!order) {
    return (
      <main className="commerce-page">
        <Header />
        <section className="commerce-shell">
          <h1>Order unavailable</h1>
          <CustomerStateBanner
            title="Could not load order details"
            message={error || "This order could not be found."}
            onRetry={() => setRetryCount((c) => c + 1)}
            action={<Link className="commerce-action" href="/orders">Back to order history</Link>}
          />
        </section>
      </main>
    );
  }

  const address = order.deliveryAddressSnapshot;
  const paymentPending = needsStripePayment(order);
  const statusLabel = paymentPending ? "PAYMENT PENDING" : order.status.replaceAll("_", " ");
  return <main className="commerce-page">
    <Header />
    <section className="commerce-shell customer-order-detail">
      <Link className="commerce-back" href="/orders">← Order history</Link>
      <div className="customer-order-detail-heading">
        <div>
          <span className="commerce-eyebrow">{paymentPending ? "PAYMENT REQUIRED" : order.status === "PLACED" ? "ORDER CONFIRMED" : "ORDER DETAILS"}</span>
          <h1>Order #{order.orderReference}</h1>
          <p>{order.restaurant?.name ?? "Restaurant unavailable"} · {new Date(order.createdAt).toLocaleString()}</p>
          {order.scheduledFor && (
            <p className="csp-inline-260136796648">
              Scheduled for: {new Date(order.scheduledFor).toLocaleString()}
            </p>
          )}
          {paymentPending && (
            <p className="commerce-error csp-inline-338621b91104" role="status" >
              Payment is not complete, so this order has not been sent to the restaurant. Complete payment to confirm it.
            </p>
          )}
          {order.status === "PLACED" && !paymentPending && (
            <p className="commerce-success bw-order-success-banner csp-inline-338621b91104" role="status" >
              ✓ Your order has been confirmed with {order.restaurant?.name ?? "the restaurant"}.
            </p>
          )}
        </div>
        {order.restaurant?.imageUrl && <AssetImage path={order.restaurant.imageUrl} alt="" />}
      </div>

      {canShowOrderTracking(order) && (
        <div
          className="csp-inline-65656341f411"
        >
          <div>
            <strong className="csp-inline-c26b77703350">
              {order.delivery?.status
                ? `Live Status: ${order.delivery.status.replaceAll("_", " ")}`
                : `Order Status: ${order.status.replaceAll("_", " ")}`}
            </strong>
            <span className="csp-inline-116282df1e8e">
              {order.type === "PICKUP"
                ? order.status === "READY"
                  ? "Your order is ready at the restaurant counter for pickup."
                  : "Follow live kitchen preparation and pickup readiness status."
                : order.delivery?.rider
                  ? `Rider ${order.delivery.rider.name} is assigned — open the live map to watch your bike route.`
                  : "Follow live kitchen prep, rider match, and bike location on the interactive map."}
            </span>
          </div>
          <Link className="commerce-action" href={`/orders/${encodeURIComponent(order.id)}/track`}>
            {order.type === "PICKUP" ? "Track Pickup Status →" : "Live Track Rider Map →"}
          </Link>
        </div>
      )}

      <div className="customer-order-detail-grid">
        <div className="customer-order-detail-main">
          <section className="customer-order-panel">
            <div className="customer-order-panel-heading"><h2>Items</h2><span className="customer-order-status">{statusLabel}</span></div>
            <div className="customer-order-item-list">{order.items.map((item, index) => {
              const appliedItemOffer = (order.offerSnapshots ?? [])
                .flatMap((offer) => offer.items.map((offerItem) => ({ offerTitle: offer.offerTitle, ...offerItem })))
                .find((offerItem) => offerItem.menuItemId === item.menuItemId);
              return <article key={`${item.menuItemId ?? item.itemName}-${index}`}>
                <div>
                  <strong>{item.quantity} × {item.itemName}</strong>
                  {formatConfiguredDiscountPercent(item.discountPercent) && <small className="customer-order-item-discount">{formatConfiguredDiscountPercent(item.discountPercent)}</small>}
                  {item.description && <p>{item.description}</p>}
                  <OrderItemSnapshotBreakdown
                    basePriceCents={item.basePriceCents}
                    selectedOptions={item.selectedOptions}
                    specialInstructions={item.specialInstructions}
                    quantity={item.quantity}
                    unitPriceCents={item.unitPrice}
                  />
                  {appliedItemOffer && appliedItemOffer.discountCents > 0 && <small className="customer-order-item-discount">{appliedItemOffer.offerTitle}: −{amount(appliedItemOffer.discountCents)} · {formatPercentOff(appliedItemOffer.discountCents, appliedItemOffer.originalLineTotalCents)} · final {amount(appliedItemOffer.finalLineTotalCents)}</small>}
                </div>
                <span>{amount(appliedItemOffer?.finalLineTotalCents ?? item.lineTotal)}</span>
                <small>{amount(item.unitPrice)} each{appliedItemOffer && appliedItemOffer.discountCents > 0 ? " before offer" : ""}</small>
              </article>;
            })}</div>
            {(order.offerSnapshots ?? []).length > 0 && <div className="customer-order-totals">
              {(order.offerSnapshots ?? []).map((offer) => <div key={offer.offerId}>
                <span>{offer.offerTitle}</span>
                <strong>−{amount(offer.discountCents)} · {formatPercentOff(
                  offer.discountCents,
                  offer.items.reduce((sum, item) => sum + item.originalLineTotalCents, 0) || offer.originalSubtotalCents
                )}</strong>
              </div>)}
            </div>}
            {(() => {
              const configuredSummary = summarizeConfiguredDiscounts(order.items.map((item) => item.discountPercent));
              const configuredSavings = computeOrderConfiguredItemSavings(order.items, order.offerSnapshots ?? []);
              const originalItemsSubtotal = order.subtotal + configuredSavings;
              return (
                <div className="customer-order-totals">
                  {(configuredSummary || configuredSavings > 0) && (
                    <div>
                      <span>Configured item offers</span>
                      <strong>{formatDiscountWithAmount(configuredSavings, configuredSummary, amount)}</strong>
                    </div>
                  )}
                  <div>
                    <span>Subtotal</span>
                    <strong>
                      {configuredSavings > 0
                        ? <><s>{amount(originalItemsSubtotal)}</s> {amount(order.subtotal)}</>
                        : amount(order.subtotal)}
                    </strong>
                  </div>
                  <div><span>Delivery fee</span><strong>{amount(order.deliveryFee)}</strong></div>
                  {(order.platformFeeCents ?? 0) > 0 && <div><span>Platform fee</span><strong>{amount(order.platformFeeCents ?? 0)}</strong></div>}
                  {(order.taxCents ?? 0) > 0 && <div><span>Tax</span><strong>{amount(order.taxCents ?? 0)}</strong></div>}
                  {(order.discountCents ?? 0) > 0 && <div><span>Discount{order.couponCode ? ` (${order.couponCode})` : ""}</span><strong>−{amount(order.discountCents ?? 0)} · {formatPercentOff(
                    order.discountCents ?? 0,
                    order.offerSnapshots?.reduce((total, offer) => total + offer.items.reduce((sum, item) => sum + item.originalLineTotalCents, 0), 0) ||
                      order.offerSnapshots?.[0]?.originalSubtotalCents ||
                      order.subtotal
                  )}</strong></div>}
                  <div className="customer-order-grand-total"><span>Total</span><strong>{amount(order.total)}</strong></div>
                </div>
              );
            })()}
          </section>

          <section className="customer-order-panel">
            <h2>Order timeline</h2>
            {order.timeline?.length
              ? <ol className="customer-order-timeline">{order.timeline.map((event) => <li className={`timeline-${event.state.toLowerCase()}`} key={event.id}>
                <span className="customer-order-timeline-dot" />
                <div><strong>{event.label}</strong><time>{recordedDate(event.at, event.state)}</time>{event.reason && <small>{event.reason}</small>}</div>
              </li>)}</ol>
              : <p className="customer-order-muted">No timeline events have been recorded.</p>}
          </section>
        </div>

        <aside className="customer-order-detail-side">
          <section className="customer-order-panel">
            <h2>Payment & fulfillment</h2>
            <dl className="customer-order-definition-list">
              <div><dt>Order type</dt><dd>{order.type === "DELIVERY" ? "Delivery" : "Pickup"}</dd></div>
              <div><dt>Payment method</dt><dd>{payment?.paymentMethod === "COD" || (!payment && order.paymentMethod === "COD") ? order.type === "PICKUP" ? "Cash at pickup" : "Cash on delivery" : "Online payment"}</dd></div>
              <div><dt>Payment status</dt><dd>{(payment?.paymentStatus ?? order.paymentStatus).replaceAll("_", " ")}</dd></div>
              {payment && <div><dt>Amount payable</dt><dd>{amount(payment.payableAmount)}</dd></div>}
              {payment?.paymentMethod === "COD" && <div><dt>Cash collection</dt><dd>{payment.collectionStatus === "COLLECTED" ? "Collected" : payment.collectionStatus === "UNVERIFIED" ? "Unverified" : payment.collectionStatus === "NOT_APPLICABLE" ? "Not due" : "Due"}</dd></div>}
              {payment?.cashReturnStatus !== "NOT_REQUIRED" && payment && <div><dt>Cash return</dt><dd>{payment.cashReturnStatus === "RETURNED" ? "Returned" : "Return due"}</dd></div>}
              {order.delivery && <div><dt>Delivery status</dt><dd>{order.delivery.status?.replaceAll("_", " ")}</dd></div>}
            </dl>
            {paymentLoading && <p className="customer-order-muted" role="status">Loading payment details…</p>}
            {paymentError && (
              <div className="commerce-error" role="alert">
                <span>{paymentError}</span>{" "}
                <button type="button" className="commerce-action secondary" onClick={() => setRetryCount((n) => n + 1)}>
                  Retry
                </button>
              </div>
            )}
            {payment && <p className="customer-order-muted">{payment.instructions}</p>}
            {payment?.collectedAt && <p className="customer-order-muted">Cash recorded {new Date(payment.collectedAt).toLocaleString()}</p>}
            {payment?.cashReturnedAt && <p className="customer-order-muted">Cash return recorded {new Date(payment.cashReturnedAt).toLocaleString()}</p>}
            {payment?.history.length ? <div className="customer-payment-history"><strong>Payment history</strong>{payment.history.map((event, index) => <div key={`${event.eventType}-${index}`}><span>{event.eventType.replaceAll("_", " ")}</span><time>{new Date(event.occurredAt).toLocaleString()}</time></div>)}</div> : null}
            {refundRequestsLoading && <p className="customer-order-muted" role="status">Loading refund history…</p>}
            {refundRequestsError && (
              <div className="commerce-error" role="alert">
                <span>{refundRequestsError}</span>{" "}
                <button type="button" className="commerce-action secondary" onClick={() => setRetryCount((n) => n + 1)}>
                  Retry
                </button>
              </div>
            )}
            {!refundRequestsLoading && !refundRequestsError && refundRequests.length === 0 && <p className="customer-order-muted">No refund history.</p>}
            {!refundRequestsLoading && !refundRequestsError && refundRequests.length > 0 && <div className="customer-payment-history"><strong>Refund history</strong>{refundRequests.map((refund) => <div key={refund.id}><span>{refund.status.replaceAll("_", " ")} · {amount(refund.amount)}{(refund.failureReason || refund.reviewReason) ? ` (${refund.failureReason || refund.reviewReason})` : ""}</span><time>{new Date(refund.createdAt).toLocaleString()}</time></div>)}</div>}
            {order.delivery?.rider && <p className="customer-order-rider">Assigned rider <strong>{order.delivery.rider.name}</strong></p>}
            {order.delivery?.failureReason && <p className="commerce-error">Delivery issue: {order.delivery.failureReason}</p>}
            {order.delivery?.deliveredAt && <p className="customer-order-muted">Delivered {new Date(order.delivery.deliveredAt).toLocaleString()}</p>}
            <div className="csp-inline-3bb97882e0f3">
              <button
                type="button"
                className="commerce-action secondary"
                onClick={() => openLiveChatBox({ channelType: "CUSTOMER_RESTAURANT", orderId: order.id })}
              >
                Chat with Restaurant
              </button>
              {order.delivery?.rider && (
                <button
                  type="button"
                  className="commerce-action secondary"
                  onClick={() => openLiveChatBox({ channelType: "CUSTOMER_RIDER", orderId: order.id })}
                >
                  Chat with Rider
                </button>
              )}
              <button
                type="button"
                className="commerce-action secondary"
                onClick={() => openLiveChatBox({
                  channelType: "CUSTOMER_SUPPORT",
                  orderId: order.id,
                  subject: ["DELIVERED", "COMPLETED", "CANCELLED"].includes(order.status) && order.paymentMethod === "STRIPE"
                    ? `Refund help for Order #${order.orderReference}`
                    : `Help with Order #${order.orderReference}`
                })}
              >
                {["DELIVERED", "COMPLETED", "CANCELLED"].includes(order.status) && order.paymentMethod === "STRIPE"
                  ? "Ask support about a refund"
                  : "Live Support Chat"}
              </button>
            </div>
          </section>

          {order.type === "DELIVERY" && <section className="customer-order-panel">
            <h2>Delivery destination</h2>
            {address ? (() => {
              const formattedAddress = [
                address.building,
                address.apartment,
                address.streetAddress,
                address.area,
                address.city,
                address.country,
                address.postalCode
              ]
                .filter(Boolean)
                .join(", ");
              const rawLat = (address as Record<string, unknown>).latitude;
              const rawLng = (address as Record<string, unknown>).longitude;
              const hasCoords = typeof rawLat === "number" && typeof rawLng === "number" && Number.isFinite(rawLat) && Number.isFinite(rawLng);
              return (
                <>
                  <strong>{address.recipientName || "Customer"}</strong>
                  <p>{formattedAddress || (hasCoords ? `${rawLat.toFixed(5)}, ${rawLng.toFixed(5)}` : "Confirmed live location")}</p>
                  {hasCoords && <small className="customer-order-muted">Pinned coordinates: {rawLat.toFixed(5)}, {rawLng.toFixed(5)}</small>}
                  {address.phone && <p>{address.phone}</p>}
                  {address.deliveryInstructions && <small>Instructions: {address.deliveryInstructions}</small>}
                </>
              );
            })() : <p className="customer-order-muted">No delivery address snapshot is available.</p>}
          </section>}

          <OrderReviewPrompt orderId={order.id} orderStatus={order.status} />

          <section className="customer-order-panel customer-order-actions-panel">
            {paymentPending && <Link className="commerce-action" href={`/checkout?order_id=${encodeURIComponent(order.id)}`}>Resume checkout</Link>}
            {canShowOrderTracking(order) && <Link className="commerce-action" href={`/orders/${encodeURIComponent(order.id)}/track`}>{order.type === "PICKUP" ? "Track pickup" : "Track order"}</Link>}
            <Link className="commerce-action secondary" href="/restaurants">Continue shopping</Link>
            <Link className="commerce-action secondary" href={`/support?orderId=${encodeURIComponent(order.id)}`}>Need help? AI Support</Link>
            {order.canCancel && <button type="button" className="commerce-action secondary" onClick={() => { setCancellationError(""); setCancellationDialogOpen(true); }} disabled={cancelling}>Cancel order</button>}
            {cancellationMessage && <p className="commerce-success" role="status">{cancellationMessage}</p>}
            {order.cancellation && <p className="customer-order-muted">Cancelled by {order.cancellation.actorRole.replaceAll("_", " ").toLowerCase()} on {new Date(order.cancellation.occurredAt).toLocaleString()}: {order.cancellation.reason}</p>}
            <button type="button" className="commerce-action secondary" onClick={() => void reorder()} disabled={reordering}>{reordering ? "Adding items…" : "Reorder"}</button>
            {reorderMessage && <p className="commerce-success" role="status">{reorderMessage}</p>}
            {reorderError && <p className="commerce-error" role="alert">{reorderError}</p>}
            {reorderMessage && <Link className="commerce-action" href="/cart">Review current cart</Link>}
            {!order.canCancel && ["PLACED", "ACCEPTED", "PREPARING", "READY"].includes(order.status) && <p className="customer-order-muted">Self-service cancellation is not available for this order.</p>}
          </section>
        </aside>
      </div>
    </section>
    <CancellationDialog
      open={cancellationDialogOpen}
      title={`Cancel order #${order.orderReference}?`}
      description="Customers may cancel only while an order is still PLACED, before the restaurant accepts it. Paid online orders are automatically refunded to the original payment method; your bank or card provider may take a few business days to post the refund."
      confirmLabel="Cancel order"
      loading={cancelling}
      error={cancellationError}
      onClose={() => setCancellationDialogOpen(false)}
      onConfirm={(reason) => void cancelOrder(reason)}
    />
  </main>;
}
