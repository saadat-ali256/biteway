"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bike, Check, MessageCircle, Share2, Store, WifiOff } from "lucide-react";
import { Header } from "@/components/layout/Header";
import { CustomerStateBanner, SkeletonTwoColumnLayout } from "@/components/loading/CustomerSkeletons";
import { OrderReviewPrompt } from "@/components/orders/OrderReviewPrompt";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  fetchTrackingPhotoObjectUrl,
  getCustomerOrderTracking,
  type CustomerOrderTracking
} from "@/services/customerTrackingService";
import { formatGpsFreshness } from "@/services/liveMapHelpers";
import { buildOpenStreetMapDirectionsUrl } from "@/services/routingService";
import { isNewerRiderLocation } from "@/services/riderLocationUpdate";
import { openLiveChatBox } from "@/services/floatingDockEvents";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";

const LiveTrackingMap = dynamic(
  () => import("@/components/orders/LiveTrackingMap").then((mod) => mod.LiveTrackingMap),
  { ssr: false, loading: () => <SkeletonTwoColumnLayout /> }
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
      { key: "confirmed", label: "Order Confirmed", sublabel: "Restaurant accepted" },
      { key: "preparing", label: "Preparing", sublabel: "Kitchen cooking" },
      { key: "ready", label: "Ready for Pickup", sublabel: "Collect at counter" },
      { key: "completed", label: "Completed", sublabel: "Picked up" }
    ];
    return defs.map((item, idx) => ({
      ...item,
      state: idx < rank ? "done" : idx === rank ? "current" : "upcoming"
    }));
  }

  // Exact 4-step live delivery timeline:
  // 1. Order Confirmed -> 2. Preparing -> 3. Out for Delivery -> 4. Delivered
  let currentIndex = 0;
  if (t.deliveryStatus === "DELIVERED" || t.orderStatus === "DELIVERED" || t.orderStatus === "COMPLETED") {
    currentIndex = 4;
  } else if (t.deliveryStatus === "OUT_FOR_DELIVERY" || t.deliveryStatus === "PICKED_UP") {
    currentIndex = 2;
  } else if (
    t.orderStatus === "PREPARING" ||
    t.orderStatus === "READY" ||
    t.assignmentStatus === "ACCEPTED"
  ) {
    currentIndex = 1;
  } else {
    currentIndex = 0;
  }

  const defs = [
    {
      key: "confirmed",
      label: "Order Confirmed",
      sublabel: t.orderStatus === "PLACED" ? "Awaiting confirmation" : "Restaurant accepted"
    },
    {
      key: "preparing",
      label: "Preparing",
      sublabel: t.rider
        ? `${t.rider.name} heading to pickup`
        : t.orderStatus === "READY"
          ? "Ready for rider pickup"
          : "Kitchen preparing meal"
    },
    {
      key: "out-for-delivery",
      label: "Out for Delivery",
      sublabel: t.deliveryStatus === "OUT_FOR_DELIVERY"
        ? "Rider is on the way"
        : "Picked up from restaurant"
    },
    {
      key: "delivered",
      label: "Delivered",
      sublabel: "Enjoy your meal"
    }
  ];

  return defs.map((item, idx) => ({
    ...item,
    state: idx < currentIndex ? "done" : idx === currentIndex ? "current" : "upcoming"
  }));
}

function riderBannerSubtitle(
  t: CustomerOrderTracking,
  vehicleLabel: string | null,
  freshnessLabel: string
): string {
  if (t.orderStatus === "CANCELLED") return "Order cancelled";
  if (t.deliveryStatus === "DELIVERED" || t.orderStatus === "DELIVERED") return "Order delivered";
  const prefix =
    t.deliveryStatus === "OUT_FOR_DELIVERY" || t.deliveryStatus === "PICKED_UP"
      ? "Rider is on the way"
      : "Heading to restaurant";
  return [prefix, vehicleLabel, freshnessLabel].filter(Boolean).join(" · ");
}

