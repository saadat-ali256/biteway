"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { ApiError } from "@/services/apiClient";
import { getAdminDeliveries, initiateAdminDeliveryAssignment } from "@/services/adminDeliveryService";
import type { AdminDelivery } from "@/services/adminDeliveryService";
import { AdminLiveMapPanel } from "@/components/admin/AdminLiveMapPanel";

export function AdminDeliveryMonitoring({ showLiveMap }: { showLiveMap: boolean }) {
  const router = useRouter();
  const { clearUser } = useAuth();
  const [deliveries, setDeliveries] = useState<AdminDelivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [assigningDeliveryId, setAssigningDeliveryId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    setError("");
    setLoading(true);
    try {
      setDeliveries(await getAdminDeliveries(signal));
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setError(requestError instanceof Error ? requestError.message : "Unable to load delivery assignments.");
      }
    } finally {
      setLoading(false);
    }
  }, [clearUser, router]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function startDeliveryAssignment(delivery: AdminDelivery) {
    setAssigningDeliveryId(delivery.id);
    setActionError("");
    setActionSuccess("");
    try {
      await initiateAdminDeliveryAssignment(delivery.id);
      setActionSuccess(`Assignment processing completed for order #${delivery.orderReference}.`);
      try {
        setDeliveries(await getAdminDeliveries());
      } catch (refreshError) {
        setActionError(
          `Assignment processing completed, but delivery monitoring could not refresh: ${
            refreshError instanceof Error ? refreshError.message : "Unknown error."
          }`
        );
      }
    } catch (requestError) {
      setActionError(requestError instanceof Error ? requestError.message : "Unable to start rider assignment.");
    } finally {
      setAssigningDeliveryId(null);
    }
  }

  return <>
    {showLiveMap && <AdminLiveMapPanel />}
    <section className="admin-activity admin-delivery-monitor">
      <div className="admin-section-heading">
        <div><span className="admin-eyebrow">DELIVERY ASSIGNMENTS</span><h2>Assignment monitoring</h2></div>
        <span>{deliveries.length} deliveries</span>
      </div>
      {actionError && <p className="restaurant-inline-error" role="alert">{actionError}</p>}
      {actionSuccess && <p className="restaurant-success" role="status"><span>✓</span>{actionSuccess}</p>}
      {error && <div className="admin-error" role="alert"><div><strong>Unable to load delivery assignments</strong><span>{error}</span></div><button type="button" onClick={() => void load()}>Try again</button></div>}
      {loading && deliveries.length === 0 ? (
        <div className="admin-empty-state"><span className="admin-loader" /><div><h2>Loading delivery assignments</h2><p>Delivery monitoring will appear here shortly.</p></div></div>
      ) : deliveries.length === 0 ? (
        <div className="admin-empty-state"><span>⇢</span><div><h2>No delivery assignments yet</h2><p>Real delivery records and assignment offers will appear here.</p></div></div>
      ) : (
        <div className="admin-activity-list">
          {deliveries.slice(0, 20).map((delivery) => <article className="admin-activity-row" key={delivery.id}>
            <span className="admin-activity-icon">⇢</span>
            <div>
              <strong>Order #{delivery.orderReference}</strong>
              <small>{delivery.restaurant?.name || "Restaurant unavailable"} · Attempt {delivery.assignmentAttemptCount}</small>
              {delivery.orderStatus === "READY" && delivery.deliveryStatus === "PENDING_ASSIGNMENT" && delivery.assignmentStatus === "PENDING" && (
                <button
                  className={`admin-primary-button${assigningDeliveryId === delivery.id ? " bw-loading-button-parent" : ""}`}
                  type="button"
                  disabled={assigningDeliveryId !== null}
                  onClick={() => void startDeliveryAssignment(delivery)}
                >
                  {assigningDeliveryId === delivery.id
                    ? <><BiteWayLoading variant="button" message="Starting delivery assignment" /> Starting assignment…</>
                    : delivery.assignmentAttemptCount > 0 ? "Retry assignment" : "Start assignment"}
                </button>
              )}
            </div>
            <span className={`admin-order-status ${delivery.assignmentStatus.toLowerCase()}`}>{delivery.assignmentStatus.replaceAll("_", " ")}</span>
            <time>
              {delivery.rider ? `${delivery.rider.name} · ${delivery.rider.availabilityStatus}` : delivery.assignmentStatus === "EXHAUSTED" ? "No eligible rider · exhausted" : "No rider currently assigned"}
              {delivery.assignmentExpiresAt ? ` · expires ${new Date(delivery.assignmentExpiresAt).toLocaleTimeString()}` : ""}
              {delivery.pickedUpAt ? ` · picked ${new Date(delivery.pickedUpAt).toLocaleTimeString()}` : ""}
              {delivery.deliveredAt ? ` · delivered ${new Date(delivery.deliveredAt).toLocaleTimeString()}` : ""}
              {delivery.deliveryDestination ? ` · ${[delivery.deliveryDestination.building, delivery.deliveryDestination.apartment, delivery.deliveryDestination.streetAddress, delivery.deliveryDestination.city].filter(Boolean).join(", ")}` : " · address unavailable"}
            </time>
          </article>)}
        </div>
      )}
    </section>
  </>;
}
