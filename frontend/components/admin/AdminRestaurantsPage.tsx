"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import { apiClient, ApiError } from "@/services/apiClient";
import {
  approveAdminRestaurant,
  getAdminRestaurant,
  listAdminRestaurants,
  reactivateAdminRestaurant,
  rejectAdminRestaurant,
  suspendAdminRestaurant,
  updateAdminRestaurantLocation,
  updateAdminCatalogPreview
} from "@/services/adminRestaurantService";
import { logout } from "@/services/authService";
import type {
  AdminRestaurant,
  AdminRestaurantDetail,
  AdminRestaurantStatus,
  AdminRestaurantSummary
} from "@/types/adminRestaurant";
import type { PaginationMetadata } from "@/types/api";

const pageSize = 10;

const statusOptions: Array<{ value: AdminRestaurantStatus | ""; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "PENDING", label: "Pending" },
  { value: "APPROVED", label: "Approved" },
  { value: "ACTIVE", label: "Active (legacy)" },
  { value: "REJECTED", label: "Rejected" },
  { value: "SUSPENDED", label: "Suspended" }
];

const emptySummary: AdminRestaurantSummary = {
  total: 0,
  pending: 0,
  approved: 0,
  rejected: 0,
  suspended: 0
};

function statusLabel(status: AdminRestaurantStatus): string {
  return status === "ACTIVE" ? "Active (legacy)" : status.charAt(0) + status.slice(1).toLowerCase();
}

function formatDate(value: string | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString();
}