function isTerminalTrackingData(data: CustomerOrderTracking): boolean {
  return (
    ["CANCELLED", "DELIVERED", "COMPLETED"].includes(data.orderStatus) ||
    ["DELIVERED", "FAILED", "CANCELLED"].includes(data.deliveryStatus ?? "")
  );
}

function mergeTrackingSnapshot(
  current: CustomerOrderTracking | null,
  updated: CustomerOrderTracking,
  clearedAtMs: number
): CustomerOrderTracking {
  if (isTerminalTrackingData(updated) || updated.assignmentStatus !== "ACCEPTED") {
    return updated;
  }
  if (!current || current.orderId !== updated.orderId || !current.riderLocation) {
    return updated;
  }
  const currentUpdatedMs = Date.parse(current.riderLocation.updatedAt);
  if (Number.isNaN(currentUpdatedMs) || currentUpdatedMs <= clearedAtMs) {
    return updated;
  }
  if (!updated.riderLocation || !isNewerRiderLocation(current.riderLocation.updatedAt, updated.riderLocation.updatedAt)) {
    return { ...updated, riderLocation: current.riderLocation };
  }
  return updated;
}

export default function CustomerOrderTrackingPage() {
  const params = useParams<{ orderId: string }>();
  const router = useRouter();
  const { user, loading: sessionLoading } = useAuth();
  const [tracking, setTracking] = useState<CustomerOrderTracking | null>(null);
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [socketStatus, setSocketStatus] = useState<"live" | "reconnecting">("live");
  const [shareFeedback, setShareFeedback] = useState("");
  const [riderPhotoSrc, setRiderPhotoSrc] = useState<string | null>(null);
  const [clockNowMs, setClockNowMs] = useState(() => Date.now());
  const clearedLocationAt = useRef(new Map<string, number>());

  const orderIdParam = Array.isArray(params.orderId) ? params.orderId[0] : params.orderId;

  const loadTracking = useCallback(async (signal?: AbortSignal) => {
    if (!orderIdParam) return;
    const data = await getCustomerOrderTracking(orderIdParam, signal);
    setTracking((current) => mergeTrackingSnapshot(current, data, clearedLocationAt.current.get(data.orderId) ?? 0));
    setRefreshError("");
  }, [orderIdParam]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      const next = orderIdParam ? `/orders/${encodeURIComponent(orderIdParam)}/track` : "/orders";
      router.replace(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    if (!orderIdParam) {
      setLoading(false);
      setError("Missing order reference.");
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    loadTracking(controller.signal)
      .catch((requestError) => {
        if (requestError instanceof Error && requestError.name === "AbortError") return;
        setError(requestError instanceof Error ? requestError.message : "Unable to load order tracking.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [loadTracking, retryCount, router, sessionLoading, user]);

  useEffect(() => {
    const photoPath = tracking?.rider?.photoUrl;
    if (!photoPath) {
      setRiderPhotoSrc(null);
      return;
    }
    const controller = new AbortController();
    let objectUrl: string | null = null;
    void fetchTrackingPhotoObjectUrl(photoPath, controller.signal)
      .then((url) => {
        if (controller.signal.aborted) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setRiderPhotoSrc(url);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRiderPhotoSrc(null);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [tracking?.rider?.photoUrl]);

  const hasRiderLocation = Boolean(tracking?.riderLocation);
  useEffect(() => {
    if (!hasRiderLocation) return;
    const timer = window.setInterval(() => setClockNowMs(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, [hasRiderLocation]);

  const isTerminalTracking = Boolean(tracking && isTerminalTrackingData(tracking));

  useEffect(() => {
    if (!user || !tracking) return;
    if (isTerminalTracking) {
      setSocketStatus("live");
      return;
    }

    const orderId = tracking.orderId;
    const refreshTracking = () => {
      void getCustomerOrderTracking(orderId)
        .then((updated) => {
          setTracking((current) => mergeTrackingSnapshot(current, updated, clearedLocationAt.current.get(orderId) ?? 0));
          setRefreshError("");
        })
        .catch((requestError) => {
          setRefreshError(requestError instanceof Error ? requestError.message : "Live tracking could not refresh.");
        });
    };

    const socket = acquireSharedSocket();
    let liveSocket = socket.connected;
    setSocketStatus(liveSocket ? "live" : "reconnecting");
    if (liveSocket) {
      socket.emit("order:join", { orderId });
    }

    const onSocketConnect = () => {
      liveSocket = true;
      setSocketStatus("live");
      socket.emit("order:join", { orderId });
      refreshTracking();
    };
    const onSocketDisconnect = () => {
      liveSocket = false;
      setSocketStatus("reconnecting");
    };
    const onSocketError = () => {
      liveSocket = false;
      setSocketStatus("reconnecting");
    };

    const onOrderStatus = (event: unknown) => {
      if (!isRecord(event) || event.orderId !== orderId) return;
      const nextDeliveryStatus = typeof event.deliveryStatus === "string" ? event.deliveryStatus : undefined;
      const nextOrderStatus = typeof event.orderStatus === "string" ? event.orderStatus : undefined;
      const nextAssignmentStatus = typeof event.assignmentStatus === "string" ? event.assignmentStatus : undefined;
      const terminalUpdate =
        (nextDeliveryStatus && ["DELIVERED", "FAILED", "CANCELLED"].includes(nextDeliveryStatus)) ||
        (nextOrderStatus && ["CANCELLED", "DELIVERED", "COMPLETED"].includes(nextOrderStatus));

      if (terminalUpdate) {
        clearedLocationAt.current.set(orderId, Date.now());
      }
      if (nextDeliveryStatus || nextOrderStatus || nextAssignmentStatus || terminalUpdate) {
        setTracking((current) =>
          current && current.orderId === orderId
            ? {
                ...current,
                ...(nextDeliveryStatus ? { deliveryStatus: nextDeliveryStatus } : {}),
                ...(nextOrderStatus ? { orderStatus: nextOrderStatus } : {}),
                ...(nextAssignmentStatus ? { assignmentStatus: nextAssignmentStatus } : {}),
                ...(terminalUpdate ? { riderLocation: null, deliveryLocation: null } : {})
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
      setClockNowMs(Date.now());
      setTracking((current) => {
        if (!current || current.orderId !== orderId) return current;
        if (["CANCELLED", "DELIVERED", "COMPLETED"].includes(current.orderStatus)) return current;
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

    socket.on("connect", onSocketConnect);
    socket.on("disconnect", onSocketDisconnect);
    socket.on("connect_error", onSocketError);
    socket.on("order:status", onOrderStatus);
    socket.on("delivery:location", onDeliveryLocation);
    socket.on("order:location-updated", onDeliveryLocation);
    socket.on("delivery:location-cleared", onDeliveryLocationCleared);
    socket.on("order:location-cleared", onDeliveryLocationCleared);

    const onOnline = () => {
      if (socket.connected) socket.emit("order:join", { orderId });
      refreshTracking();
    };
    window.addEventListener("online", onOnline);

    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible" && !liveSocket) refreshTracking();
    }, 5_000);

    return () => {
      window.clearInterval(poll);
      window.removeEventListener("online", onOnline);
      socket.emit("order:leave", { orderId });
      socket.off("connect", onSocketConnect);
      socket.off("disconnect", onSocketDisconnect);
      socket.off("connect_error", onSocketError);
      socket.off("order:status", onOrderStatus);
      socket.off("delivery:location", onDeliveryLocation);
      socket.off("order:location-updated", onDeliveryLocation);
      socket.off("delivery:location-cleared", onDeliveryLocationCleared);
      socket.off("order:location-cleared", onDeliveryLocationCleared);
      releaseSharedSocket();
    };
  }, [isTerminalTracking, tracking?.orderId, user]);

  async function shareOrderTracking() {
    if (!tracking || typeof window === "undefined") return;
    const shareUrl = window.location.href;
    const title = `BiteWay Order #${tracking.orderReference}`;
    const text = tracking.restaurant?.name
      ? `Track my BiteWay order from ${tracking.restaurant.name}`
      : `Track my BiteWay order #${tracking.orderReference}`;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title, text, url: shareUrl });
        setShareFeedback("Shared");
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setShareFeedback("Link copied");
      } else {
        setShareFeedback("Copy URL from address bar");
      }
    } catch {
      // User dismissed Web Share sheet or clipboard blocked.
    }
    window.setTimeout(() => setShareFeedback(""), 2600);
  }

  const steps = useMemo(() => (tracking ? buildDeliverySteps(tracking) : []), [tracking]);

  if (sessionLoading || loading) {
    return (
      <main className="tracking-page bw-track-page" aria-busy="true">
        <Header />
        <section className="tracking-shell bw-track-shell">
          <div className="tracking-content bw-track-content">
            <div className="bw-skel-line bw-skel-line--short bw-shimmer" />
            <SkeletonTwoColumnLayout />
          </div>
        </section>
      </main>
    );
  }
  if (error) {
    return (
      <main className="tracking-page bw-track-page">
        <Header />
        <section className="tracking-shell bw-track-shell">
          <div className="tracking-content bw-track-content">
            <Link className="checkout-back-link" href="/orders">← Back to orders</Link>
            <CustomerStateBanner
              title="Tracking unavailable"
              message={error}
              onRetry={() => setRetryCount((c) => c + 1)}
              action={<Link className="commerce-action" href="/orders">Back to orders</Link>}
            />
          </div>
        </section>
      </main>
    );
  }
  if (!tracking) {
    return (
      <main className="tracking-page bw-track-page">
        <Header />
        <section className="tracking-shell">
          <div className="tracking-content">
            <CustomerStateBanner
              title="Tracking unavailable"
              message="We could not find tracking information for this order."
              action={<Link className="commerce-action" href="/orders">Back to orders</Link>}
            />
          </div>
        </section>
      </main>
    );
  }

  const isTerminal =
    ["CANCELLED", "DELIVERED", "COMPLETED"].includes(tracking.orderStatus) ||
    ["DELIVERED", "FAILED", "CANCELLED"].includes(tracking.deliveryStatus ?? "");

  const status = tracking.orderStatus === "CANCELLED"
    ? "CANCELLED"
    : tracking.orderType === "PICKUP"
      ? tracking.orderStatus
      : (tracking.deliveryStatus || tracking.orderStatus);
  const orderChatActive = !isTerminal;

  const vehicleParts = [
    tracking.rider?.vehicleColor,
    tracking.rider?.vehicleMakeModel || tracking.rider?.vehicleType
  ].filter(Boolean);
  const vehicleLabel = vehicleParts.length ? vehicleParts.join(" · ") : null;

  const osmDirectionOrigin = (!isTerminal ? tracking.riderLocation : null) ?? tracking.restaurant?.location ?? null;
  const osmDirectionsUrl =
    osmDirectionOrigin && tracking.deliveryLocation && !isTerminal
      ? buildOpenStreetMapDirectionsUrl(osmDirectionOrigin, tracking.deliveryLocation)
      : null;

  const freshness = formatGpsFreshness(tracking.riderLocation?.updatedAt, clockNowMs);

  return (
    <main className="tracking-page bw-track-page">
      <Header />
      <section className="tracking-shell bw-track-shell">
        <div className="tracking-content bw-track-content">
          <div className="bw-track-hero-row">
            <div className="bw-track-hero-copy">
              <Link className="checkout-back-link bw-track-back-link" href="/orders">← Back to orders</Link>
              <span className="tracking-eyebrow">
                {tracking.orderType === "PICKUP"
                  ? `LIVE PICKUP · #${tracking.orderReference}`
                  : `${tracking.restaurant?.name || "BiteWay Delivery"} · #${tracking.orderReference}`}
              </span>
              <h1>
                {tracking.orderType === "PICKUP" && status === "READY"
                  ? "Ready for pickup"
                  : status === "OUT_FOR_DELIVERY"
                    ? "Rider is on the way"
                    : status === "OFFERED" || status === "PENDING_ASSIGNMENT"
                      ? "Finding a rider"
                      : status?.replaceAll("_", " ") || "Status unavailable"}
              </h1>
              <p>
                {tracking.orderType === "PICKUP"
                  ? tracking.orderStatus === "CANCELLED"
                    ? "This pickup order was cancelled. No cash collection is due."
                    : tracking.payment.collectionStatus === "COLLECTED"
                      ? "Cash payment confirmed. Collect your order from the restaurant counter."
                      : "Collect your order from the restaurant when ready."
                  : isTerminal
                    ? tracking.orderStatus === "CANCELLED"
                      ? "Live tracking stopped because this order was cancelled."
                      : "Delivery complete. Live GPS tracking has stopped."
                    : tracking.rider
                      ? "Watch your rider move along real roads with live distance and ETA."
                      : "Live rider location and road ETA will start as soon as a rider accepts."}
              </p>
            </div>
            <div className="bw-track-hero-actions">
              <button
                type="button"
                className="bw-track-receipt-btn"
                onClick={() => void shareOrderTracking()}
              >
                {shareFeedback ? <Check size={14} aria-hidden="true" /> : <Share2 size={14} aria-hidden="true" />}
                <span>{shareFeedback || "Share"}</span>
              </button>
              <Link className="bw-track-receipt-btn" href={`/orders/${encodeURIComponent(tracking.orderId)}`}>
                Receipt →
              </Link>
            </div>
          </div>

          {!isTerminal && socketStatus === "reconnecting" && (
            <div className="bw-socket-banner" role="status">
              <WifiOff size={15} aria-hidden="true" />
              <span>Reconnecting live tracking updates automatically…</span>
            </div>
          )}

          {tracking.orderStatus !== "CANCELLED" && tracking.deliveryStatus !== "FAILED" && (
            <div
              className={`bw-tracking-stepper${tracking.orderType === "DELIVERY" ? " is-four-steps" : ""}`}
              aria-label="Order live progress"
            >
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
                <LiveTrackingMap
                  riderLocation={isTerminal ? null : tracking.riderLocation}
                  deliveryLocation={isTerminal ? null : tracking.deliveryLocation}
                  restaurantLocation={tracking.restaurant?.location ?? null}
                  restaurantName={tracking.restaurant?.name ?? "Restaurant"}
                  riderName={tracking.rider?.name ?? null}
                  deliveryStatus={tracking.deliveryStatus}
                  orderStatus={tracking.orderStatus}
                  vehicleLabel={vehicleLabel}
                  estimatedPrepMinutes={tracking.estimatedPrepMinutes ?? null}
                  lastLocationUpdatedAt={isTerminal ? null : (tracking.riderLocation?.updatedAt ?? null)}
                  socketStatus={socketStatus}
                  isTerminal={isTerminal}
                />
              )}

              {tracking.rider && (
                <div className="bw-rider-card-banner">
                  <div className="bw-rider-card-meta">
                    <div className="bw-rider-bike-badge">
                      {riderPhotoSrc ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={riderPhotoSrc}
                          alt={`${tracking.rider.name} profile`}
                          className="bw-rider-avatar-img"
                          onError={() => setRiderPhotoSrc(null)}
                        />
                      ) : (
                        <Bike size={20} aria-hidden="true" />
                      )}
                    </div>
                    <div>
                      <h3>{tracking.rider.name}</h3>
                      <p>
                        {riderBannerSubtitle(
                          tracking,
                          vehicleLabel,
                          !isTerminal && tracking.riderLocation ? freshness.label : ""
                        )}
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
                        <MessageCircle size={14} aria-hidden="true" />
                        <span>Chat</span>
                      </button>
                      <button
                        type="button"
                        className="bw-rider-chat-btn"
                        onClick={() => openLiveChatBox({ channelType: "CUSTOMER_RESTAURANT", orderId: tracking.orderId })}
                      >
                        <Store size={14} aria-hidden="true" />
                        <span>Restaurant</span>
                      </button>
                    </div>
                  ) : (
                    <span className="bw-rider-chat-ended">Tracking ended</span>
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
                    {!tracking.rider && !isTerminal && (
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
