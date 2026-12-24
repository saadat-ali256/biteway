"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import { ApiError } from "@/services/apiClient";
import { logout } from "@/services/authService";
import {
  getAdminLocationMonitoring,
  inspectAdminLocationEligibility,
  type AdminLocationEligibilityReport,
  type AdminLocationMonitoringSnapshot
} from "@/services/adminLocationService";
import "@/app/admin/orders/orders.css";

export function AdminLocationMonitoringPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [snapshot, setSnapshot] = useState<AdminLocationMonitoringSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);

  const [checkRestId, setCheckRestId] = useState("");
  const [checkLat, setCheckLat] = useState("");
  const [checkLng, setCheckLng] = useState("");
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  const [eligibilityReport, setEligibilityReport] = useState<AdminLocationEligibilityReport | null>(null);

  const loadSnapshot = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const data = await getAdminLocationMonitoring(signal);
      if (signal?.aborted) return;
      setSnapshot(data);
      if (!checkRestId && data.restaurants.length > 0) {
        setCheckRestId(data.restaurants[0].id);
      }
    } catch (err) {
      if (signal?.aborted) return;
      if (err instanceof ApiError && err.status === 403) {
        setForbidden(true);
      } else if (!(err instanceof Error && err.name === "AbortError")) {
        setError(err instanceof Error ? err.message : "Unable to load location monitoring.");
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [checkRestId]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    const controller = new AbortController();
    void loadSnapshot(controller.signal);
    return () => controller.abort();
  }, [sessionLoading, user, router, loadSnapshot]);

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

  async function runEligibilityCheck(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checkRestId) {
      setCheckError("Select a restaurant first.");
      return;
    }
    const lat = Number(checkLat);
    const lng = Number(checkLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setCheckError("Enter valid numeric latitude and longitude.");
      return;
    }
    setChecking(true);
    setCheckError("");
    try {
      const report = await inspectAdminLocationEligibility(checkRestId, lat, lng);
      setEligibilityReport(report);
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : "Eligibility check failed.");
    } finally {
      setChecking(false);
    }
  }

  if (sessionLoading || !user) return <AdminSessionLoading description="Checking Super Admin access…" />;
  if (forbidden || user.role !== "SUPER_ADMIN") {
    return (
      <main className="admin-gate">
        <section>
          <span className="admin-gate-icon">403</span>
          <h1>Super Admin access required</h1>
          <p>Live location monitoring and GPS auditing are restricted to Super Admins.</p>
          <Link className="admin-primary-button" href="/">Return to BiteWay</Link>
        </section>
      </main>
    );
  }

  const restaurantsWithIssues = snapshot?.restaurants.filter((r) => r.issues.length > 0) ?? [];
  const liveRiders = snapshot?.riders.filter((r) => r.gpsFreshness === "LIVE") ?? [];

  return (
    <div className="admin-shell">
      <AdminSidebar
        user={user}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onLogout={() => void signOut()}
        loggingOut={loggingOut}
        currentSection="locations"
      />
      <div className="admin-main">
        <AdminHeader
          user={user}
          menuOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen((open) => !open)}
          section="Locations & GPS"
        />
        <main className="admin-content bw-dash-view">
          <section className="admin-page-heading">
            <div>
              <span className="admin-eyebrow">GEOSPATIAL MONITORING</span>
              <h1>Location, 5 km Radius &amp; Live GPS</h1>
              <p>Inspect restaurant and branch pins, approved rider GPS freshness, active two-stage deliveries, and location change audits.</p>
            </div>
            <div className="bw-row-gap-md">
              <button
                type="button"
                className="admin-primary-button"
                onClick={() => void loadSnapshot()}
                disabled={loading}
              >
                {loading ? "Refreshing…" : "Refresh Snapshot"}
              </button>
            </div>
          </section>

          {error && (
            <div className="admin-error" role="alert">
              <div><strong>Monitoring error</strong><span>{error}</span></div>
              <button type="button" onClick={() => void loadSnapshot()}>Retry</button>
            </div>
          )}

          <section className="bw-kpi-grid" aria-label="Geospatial health summary">
            <article className="bw-kpi-card">
              <span>Platform Max Radius</span>
              <strong>{snapshot?.platformMaxDeliveryRadiusKm ?? 5} km</strong>
              <small>Strictly enforced at discovery &amp; checkout</small>
            </article>
            <article className="bw-kpi-card">
              <span>Restaurants with Issues</span>
              <strong>{restaurantsWithIssues.length}</strong>
              <small>Out of {snapshot?.restaurants.length ?? 0} total restaurants</small>
            </article>
            <article className="bw-kpi-card">
              <span>Live Rider GPS</span>
              <strong>{liveRiders.length} / {snapshot?.riders.length ?? 0}</strong>
              <small>Approved riders reporting fresh GPS</small>
            </article>
            <article className="bw-kpi-card">
              <span>Active Deliveries</span>
              <strong>{snapshot?.activeOrders.length ?? 0}</strong>
              <small>Tracked in Stage A / Stage B</small>
            </article>
          </section>

          <section className="bw-card bw-section-pad" aria-label="Delivery eligibility inspector">
            <h2>Delivery Radius Eligibility Inspector</h2>
            <p className="bw-loc-modal-subtitle">
              Test why a restaurant or branch is eligible or hidden for a given customer coordinate pair.
            </p>
            <form className="bw-loc-details-grid" onSubmit={(e) => void runEligibilityCheck(e)}>
              <label className="bw-loc-field">
                <span>Restaurant</span>
                <select className="bw-loc-input" value={checkRestId} onChange={(e) => setCheckRestId(e.target.value)}>
                  {(snapshot?.restaurants ?? []).map((r) => (
                    <option key={r.id} value={r.id}>{r.name} ({r.status})</option>
                  ))}
                </select>
              </label>
              <label className="bw-loc-field">
                <span>Customer Latitude</span>
                <input
                  type="number"
                  step="any"
                  className="bw-loc-input"
                  value={checkLat}
                  onChange={(e) => setCheckLat(e.target.value)}
                  placeholder="31.5204"
                  required
                />
              </label>
              <label className="bw-loc-field">
                <span>Customer Longitude</span>
                <input
                  type="number"
                  step="any"
                  className="bw-loc-input"
                  value={checkLng}
                  onChange={(e) => setCheckLng(e.target.value)}
                  placeholder="74.3587"
                  required
                />
              </label>
              <div className="bw-loc-modal-actions">
                <button type="submit" className="bw-loc-btn-primary" disabled={checking}>
                  {checking ? "Checking…" : "Inspect Eligibility"}
                </button>
              </div>
            </form>
            {checkError && <p className="admin-error" role="alert">{checkError}</p>}
            {eligibilityReport && (
              <div className="bw-loc-badge-row">
                <div>
                  <strong>
                    {eligibilityReport.restaurantName}:{" "}
                    {eligibilityReport.overallEligibility.eligible ? "ELIGIBLE FOR DELIVERY" : "OUTSIDE COVERAGE"}
                  </strong>
                  <p className="bw-loc-modal-subtitle">
                    Source: {eligibilityReport.overallEligibility.source}
                    {eligibilityReport.overallEligibility.matchedBranchName ? ` (${eligibilityReport.overallEligibility.matchedBranchName})` : ""} ·
                    Distance: {eligibilityReport.overallEligibility.distanceKm ?? "N/A"} km ·
                    Effective Radius: {eligibilityReport.overallEligibility.effectiveRadiusKm} km
                    {eligibilityReport.overallEligibility.reason ? ` · ${eligibilityReport.overallEligibility.reason}` : ""}
                  </p>
                </div>
              </div>
            )}
          </section>

          <section className="bw-card bw-section-pad" aria-label="Active orders tracking status">
            <h2>Active Delivery Orders &amp; Stage Telemetry</h2>
            {snapshot?.activeOrders.length ? (
              <div className="bw-table-scroll">
                <table className="bw-admin-table">
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Restaurant / Branch</th>
                      <th>Stage</th>
                      <th>Assignment</th>
                      <th>Rider GPS</th>
                      <th>Issues</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.activeOrders.map((item) => (
                      <tr key={item.orderId}>
                        <td>#{item.orderReference}</td>
                        <td>{item.restaurantName}</td>
                        <td>{item.trackingStage} ({item.deliveryStatus})</td>
                        <td>{item.assignmentStatus}</td>
                        <td>{item.gpsFreshness}</td>
                        <td>{item.issues.length ? item.issues.join("; ") : "OK"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="bw-loc-modal-subtitle">No active deliveries right now.</p>
            )}
          </section>

          <section className="bw-card bw-section-pad" aria-label="Restaurant and branch location registry">
            <h2>Restaurants &amp; Branches ({snapshot?.restaurants.length ?? 0})</h2>
            <div className="bw-table-scroll">
              <table className="bw-admin-table">
                <thead>
                  <tr>
                    <th>Restaurant</th>
                    <th>Status</th>
                    <th>Radius</th>
                    <th>Main Coordinates</th>
                    <th>Branches</th>
                    <th>Diagnostics</th>
                  </tr>
                </thead>
                <tbody>
                  {(snapshot?.restaurants ?? []).map((rest) => (
                    <tr key={rest.id}>
                      <td><strong>{rest.name}</strong><br /><small>{rest.address}</small></td>
                      <td>{rest.status} · {rest.isAvailable ? "Open" : "Paused"}</td>
                      <td>{rest.effectiveDeliveryRadiusKm} km (cfg: {rest.configuredDeliveryCoverageKm} km)</td>
                      <td>{rest.location ? `${rest.location.latitude.toFixed(5)}, ${rest.location.longitude.toFixed(5)}` : "Not set"}</td>
                      <td>
                        {rest.branches.length === 0
                          ? "None"
                          : rest.branches.map((b) => (
                              <div key={b.id}>
                                <small>{b.name}: {b.location ? `${b.location.latitude.toFixed(4)}, ${b.location.longitude.toFixed(4)}` : "Unmapped"} ({b.deliveryRadiusKm} km)</small>
                              </div>
                            ))}
                      </td>
                      <td>{rest.issues.length ? rest.issues.join("; ") : "Healthy"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bw-card bw-section-pad" aria-label="Approved rider GPS status">
            <h2>Approved Rider GPS Freshness ({snapshot?.riders.length ?? 0})</h2>
            <div className="bw-table-scroll">
              <table className="bw-admin-table">
                <thead>
                  <tr>
                    <th>Rider</th>
                    <th>Availability</th>
                    <th>GPS Freshness</th>
                    <th>Accuracy</th>
                    <th>Coordinates</th>
                    <th>Last Ping</th>
                  </tr>
                </thead>
                <tbody>
                  {(snapshot?.riders ?? []).map((rider) => (
                    <tr key={rider.id}>
                      <td>{rider.name}</td>
                      <td>{rider.availabilityStatus}</td>
                      <td>{rider.gpsFreshness}</td>
                      <td>{rider.accuracy != null ? `±${rider.accuracy} m` : "--"}</td>
                      <td>{rider.location ? `${rider.location.latitude.toFixed(5)}, ${rider.location.longitude.toFixed(5)}` : "Unavailable"}</td>
                      <td>{rider.updatedAt ? new Date(rider.updatedAt).toLocaleString() : "Never"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bw-card bw-section-pad" aria-label="Location change audit history">
            <h2>Location Change Audit History</h2>
            {snapshot?.auditLogs.length ? (
              <div className="bw-table-scroll">
                <table className="bw-admin-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Restaurant / Branch</th>
                      <th>Action</th>
                      <th>Actor</th>
                      <th>Radius</th>
                      <th>New Coordinates</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td>{new Date(log.at).toLocaleString()}</td>
                        <td>{log.restaurantName}{log.branchName ? ` · ${log.branchName}` : ""}</td>
                        <td>{log.action}</td>
                        <td>{log.actorName} ({log.actorRole})</td>
                        <td>{log.newRadiusKm != null ? `${log.newRadiusKm} km` : "--"}</td>
                        <td>{log.newLocation ? `${log.newLocation.latitude.toFixed(5)}, ${log.newLocation.longitude.toFixed(5)}` : "--"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="bw-loc-modal-subtitle">No location edits audited yet.</p>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