function displayError(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

export function AdminRestaurantsPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, error: sessionError, clearUser, refresh } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [restaurants, setRestaurants] = useState<AdminRestaurant[]>([]);
  const [summary, setSummary] = useState<AdminRestaurantSummary>(emptySummary);
  const [pagination, setPagination] = useState<PaginationMetadata | null>(null);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<AdminRestaurantStatus | "">("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [details, setDetails] = useState<AdminRestaurantDetail | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState("");
  const [action, setAction] = useState<"approve" | "reject" | "suspend" | "reactivate" | null>(null);
  const [actionRestaurant, setActionRestaurant] = useState<AdminRestaurant | null>(null);
  const [reason, setReason] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [documentViewerUrl, setDocumentViewerUrl] = useState("");
  const [documentViewerName, setDocumentViewerName] = useState("");
  const [documentViewerMime, setDocumentViewerMime] = useState("");
  const [documentViewerError, setDocumentViewerError] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationError, setLocationError] = useState("");
  const [previewBusy, setPreviewBusy] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadRestaurants = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const result = await listAdminRestaurants({
        page,
        limit: pageSize,
        ...(search ? { search } : {}),
        ...(status ? { status } : {})
      }, signal);
      setRestaurants(result.restaurants);
      setPagination(result.pagination);
      setSummary(result.summary);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (requestError instanceof ApiError && requestError.status === 403) {
        setForbidden(true);
      } else if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setError(displayError(requestError));
      }
    } finally {
      setLoading(false);
    }
  }, [clearUser, page, router, search, status]);

  useEffect(() => {
    if (sessionLoading || sessionError) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") {
      setForbidden(true);
      return;
    }
    const controller = new AbortController();
    void loadRestaurants(controller.signal);
    return () => controller.abort();
  }, [loadRestaurants, refreshKey, router, sessionError, sessionLoading, user]);

  async function signOut() {
    setLoggingOut(true);
    try {
      await logout();
      clearUser();
      router.replace("/login");
    } catch (requestError) {
      setError(displayError(requestError));
    } finally {
      setLoggingOut(false);
    }
  }

  async function openDetails(restaurant: AdminRestaurant) {
    setSelectedId(restaurant._id);
    setDetails(null);
    setDocumentViewerUrl((prev) => { if (prev) URL.revokeObjectURL(prev); return ""; });
    setDetailsError("");
    setLocationError("");
    setDetailsLoading(true);
    try {
      const loaded = await getAdminRestaurant(restaurant._id);
      setDetails(loaded);
      setLatitude(loaded.location ? String(loaded.location.latitude) : "");
      setLongitude(loaded.location ? String(loaded.location.longitude) : "");
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (requestError instanceof ApiError && requestError.status === 403) {
        setForbidden(true);
      } else {
        setDetailsError(displayError(requestError));
      }
    } finally {
      setDetailsLoading(false);
    }
  }

  async function toggleCatalogPreview() {
    if (!details || previewBusy) return;
    setPreviewBusy(true);
    setNotice("");
    try {
      const updated = await updateAdminCatalogPreview(details._id, !details.catalogPreviewEnabled);
      setDetails(updated);
      setNotice(updated.catalogPreviewEnabled
        ? "Catalog preview is visible. Approval and ordering eligibility are unchanged."
        : "Catalog preview is hidden. Approval and ordering eligibility are unchanged.");
      setRefreshKey((current) => current + 1);
    } catch (requestError) {
      setActionError(displayError(requestError));
    } finally {
      setPreviewBusy(false);
    }
  }

  async function saveRestaurantLocation() {
    if (!details || locationBusy) return;
    setLocationError("");
    const emptyLatitude = latitude.trim() === "";
    const emptyLongitude = longitude.trim() === "";
    if (emptyLatitude !== emptyLongitude) {
      setLocationError("Enter both coordinates, or clear both to remove the location.");
      return;
    }
    const location = emptyLatitude ? null : { latitude: Number(latitude), longitude: Number(longitude) };
    if (location && (!Number.isFinite(location.latitude) || location.latitude < -90 || location.latitude > 90 ||
      !Number.isFinite(location.longitude) || location.longitude < -180 || location.longitude > 180)) {
      setLocationError("Latitude must be −90 to 90 and longitude −180 to 180.");
      return;
    }
    setLocationBusy(true);
    try {
      const updated = await updateAdminRestaurantLocation(details._id, location);
      setDetails(updated);
      setLatitude(updated.location ? String(updated.location.latitude) : "");
      setLongitude(updated.location ? String(updated.location.longitude) : "");
      setNotice(`${updated.name} dispatch coordinates were saved.`);
      setRefreshKey((current) => current + 1);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (requestError instanceof ApiError && requestError.status === 403) {
        setForbidden(true);
      } else {
        setLocationError(displayError(requestError));
      }
    } finally {
      setLocationBusy(false);
    }
  }

  function manageRestaurant(restaurantId: string) {
    router.push(`/restaurant/dashboard?restaurantId=${encodeURIComponent(restaurantId)}`);
  }

  async function viewRestaurantDocument(restaurantId: string, documentId: string, name: string, mimeType: string) {
    setDocumentViewerError("");
    setDocumentViewerName(name);
    setDocumentViewerMime(mimeType);
    try {
      const blob = await apiClient.getBlob(`/api/admin/restaurants/${encodeURIComponent(restaurantId)}/documents/${encodeURIComponent(documentId)}`);
      const nextUrl = URL.createObjectURL(blob);
      setDocumentViewerUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
    } catch (requestError) {
      setDocumentViewerError(requestError instanceof Error ? requestError.message : "Document unavailable.");
    }
  }

  useEffect(() => {
    if (!selectedId && !action) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (action && !actionBusy) setAction(null);
        else if (selectedId) setSelectedId("");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [action, actionBusy, selectedId]);

  function beginAction(kind: "approve" | "reject" | "suspend" | "reactivate", restaurant: AdminRestaurant) {
    setAction(kind);
    setActionRestaurant(restaurant);
    setActionError("");
    setReason("");
  }

  async function submitAction() {
    if (!action || !actionRestaurant) return;
    if ((action === "reject" || action === "suspend") && (reason.trim().length < 5 || reason.trim().length > 1000)) {
      setActionError(`Enter a ${action === "reject" ? "rejection" : "suspension"} reason between 5 and 1000 characters.`);
      return;
    }

    setActionBusy(true);
    setActionError("");
    try {
      const updated = action === "approve"
        ? await approveAdminRestaurant(actionRestaurant._id)
        : action === "reject"
          ? await rejectAdminRestaurant(actionRestaurant._id, reason.trim())
          : action === "suspend"
            ? await suspendAdminRestaurant(actionRestaurant._id, reason.trim())
            : await reactivateAdminRestaurant(actionRestaurant._id, reason.trim() || undefined);
      setDetails((current) => current?._id === updated._id ? updated : current);
      const verb = action === "approve" ? "approved" : action === "reject" ? "rejected" : action === "suspend" ? "suspended" : "reactivated";
      setNotice(`${updated.name} was ${verb}.`);
      setAction(null);
      setActionRestaurant(null);
      setRefreshKey((current) => current + 1);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (requestError instanceof ApiError && requestError.status === 403) {
        setForbidden(true);
      } else {
        setActionError(displayError(requestError));
      }
    } finally {
      setActionBusy(false);
    }
  }

  if (sessionError) {
    return <main className="admin-gate"><section><span className="admin-gate-icon">!</span><h1>Session unavailable</h1><p>{sessionError}</p><button className="admin-primary-button" onClick={() => void refresh()}>Retry session</button></section></main>;
  }
  if (sessionLoading || !user) {
    return <AdminSessionLoading description="Checking administrator access…" />;
  }
  if (forbidden || (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN")) {
    return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><p>This account does not have permission to manage restaurants.</p><button className="admin-primary-button" onClick={() => void signOut()}>Sign out</button></section></main>;
  }

  const lastPage = Math.max(1, pagination?.totalPages ?? 1);

  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="restaurants" />
    <div className="admin-main">
      <AdminHeader user={user} section="Restaurants" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((open) => !open)} />
      <main className="admin-content admin-restaurant-content bw-dash-view">
        <section className="admin-page-heading">
          <div><span className="admin-eyebrow">MANAGEMENT</span><h1>Restaurants</h1><p>Review restaurant listings and manage their platform status.</p></div>
          <div className="admin-live-tag"><i /> Live database data</div>
        </section>

        <section className="restaurant-summary-grid" aria-label="Restaurant status summary">
          <SummaryCard label="All restaurants" value={summary.total} icon="▦" accent="green" onClick={() => { setStatus(""); setPage(1); }} />
          <SummaryCard label="Pending review" value={summary.pending} icon="◷" accent="amber" onClick={() => { setStatus("PENDING"); setPage(1); }} />
          <SummaryCard label="Approved / active" value={summary.approved} icon="✓" accent="green" onClick={() => { setStatus("APPROVED"); setPage(1); }} />
          <SummaryCard label="Rejected" value={summary.rejected} icon="×" accent="red" onClick={() => { setStatus("REJECTED"); setPage(1); }} />
          <SummaryCard label="Suspended" value={summary.suspended} icon="Ⅱ" accent="blue" onClick={() => { setStatus("SUSPENDED"); setPage(1); }} />
        </section>

        <section className="admin-restaurant-panel">
          <div className="restaurant-toolbar">
            <div><h2>Restaurant directory</h2><p>Search by restaurant name or restaurant-owner email.</p></div>
            <div className="restaurant-filters">
              <label className="restaurant-search"><span aria-hidden="true">⌕</span><input type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search restaurants or owner email" aria-label="Search restaurants or owner email" /></label>
              <label className="restaurant-status-filter"><span className="sr-only">Filter by status</span><select value={status} onChange={(event) => { setStatus(event.target.value as AdminRestaurantStatus | ""); setPage(1); }}>{statusOptions.map((option) => <option value={option.value} key={option.label}>{option.label}</option>)}</select></label>
            </div>
          </div>

          {notice && <div className="restaurant-success" role="status"><span>✓</span>{notice}<button type="button" onClick={() => setNotice("")} aria-label="Dismiss success message">×</button></div>}
          {error && <div className="admin-error" role="alert"><div><strong>Couldn’t load restaurants</strong><span>{error}</span></div><button onClick={() => void loadRestaurants()}>Try again</button></div>}

          <div className="restaurant-table-wrap">
            <table className="admin-restaurant-table">
              <thead><tr><th>Restaurant</th><th>Owner</th><th>Status</th><th>Added</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {loading && Array.from({ length: 4 }, (_, index) => <tr key={`loading-${index}`} className="restaurant-loading-row"><td colSpan={5}><span /></td></tr>)}
                {!loading && restaurants.map((restaurant) => <tr key={restaurant._id}>
                  <td data-label="Restaurant"><div className="restaurant-name-cell"><span className="restaurant-table-icon">⌂</span><div><strong>{restaurant.name}</strong><small>{restaurant.address}</small></div></div></td>
                  <td data-label="Owner"><div className="restaurant-owner-cell"><strong>{restaurant.owner?.name ?? "Owner unavailable"}</strong><small>{restaurant.owner?.email ?? "—"}</small></div></td>
                  <td data-label="Status"><span className={`restaurant-status-badge ${restaurant.status.toLowerCase()}`}>{statusLabel(restaurant.status)}</span></td>
                  <td data-label="Added" className="restaurant-date-cell">{formatDate(restaurant.createdAt)}</td>
                  <td data-label="Actions"><div className="restaurant-row-actions">
                    <button className="restaurant-action-secondary" type="button" onClick={() => manageRestaurant(restaurant._id)}>Edit</button>
                    <button className="restaurant-action-secondary" type="button" onClick={() => void openDetails(restaurant)}>Details</button>
                    {restaurant.status === "PENDING" && <>
                      <button className="restaurant-action-approve" type="button" onClick={() => beginAction("approve", restaurant)}>Approve</button>
                      <button className="restaurant-action-reject" type="button" onClick={() => beginAction("reject", restaurant)}>Reject</button>
                    </>}
                    {(restaurant.status === "APPROVED" || restaurant.status === "ACTIVE") && (
                      <button className="restaurant-action-reject" type="button" onClick={() => beginAction("suspend", restaurant)}>Suspend</button>
                    )}
                    {restaurant.status === "SUSPENDED" && (
                      <button className="restaurant-action-approve" type="button" onClick={() => beginAction("reactivate", restaurant)}>Reactivate</button>
                    )}
                  </div></td>
                </tr>)}
                {!loading && restaurants.length === 0 && <tr><td colSpan={5}><div className="restaurant-empty"><span>⌂</span><strong>No restaurants found</strong><p>{search || status ? "Try changing the search or status filter." : "Restaurant records will appear here when available."}</p></div></td></tr>}
              </tbody>
            </table>
          </div>

          <div className="restaurant-pagination">
            <span>{pagination ? `${pagination.total} restaurant${pagination.total === 1 ? "" : "s"} · Page ${page} of ${lastPage}` : "Loading results…"}</span>
            <div><button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={!pagination?.hasPreviousPage || loading}>Previous</button><button type="button" onClick={() => setPage((current) => current + 1)} disabled={!pagination?.hasNextPage || loading}>Next</button></div>
          </div>
          <p className="restaurant-legacy-note">Legacy ACTIVE listings are preserved and remain publicly discoverable; new approvals use APPROVED.</p>
        </section>

        <footer className="admin-content-footer">BiteWay Admin <span>·</span> Review actions are recorded with the administrator and timestamp.</footer>
      </main>
    </div>

    {selectedId && <div className="restaurant-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { setSelectedId(null); setDetails(null); } }}>
      <section className="restaurant-modal restaurant-details-modal" role="dialog" aria-modal="true" aria-labelledby="restaurant-details-title">
        <div className="restaurant-modal-header"><div><span className="admin-eyebrow">RESTAURANT PROFILE</span><h2 id="restaurant-details-title">{details?.name ?? "Restaurant details"}</h2></div><button type="button" onClick={() => { setSelectedId(null); setDetails(null); }} aria-label="Close restaurant details">×</button></div>
        {detailsLoading && <div className="restaurant-modal-loading"><span className="admin-loader" />Loading restaurant details…</div>}
        {detailsError && <p className="restaurant-inline-error" role="alert">{detailsError}</p>}
        {details && <div className="restaurant-details-content">
          <div className="restaurant-detail-status"><span className={`restaurant-status-badge ${details.status.toLowerCase()}`}>{statusLabel(details.status)}</span><span>Added {formatDate(details.createdAt)}</span></div>
          <div className="restaurant-detail-grid">
            <DetailField label="Restaurant name" value={details.name} />
            <DetailField label="Address" value={details.address} />
            <DetailField label="Description" value={details.description || "No description provided"} />
            <DetailField label="Commission rate" value={`${details.commissionRate}%`} />
            <DetailField label="Owner name" value={details.owner?.name ?? "Owner unavailable"} />
            <DetailField label="Owner email" value={details.owner?.email ?? "—"} />
            <DetailField label="Owner phone" value={details.owner?.phone ?? "—"} />
            {details.contactPhone && <DetailField label="Restaurant phone" value={details.contactPhone} />}
            {details.contactEmail && <DetailField label="Restaurant email" value={details.contactEmail} />}
            {details.cuisineCategory && <DetailField label="Cuisine category" value={details.cuisineCategory} />}
            {details.operatingHours && <DetailField label="Operating hours" value={details.operatingHours} />}
            <DetailField label="Owner email verification" value={details.emailVerified ? "Verified" : "Pending or unverified"} />
            {details.approvedBy && <DetailField label="Approved by (admin ID)" value={details.approvedBy} />}
            {details.approvedAt && <DetailField label="Approved at" value={new Date(details.approvedAt).toLocaleString()} />}
            {details.rejectedBy && <DetailField label="Rejected by (admin ID)" value={details.rejectedBy} />}
            {details.rejectedAt && <DetailField label="Rejected at" value={new Date(details.rejectedAt).toLocaleString()} />}
            {details.rejectionReason && <DetailField label="Rejection reason" value={details.rejectionReason} />}
            {details.performance && <>
              <DetailField label="Total orders" value={String(details.performance.orderCount)} />
              <DetailField label="Delivered / Cancelled" value={`${details.performance.deliveredCount} / ${details.performance.cancelledCount}`} />
              <DetailField label="Gross subtotal" value={`$${(details.performance.grossSubtotalCents / 100).toFixed(2)}`} />
              <DetailField label="Customer rating" value={details.performance.averageRating !== null ? `${details.performance.averageRating} (${details.performance.reviewCount} reviews)` : "No reviews"} />
            </>}
          </div>
          <section className="restaurant-review-history">
            <h3>Catalog preview visibility</h3>
            <p>Controls customer-facing preview visibility only. It does not approve the restaurant, assign an owner or enable ordering.</p>
            <div className="restaurant-modal-actions">
              <button type="button" className="restaurant-action-secondary" disabled={previewBusy} onClick={() => void toggleCatalogPreview()}>
                {previewBusy ? "Saving…" : details.catalogPreviewEnabled ? "Hide catalog preview" : "Show catalog preview"}
              </button>
              <span>Current: {details.catalogPreviewEnabled ? "Visible" : "Hidden"} · Approval: {details.status}</span>
            </div>
          </section>
          <section className="restaurant-review-history restaurant-location-editor">
            <h3>Dispatch coordinates</h3>
            <p>Set verified map-pin coordinates to enable distance-based rider assignment. No address geocoding is performed.</p>
            <div className="restaurant-location-fields">
              <label>Latitude<input type="number" step="any" min="-90" max="90" value={latitude} onChange={(event) => setLatitude(event.target.value)} /></label>
              <label>Longitude<input type="number" step="any" min="-180" max="180" value={longitude} onChange={(event) => setLongitude(event.target.value)} /></label>
            </div>
            {locationError && <p className="restaurant-inline-error" role="alert">{locationError}</p>}
            <div className="restaurant-modal-actions">
              <button type="button" className="restaurant-action-secondary" onClick={() => { setLatitude(""); setLongitude(""); }} disabled={locationBusy}>Clear coordinates</button>
              <button type="button" className="restaurant-action-approve" onClick={() => void saveRestaurantLocation()} disabled={locationBusy}>{locationBusy ? "Saving…" : "Save coordinates"}</button>
            </div>
          </section>
          {details.documents && <div className="restaurant-review-history"><h3>Submitted documents</h3><div className="restaurant-document-buttons">
            {([
              ["Logo", details.documents.logo],
              ["Cover image", details.documents.coverImage],
              ["Business registration", details.documents.businessRegistration],
              ["Owner identity", details.documents.ownerIdentity],
              ["Additional", details.documents.additional]
            ] as const).map(([label, document]) => <button type="button" className="restaurant-action-secondary" key={label} disabled={!document} onClick={() => document && void viewRestaurantDocument(details._id, document.documentId, document.originalName, document.mimeType)}>
              {document ? `View ${label}` : `${label}: Not submitted`}
            </button>)}
          </div>{documentViewerError && <p className="restaurant-inline-error">{documentViewerError}</p>}{documentViewerUrl && <div className="restaurant-document-viewer">{documentViewerMime === "application/pdf" ? <iframe src={documentViewerUrl} title={documentViewerName} /> : <img src={documentViewerUrl} alt={documentViewerName} />}<button type="button" onClick={() => { URL.revokeObjectURL(documentViewerUrl); setDocumentViewerUrl(""); }}>Close document</button></div>}</div>}
          {details.reviewHistory.length > 0 && <div className="restaurant-review-history"><h3>Review history</h3>{details.reviewHistory.map((entry, index) => <div key={`${entry.action}-${entry.at}-${index}`}><strong>{entry.action}</strong><span>{new Date(entry.at).toLocaleString()} · Admin {entry.administratorId}</span>{entry.reason && <p>{entry.reason}</p>}</div>)}</div>}
          <div className="restaurant-modal-actions"><button className="restaurant-action-secondary" type="button" onClick={() => manageRestaurant(details._id)}>Edit restaurant</button></div>
          {details.status === "PENDING" && <div className="restaurant-modal-actions"><button className="restaurant-action-reject" type="button" onClick={() => beginAction("reject", details)}>Reject</button><button className="restaurant-action-approve" type="button" onClick={() => beginAction("approve", details)}>Approve restaurant</button></div>}
          {(details.status === "APPROVED" || details.status === "ACTIVE") && <div className="restaurant-modal-actions"><button className="restaurant-action-reject" type="button" onClick={() => beginAction("suspend", details)}>Suspend restaurant</button></div>}
          {details.status === "SUSPENDED" && <div className="restaurant-modal-actions"><button className="restaurant-action-approve" type="button" onClick={() => beginAction("reactivate", details)}>Reactivate restaurant</button></div>}
        </div>}
      </section>
    </div>}

    {action && actionRestaurant && <div className="restaurant-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !actionBusy) setAction(null); }}>
      <section className="restaurant-modal restaurant-action-modal" role="dialog" aria-modal="true" aria-labelledby="restaurant-action-title">
        <div className="restaurant-modal-header"><div><span className="admin-eyebrow">{action === "approve" ? "APPROVAL" : action === "reject" ? "REJECTION" : action === "suspend" ? "SUSPENSION" : "REACTIVATION"}</span><h2 id="restaurant-action-title">{action === "approve" ? "Approve restaurant?" : action === "reject" ? "Reject restaurant" : action === "suspend" ? "Suspend restaurant" : "Reactivate restaurant?"}</h2></div><button type="button" onClick={() => setAction(null)} disabled={actionBusy} aria-label="Close confirmation">×</button></div>
        <p className="restaurant-action-copy">{action === "approve" ? <>Approve <strong>{actionRestaurant.name}</strong>? This changes its status to APPROVED and makes it publicly discoverable.</> : action === "reject" ? <>Reject <strong>{actionRestaurant.name}</strong>. The reason will be stored in its review history.</> : action === "suspend" ? <>Suspend <strong>{actionRestaurant.name}</strong>? It will be hidden from public discovery and ordering until reactivated.</> : <>Reactivate <strong>{actionRestaurant.name}</strong>? Its status will return to APPROVED.</>}</p>
        {(action === "reject" || action === "suspend") && <label className="restaurant-reason-field"><span>Reason {action === "reject" ? "for rejection" : "for suspension"} <b>Required</b></span><textarea value={reason} onChange={(event) => setReason(event.target.value)} minLength={5} maxLength={1000} rows={5} placeholder={`Explain why this restaurant is being ${action === "reject" ? "rejected" : "suspended"}.`} required /></label>}
        {actionError && <p className="restaurant-inline-error" role="alert">{actionError}</p>}
        <div className="restaurant-modal-actions"><button className="restaurant-action-secondary" type="button" onClick={() => setAction(null)} disabled={actionBusy}>Cancel</button><button className={`${action === "approve" || action === "reactivate" ? "restaurant-action-approve" : "restaurant-action-reject"}${actionBusy ? " bw-loading-button-parent" : ""}`} type="button" onClick={() => void submitAction()} disabled={actionBusy || ((action === "reject" || action === "suspend") && reason.trim().length < 5)}>{actionBusy && <BiteWayLoading variant="button" message="Saving restaurant changes" />}{actionBusy ? "Saving…" : action === "approve" ? "Confirm approval" : action === "reject" ? "Confirm rejection" : action === "suspend" ? "Confirm suspension" : "Confirm reactivation"}</button></div>
      </section>
    </div>}
  </div>;
}

function SummaryCard({
  label,
  value,
  icon,
  accent,
  onClick
}: {
  label: string;
  value: number;
  icon: string;
  accent: "red" | "amber" | "green" | "blue";
  onClick: () => void;
}) {
  return <button type="button" className="restaurant-summary-card" onClick={onClick}>
    <span className={`admin-stat-icon ${accent}`}>{icon}</span><span className="restaurant-summary-label">{label}</span><strong>{value.toLocaleString()}</strong>
  </button>;
}

function DetailField({ label, value }: { label: string; value: string }) {
  return <div className="restaurant-detail-field"><span>{label}</span><strong>{value}</strong></div>;
}
