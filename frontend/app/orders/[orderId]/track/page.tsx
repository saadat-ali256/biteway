"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bike, MessageCircle, Store } from "lucide-react";
import { Header } from "@/components/layout/Header";
import { CustomerPageLoading } from "@/components/loading/CustomerPageLoading";
import { OrderReviewPrompt } from "@/components/orders/OrderReviewPrompt";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  getCustomerOrderTracking,
  removeCustomerDeliveryLocation,
  type CustomerOrderTracking
} from "@/services/customerTrackingService";
import { buildOpenStreetMapDirectionsUrl } from "@/services/routingService";
import { isNewerRiderLocation } from "@/services/riderLocationUpdate";
import { openLiveChatBox } from "@/services/floatingDockEvents";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";

const LiveTrackingMap = dynamic(
  () => import("@/components/orders/LiveTrackingMap").then((mod) => mod.LiveTrackingMap),
  { ssr: false }
);

function timelineDate(value: string | null, state: string) {
  if (value) return new Date(value).toLocaleString();
  return state === "UPCOMING" ? "Pending" : "Time unavailable";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface TrackingStep {
  key: string;
  label: string;
  sublabel: string;
  state: "done" | "current" | "upcoming";
}

function buildDeliverySteps(t: CustomerOrderTracking): TrackingStep[] {
  if (t.orderType === "PICKUP") {
    const orderRank: Record<string, number> = {
      PLACED: 0,
      ACCEPTED: 1,
      PREPARING: 2,
      READY: 3,
      COMPLETED: 4,
      DELIVERED: 4
    };
    const rank = orderRank[t.orderStatus] ?? 0;
    const defs = [
      { key: "placed", label: "Order Placed", sublabel: "Received" },
      { key: "confirmed", label: "Confirmed", sublabel: "Restaurant accepted" },
      { key: "preparing", label: "Preparing", sublabel: "Kitchen cooking" },
      { key: "ready", label: "Ready for Pickup", sublabel: "Collect at counter" },
      { key: "completed", label: "Completed", sublabel: "Picked up" }
    ];
    return defs.map((item, idx) => ({
      ...item,
      state: idx < rank ? "done" : idx === rank ? "current" : "upcoming"
    }));
  }

  let currentIndex = 0;
  if (t.deliveryStatus === "DELIVERED" || t.orderStatus === "DELIVERED") currentIndex = 4;
  else if (t.deliveryStatus === "PICKED_UP" || t.deliveryStatus === "OUT_FOR_DELIVERY") currentIndex = 3;
  else if (t.assignmentStatus === "ACCEPTED" || t.orderStatus === "READY") currentIndex = 2;
  else if (t.orderStatus === "ACCEPTED" || t.orderStatus === "PREPARING") currentIndex = 1;

  const defs = [
    { key: "placed", label: "Order Placed", sublabel: "Sent to restaurant" },
    { key: "preparing", label: "Kitchen Prep", sublabel: t.orderStatus === "PREPARING" ? "Cooking now" : "Restaurant confirmed" },
    { key: "rider", label: "Rider Matched", sublabel: t.rider ? `${t.rider.name} heading to pickup` : "Matching courier" },
    { key: "ontheway", label: "On the Way", sublabel: t.deliveryStatus === "OUT_FOR_DELIVERY" ? "En route to you" : "Picked up from kitchen" },
    { key: "delivered", label: "Delivered", sublabel: "Enjoy your meal" }
  ];

  return defs.map((item, idx) => ({
    ...item,
    state: idx < currentIndex ? "done" : idx === currentIndex ? "current" : "upcoming"
  }));
}

export default function CustomerOrderTrackingPage() {
  const params = useParams<{ orderId: string }>();
  const router = useRouter();
  const { user, loading: sessionLoading } = useAuth();
  const [tracking, setTracking] = useState<CustomerOrderTracking | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [locationBusy, setLocationBusy] = useState(false);
  const clearedLocationAt = useRef(new Map<string, number>());

  const orderIdParam = Array.isArray(params.orderId) ? params.orderId[0] : params.orderId;

  const loadTracking = useCallback(async (signal?: AbortSignal) => {
    if (!orderIdParam) return;
    const data = await getCustomerOrderTracking(orderIdParam, signal);
    setTracking(data);
    setRefreshError("");
  }, [orderIdParam]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace("/login"); return; }
    const controller = new AbortController();
    loadTracking(controller.signal)
      .catch((requestError) => {
        if (requestError instanceof Error && requestError.name === "AbortError") return;
        setError(requestError instanceof Error ? requestError.message : "Unable to load order tracking.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [loadTracking, router, sessionLoading, user]);

  useEffect(() => {
    if (!user || !tracking) return;
    const terminalOrder = ["CANCELLED", "DELIVERED", "COMPLETED"].includes(tracking.orderStatus);
    const terminalDelivery = ["DELIVERED", "FAILED", "CANCELLED"].includes(tracking.deliveryStatus ?? "");
    if (terminalOrder || terminalDelivery) return;

    const orderId = tracking.orderId;
    const refreshTracking = () => {
      void getCustomerOrderTracking(orderId)
        .then((updated) => {
          setTracking(updated);
          setRefreshError("");
        })
        .catch((requestError) => {
          setRefreshError(requestError instanceof Error ? requestError.message : "Live tracking could not refresh.");
        });
    };

    const socket = acquireSharedSocket();

    const onOrderStatus = (event: unknown) => {
      if (!isRecord(event) || event.orderId !== orderId) return;
      if (
        typeof event.deliveryStatus === "string" &&
        ["DELIVERED", "FAILED", "CANCELLED"].includes(event.deliveryStatus)
      ) {
        clearedLocationAt.current.set(orderId, Date.now());
        setTracking((current) =>
          current && current.orderId === orderId
            ? {
                ...current,
                deliveryStatus: String(event.deliveryStatus),
                ...(typeof event.orderStatus === "string" ? { orderStatus: event.orderStatus } : {}),
                riderLocation: null,
                deliveryLocation: null
              }
            : current
        );
      }
      refreshTracking();
    };

    const onDeliveryLocation = (event: unknown) => {
      if (!isRecord(event) || event.orderId !== orderId) return;
      if (typeof event.latitude !== "number" || !Number.isFinite(event.latitude) || event.latitude < -90 || event.latitude > 90) return;
      if (typeof event.longitude !== "number" || !Number.isFinite(event.longitude) || event.longitude < -180 || event.longitude > 180) return;
      if (typeof event.updatedAt !== "string" || Number.isNaN(Date.parse(event.updatedAt))) return;
      const { latitude, longitude, updatedAt } = event;
      if (Date.parse(updatedAt) <= (clearedLocationAt.current.get(orderId) ?? 0)) return;
      setTracking((current) => {
        if (!current || current.orderId !== orderId) return current;
        if (["DELIVERED", "FAILED", "CANCELLED"].includes(current.deliveryStatus ?? "")) return current;
        const currentUpdatedAt = current.riderLocation?.updatedAt ?? null;
        if (!isNewerRiderLocation(currentUpdatedAt, updatedAt)) return current;
        return {
          ...current,
          riderLocation: { latitude, longitude, updatedAt }
        };
      });
    };

    const onDeliveryLocationCleared = (event: unknown) => {
      if (!isRecord(event) || event.orderId !== orderId) return;
      const clearedAtMs =
        typeof event.updatedAt === "string" && !Number.isNaN(Date.parse(event.updatedAt))
          ? Date.parse(event.updatedAt)
          : Date.now();
      clearedLocationAt.current.set(orderId, clearedAtMs);
      setTracking((current) =>
        current && current.orderId === orderId ? { ...current, riderLocation: null } : current
      );
    };

    socket.on("order:status", onOrderStatus);
    socket.on("delivery:location", onDeliveryLocation);
    socket.on("delivery:location-cleared", onDeliveryLocationCleared);

    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") refreshTracking();
    }, 10_000);

    return () => {
      window.clearInterval(poll);
      socket.off("order:status", onOrderStatus);
      socket.off("delivery:location", onDeliveryLocation);
      socket.off("delivery:location-cleared", onDeliveryLocationCleared);
      releaseSharedSocket();
    };
  }, [tracking?.deliveryStatus, tracking?.orderId, tracking?.orderStatus, tracking?.orderType, user]);

  async function removeSharedLocation() {
    if (!tracking || locationBusy) return;
    setLocationBusy(true);
    setRefreshError("");
    try {
      await removeCustomerDeliveryLocation(tracking.orderId);
      setTracking((current) => (current ? { ...current, deliveryLocation: null } : current));
    } catch (requestError) {
      setRefreshError(requestError instanceof Error ? requestError.message : "Unable to remove the shared location.");
    } finally {
      setLocationBusy(false);
    }
  }

  const steps = useMemo(() => (tracking ? buildDeliverySteps(tracking) : []), [tracking]);

  if (sessionLoading || loading) {
    return (
      <CustomerPageLoading
        title="Loading live order tracking"
        description="Fetching the latest status and rider location for your order."
        backHref="/orders"
        backLabel="Back to orders"
      />
    );
  }
  if (error) {
    return (
      <main className="tracking-page bw-page-loading">
        <Header />
        <section className="bw-page-loading-content">
          <Link className="checkout-back-link bw-page-loading-back" href="/orders">← Back to orders</Link>
          <div className="bw-page-loading-card" role="alert">
            <h1>Tracking unavailable</h1>
            <p>{error}</p>
          </div>
        </section>
      </main>
    );
  }
  if (!tracking) return null;

  const status = tracking.orderStatus === "CANCELLED"
    ? "CANCELLED"
    : tracking.orderType === "PICKUP"
      ? tracking.orderStatus
      : (tracking.deliveryStatus || tracking.orderStatus);
  const orderChatActive =
    !["CANCELLED", "COMPLETED", "DELIVERED"].includes(tracking.orderStatus) &&
    !["CANCELLED", "DELIVERED", "FAILED"].includes(tracking.deliveryStatus ?? "");

  const vehicleParts = [
    tracking.rider?.vehicleColor,
    tracking.rider?.vehicleMakeModel || tracking.rider?.vehicleType
  ].filter(Boolean);
  const vehicleLabel = vehicleParts.length ? vehicleParts.join(" · ") : null;

  const osmDirectionOrigin = tracking.riderLocation ?? tracking.restaurant?.location ?? null;
  const osmDirectionsUrl =
    osmDirectionOrigin && tracking.deliveryLocation
      ? buildOpenStreetMapDirectionsUrl(osmDirectionOrigin, tracking.deliveryLocation)
      : null;

  const hasAssignedRider = Boolean(
    tracking.rider ||
    (tracking.deliveryStatus && ["ASSIGNED", "ACCEPTED", "PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERED"].includes(tracking.deliveryStatus))
  );

  return (
    <main className="tracking-page bw-track-page">
      <Header />
      <section className="tracking-shell bw-track-shell">
        <div className="tracking-content bw-track-content">
          <div className="bw-track-hero-row">
            <div className="bw-track-hero-copy">
              <span className="tracking-eyebrow">
                {tracking.orderType === "PICKUP" ? "LIVE PICKUP TRACKING" : "LIVE DELIVERY TRACKING · #" + tracking.orderReference}
              </span>
              <h1>
                {tracking.orderType === "PICKUP" && status === "READY"
                  ? "Ready for pickup"
                  : status?.replaceAll("_", " ") || "Status unavailable"}
              </h1>
              <p>
                {tracking.restaurant ? `${tracking.restaurant.name} · ` : ""}
                {tracking.orderType === "PICKUP"
                  ? tracking.orderStatus === "CANCELLED"
                    ? "This pickup order was cancelled. No cash collection is due."
                    : tracking.payment.collectionStatus === "COLLECTED"
                      ? "Your restaurant has confirmed cash payment. Collect your order from the restaurant."
                      : "Collect your order from the restaurant when ready."
                  : hasAssignedRider
                    ? "Watch your courier bike move in real time with live road routing and ETA."
                    : "Live rider map will unlock automatically as soon as a rider is assigned to your order."}
              </p>
            </div>
            <Link className="bw-track-receipt-btn" href={`/orders/${encodeURIComponent(tracking.orderId)}`}>
              View full receipt →
            </Link>
          </div>

          {tracking.orderStatus !== "CANCELLED" && tracking.deliveryStatus !== "FAILED" && (
            <div className="bw-tracking-stepper" aria-label="Order live progress">
              {steps.map((step) => (
                <div
                  key={step.key}
                  className={`bw-step-pill${step.state === "done" ? " is-done" : step.state === "current" ? " is-current" : ""}`}
                >
                  <strong>{step.label}</strong>
                  <span>{step.sublabel}</span>
                </div>
              ))}
            </div>
          )}

          <div className="bw-tracking-two-col">
            <div className="bw-tracking-col bw-tracking-col-map">
              {tracking.orderType === "DELIVERY" && (
                hasAssignedRider ? (
                  <LiveTrackingMap
                    riderLocation={tracking.riderLocation}
                    deliveryLocation={tracking.deliveryLocation}
                    restaurantLocation={tracking.restaurant?.location ?? null}
                    restaurantName={tracking.restaurant?.name ?? "Restaurant"}
                    riderName={tracking.rider?.name ?? null}
                    deliveryStatus={tracking.deliveryStatus}
                    orderStatus={tracking.orderStatus}
                    vehicleLabel={vehicleLabel}
                    estimatedPrepMinutes={tracking.estimatedPrepMinutes ?? null}
                    lastLocationUpdatedAt={tracking.riderLocation?.updatedAt ?? null}
                  />
                ) : (
                  <section className="tracking-payment bw-track-card">
                    <h2>Waiting for rider assignment</h2>
                    <p className="csp-inline-2a0831c1a8c1">
                      Live tracking is disabled until a courier accepts this delivery. Once a rider is assigned, the live bike map and ETA will appear here automatically.
                    </p>
                  </section>
                )
              )}

              {tracking.rider && (
                <div className="bw-rider-card-banner">
                  <div className="bw-rider-card-meta">
                    <div className="bw-rider-bike-badge">
                      <Bike size={20} />
                    </div>
                    <div>
                      <h3>{tracking.rider.name}</h3>
                      <p>
                        {vehicleLabel ?? "Assigned Delivery Courier"}
                        {tracking.deliveryStatus ? ` · ${tracking.deliveryStatus.replaceAll("_", " ")}` : ""}
                      </p>
                    </div>
                  </div>
                  {orderChatActive ? (
                    <div className="bw-rider-card-actions">
                      <button
                        type="button"
                        className="bw-rider-chat-btn primary"
                        onClick={() => openLiveChatBox({ channelType: "CUSTOMER_RIDER", orderId: tracking.orderId })}
                      >
                        <MessageCircle size={14} />
                        <span>Chat with Rider</span>
                      </button>
                      <button
                        type="button"
                        className="bw-rider-chat-btn"
                        onClick={() => openLiveChatBox({ channelType: "CUSTOMER_RESTAURANT", orderId: tracking.orderId })}
                      >
                        <Store size={14} />
                        <span>Restaurant</span>
                      </button>
                    </div>
                  ) : (
                    <span className="bw-rider-chat-ended">Order chat ended</span>
                  )}
                </div>
              )}

              {refreshError && <p className="tracking-error" role="alert">{refreshError}</p>}
            </div>

            <div className="bw-tracking-col bw-tracking-col-info">
              <div className="tracking-grid bw-track-status-grid">
                <article>
                  <span>{tracking.orderType === "PICKUP" ? "PICKUP STATUS" : "ORDER STATUS"}</span>
                  <strong>{tracking.orderStatus}</strong>
                </article>
                {tracking.orderType === "DELIVERY" && (
                  <>
                    <article>
                      <span>DELIVERY STATUS</span>
                      <strong>{tracking.deliveryStatus?.replaceAll("_", " ") || "Preparing"}</strong>
                    </article>
                    <article>
                      <span>PICKED UP</span>
                      <strong>{tracking.pickedUpAt ? new Date(tracking.pickedUpAt).toLocaleString() : "Not yet"}</strong>
                    </article>
                    <article>
                      <span>DELIVERED</span>
                      <strong>{tracking.deliveredAt ? new Date(tracking.deliveredAt).toLocaleString() : "In progress"}</strong>
                    </article>
                  </>
                )}
              </div>

              {tracking.orderType === "DELIVERY" && (
                <section className="tracking-payment bw-track-card">
                  <h2>Delivery pin &amp; controls</h2>
                  {tracking.deliveryAddress && (
                    <p className="bw-track-address-line">
                      <strong>Drop-off:</strong>{" "}
                      {[
                        tracking.deliveryAddress.building,
                        tracking.deliveryAddress.apartment,
                        tracking.deliveryAddress.streetAddress,
                        tracking.deliveryAddress.area,
                        tracking.deliveryAddress.city,
                        tracking.deliveryAddress.country,
                        tracking.deliveryAddress.postalCode
                      ].filter(Boolean).join(", ")}
                      {tracking.deliveryAddress.deliveryInstructions
                        ? ` (${tracking.deliveryAddress.deliveryInstructions})`
                        : ""}
                    </p>
                  )}
                  <div className="bw-track-controls-row">
                    {osmDirectionsUrl && (
                      <a className="bw-track-pill-link" href={osmDirectionsUrl} target="_blank" rel="noreferrer">
                        Open route on OSM
                      </a>
                    )}
                    {tracking.deliveryLocation && !["DELIVERED", "FAILED", "CANCELLED"].includes(tracking.deliveryStatus ?? "") && (
                      <button
                        type="button"
                        className="bw-track-pill-btn"
                        onClick={() => void removeSharedLocation()}
                        disabled={locationBusy}
                      >
                        {locationBusy ? "Removing…" : "Remove shared location"}
                      </button>
                    )}
                    {!tracking.rider && (
                      <button
                        type="button"
                        className="bw-track-pill-btn"
                        onClick={() => openLiveChatBox({ channelType: "CUSTOMER_RESTAURANT", orderId: tracking.orderId })}
                      >
                        Chat with Restaurant
                      </button>
                    )}
                  </div>
                </section>
              )}

              <section className="tracking-payment bw-track-card">
                <h2>Payment</h2>
                <div>
                  <span>Method</span>
                  <strong>
                    {tracking.payment.paymentMethod === "COD"
                      ? tracking.orderType === "PICKUP"
                        ? "Cash at pickup"
                        : "Cash on delivery"
                      : "Online payment"}
                  </strong>
                </div>
                <div><span>Status</span><strong>{tracking.payment.paymentStatus.replaceAll("_", " ")}</strong></div>
                <div>
                  <span>Amount payable</span>
                  <strong>
                    {new Intl.NumberFormat("en-US", {
                      style: "currency",
                      currency: tracking.payment.currency
                    }).format(tracking.payment.payableAmount / 100)}
                  </strong>
                </div>
                <p>{tracking.payment.instructions}</p>
                {tracking.payment.collectedAt && (
                  <small>Cash collection recorded {new Date(tracking.payment.collectedAt).toLocaleString()}</small>
                )}
              </section>

              {tracking.timeline.length > 0 && (
                <section className="tracking-history bw-track-card bw-track-history-card">
                  <h2>Live timeline</h2>
                  <ol className="customer-order-timeline">
                    {tracking.timeline.map((event) => (
                      <li className={`timeline-${event.state.toLowerCase()}`} key={event.id}>
                        <span className="customer-order-timeline-dot" />
                        <div>
                          <strong>{event.label}</strong>
                          <time>{timelineDate(event.at, event.state)}</time>
                          {event.reason && <small>{event.reason}</small>}
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              )}

              {tracking.failureReason && <p className="tracking-error">Delivery issue: {tracking.failureReason}</p>}
              {tracking.payment.cashReturnStatus !== "NOT_REQUIRED" && (
                <section className="tracking-payment bw-track-card">
                  <h2>Cash return</h2>
                  <p>
                    {tracking.payment.cashReturnStatus === "RETURNED"
                      ? "Cash return confirmed."
                      : "Cash return has not been confirmed."}
                  </p>
                  {tracking.payment.cashReturnedAt && (
                    <small>Recorded {new Date(tracking.payment.cashReturnedAt).toLocaleString()}</small>
                  )}
                </section>
              )}
            </div>
          </div>
          <OrderReviewPrompt orderId={tracking.orderId} orderStatus={tracking.orderStatus} />
        </div>
      </section>
    </main>
  );
}
