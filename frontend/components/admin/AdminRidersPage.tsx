"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { AdminDeliveryMonitoring } from "@/components/admin/AdminDeliveryMonitoring";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import { apiClient, ApiError } from "@/services/apiClient";
import { logout } from "@/services/authService";
import {
  approveAdminRider,
  getAdminRider,
  getRiderHistory,
  listAdminRiders,
  reactivateAdminRider,
  rejectAdminRider,
  suspendAdminRider
} from "@/services/adminRiderService";
import type { RiderAvailabilityStatus, RiderProfile, RiderStatus, RiderSummary, RiderDocument } from "@/types/adminRider";
import type { PaginationMetadata } from "@/types/api";

const emptySummary: RiderSummary = { total: 0, pending: 0, approved: 0, rejected: 0, suspended: 0, availability: { online: 0, offline: 0, busy: 0 } };
const statuses: Array<RiderStatus | ""> = ["", "PENDING", "APPROVED", "REJECTED", "SUSPENDED"];
const availabilityStatuses: Array<RiderAvailabilityStatus | ""> = ["", "ONLINE", "OFFLINE", "BUSY"];

export function AdminRidersPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, error: sessionError, clearUser, refresh } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [riders, setRiders] = useState<RiderProfile[]>([]);
  const [summary, setSummary] = useState<RiderSummary>(emptySummary);
  const [pagination, setPagination] = useState<PaginationMetadata | null>(null);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<RiderStatus | "">("");
  const [availability, setAvailability] = useState<RiderAvailabilityStatus | "">("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [selected, setSelected] = useState<RiderProfile | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [action, setAction] = useState<"APPROVE" | "REJECT" | "SUSPEND" | "REACTIVATE" | null>(null);
  const [reason, setReason] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [documentUrl, setDocumentUrl] = useState("");
  const [profilePhotoUrl, setProfilePhotoUrl] = useState("");
  const [documentName, setDocumentName] = useState("");
  const [documentType, setDocumentType] = useState("");
  const [documentError, setDocumentError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const result = await listAdminRiders({ page, limit: 10, ...(search ? { search } : {}), ...(status ? { status } : {}), ...(availability ? { availability } : {}) }, signal);
      setRiders(result.riders); setPagination(result.pagination); setSummary(result.summary);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) { clearUser(); router.replace("/login"); }
      else if (requestError instanceof ApiError && requestError.status === 403) setForbidden(true);
      else if (!(requestError instanceof Error && requestError.name === "AbortError")) setError(requestError instanceof Error ? requestError.message : "Unable to load riders.");
    } finally { setLoading(false); }
  }, [availability, clearUser, page, router, search, status]);

  useEffect(() => {
    if (sessionLoading || sessionError) return;
    if (!user) { router.replace("/login"); return; }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") { setForbidden(true); return; }
    const controller = new AbortController(); void load(controller.signal);
    return () => controller.abort();
  }, [load, router, sessionError, sessionLoading, user]);

  useEffect(() => {
    return () => {
      if (documentUrl) URL.revokeObjectURL(documentUrl);
    };
  }, [documentUrl]);

  useEffect(() => {
    return () => {
      if (profilePhotoUrl) URL.revokeObjectURL(profilePhotoUrl);
    };
  }, [profilePhotoUrl]);

  useEffect(() => {
    if (!selected && !action) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (action && !actionBusy) setAction(null);
        else if (selected) setSelected(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [action, actionBusy, selected]);

  async function signOut() {
    setLoggingOut(true);
    try { await logout(); clearUser(); router.replace("/login"); }
    finally { setLoggingOut(false); }
  }

  async function openDetails(rider: RiderProfile) {
    setDetailsLoading(true);
    setSelected(rider);
    setError("");
    setDocumentError("");
    if (documentUrl) {
      URL.revokeObjectURL(documentUrl);
      setDocumentUrl("");
    }
    if (profilePhotoUrl) {
      URL.revokeObjectURL(profilePhotoUrl);
      setProfilePhotoUrl("");
    }
    try {
      const [profile, history] = await Promise.all([getAdminRider(rider._id), getRiderHistory(rider._id)]);
      setSelected({ ...profile, reviewHistory: history });
      const avatarDoc = profile.documents?.profilePhoto;
      if (avatarDoc) {
        apiClient
          .getBlob(`/api/admin/riders/${encodeURIComponent(profile._id)}/documents/${encodeURIComponent(avatarDoc.documentId)}`)
          .then((blob) => setProfilePhotoUrl(URL.createObjectURL(blob)))
          .catch(() => undefined);
      }
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Unable to load rider details."); }
    finally { setDetailsLoading(false); }
  }

  async function viewDocument(rider: RiderProfile, document: RiderDocument) {
    setDocumentError("");
    setDocumentName(document.originalName);
    setDocumentType(document.mimeType);
    try {
      const blob = await apiClient.getBlob(`/api/admin/riders/${encodeURIComponent(rider._id)}/documents/${encodeURIComponent(document.documentId)}`);
      const nextUrl = URL.createObjectURL(blob);
      setDocumentUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
    } catch (requestError) { setDocumentError(requestError instanceof Error ? requestError.message : "Document unavailable."); }
  }

  async function submitAction() {
    if (!selected || !action) return;
    if ((action === "REJECT" || action === "SUSPEND") && (reason.trim().length < 5 || reason.trim().length > 1000)) {
      setActionError("Enter a reason between 5 and 1000 characters."); return;
    }
    setActionBusy(true); setActionError("");
    try {
      let updated: RiderProfile;
      if (action === "APPROVE") updated = await approveAdminRider(selected._id, reason.trim() || undefined);
      else if (action === "REJECT") updated = await rejectAdminRider(selected._id, reason.trim());
      else if (action === "SUSPEND") updated = await suspendAdminRider(selected._id, reason.trim());
      else updated = await reactivateAdminRider(selected._id, reason.trim() || undefined);
      setSelected(updated); setNotice(`Rider ${action === "REACTIVATE" ? "reactivated" : action === "APPROVE" ? "approved" : action === "REJECT" ? "rejected" : "suspended"} successfully.`);
      setAction(null); setReason(""); await load();
    } catch (requestError) { setActionError(requestError instanceof Error ? requestError.message : "The rider action failed."); }
    finally { setActionBusy(false); }
  }

  if (sessionError) return <main className="admin-gate"><section><h1>Session unavailable</h1><p>{sessionError}</p><button className="admin-primary-button" onClick={() => void refresh()}>Retry</button></section></main>;
  if (sessionLoading || !user) return <AdminSessionLoading />;
  if (forbidden) return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><button className="admin-primary-button" onClick={() => void signOut()}>Sign out</button></section></main>;

  const lastPage = Math.max(1, pagination?.totalPages ?? 1);
  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="riders" />
    <div className="admin-main">
      <AdminHeader user={user} section="Riders" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((open) => !open)} />
      <main className="admin-content admin-rider-content bw-dash-view">
        <section className="admin-page-heading"><div><span className="admin-eyebrow">VERIFICATION</span><h1>Rider management</h1><p>Review rider identity, vehicle details, and account status.</p></div><div className="admin-live-tag"><i /> Live database data</div></section>
        <AdminDeliveryMonitoring showLiveMap={user.role === "SUPER_ADMIN"} />
        <section className="rider-summary-grid">
          {([{ label: "All riders", value: summary.total, key: "" }, { label: "Pending", value: summary.pending, key: "PENDING" }, { label: "Approved", value: summary.approved, key: "APPROVED" }, { label: "Rejected", value: summary.rejected, key: "REJECTED" }, { label: "Suspended", value: summary.suspended, key: "SUSPENDED" }] as const).map((item) => <button className="rider-summary-card" key={item.label} onClick={() => { setStatus(item.key); setPage(1); }}><span>{item.label}</span><strong>{item.value}</strong></button>)}
        </section>
        <section className="rider-summary-grid rider-availability-summary">
          {([
            { label: "Online", value: summary.availability.online, key: "ONLINE" },
            { label: "Offline", value: summary.availability.offline, key: "OFFLINE" },
            { label: "Busy", value: summary.availability.busy, key: "BUSY" }
          ] as const).map((item) => <button className={`rider-summary-card availability-${item.key.toLowerCase()}`} key={item.label} onClick={() => { setAvailability((current) => current === item.key ? "" : item.key); setPage(1); }} aria-pressed={availability === item.key}><span>{item.label} availability</span><strong>{item.value}</strong></button>)}
        </section>
        <section className="admin-rider-panel">
          <div className="rider-toolbar"><div><h2>Rider directory</h2><p>Search name, email, or phone number.</p></div><div className="rider-filters"><input type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search riders" aria-label="Search riders" /><select value={status} onChange={(event) => { setStatus(event.target.value as RiderStatus | ""); setPage(1); }}>{statuses.map((value) => <option key={value || "all"} value={value}>{value ? value : "All approval statuses"}</option>)}</select><select value={availability} onChange={(event) => { setAvailability(event.target.value as RiderAvailabilityStatus | ""); setPage(1); }}>{availabilityStatuses.map((value) => <option key={value || "all"} value={value}>{value ? value : "All availability"}</option>)}</select></div></div>
          {notice && <div className="restaurant-success" role="status">{notice}<button onClick={() => setNotice("")}>×</button></div>}
          {error && <div className="admin-error" role="alert"><div><strong>Unable to complete the request</strong><span>{error}</span></div><button onClick={() => void load()}>Try again</button></div>}
          <div className="rider-table-wrap"><table className="admin-rider-table"><thead><tr><th>Rider</th><th>Contact</th><th>Vehicle</th><th>Approval / account</th><th>Availability</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>
            {loading && <tr><td colSpan={6} className="rider-loading">Loading rider profiles…</td></tr>}
            {!loading && riders.map((rider) => <tr key={rider._id}><td data-label="Rider"><div className="rider-table-profile"><span className={`rider-table-avatar availability-${rider.availabilityStatus.toLowerCase()}`} role="img" aria-label={`${rider.name}, ${rider.availabilityStatus}`}>{rider.name.trim().charAt(0).toUpperCase() || "R"}<i aria-hidden="true" /></span><div className="rider-table-profile-copy"><strong>{rider.name}</strong><small>{rider.cnicMasked ? `CNIC ${rider.cnicMasked}` : "CNIC not submitted"}</small></div></div></td><td data-label="Contact"><strong>{rider.email}</strong><small>{rider.phone}</small></td><td data-label="Vehicle"><strong>{rider.vehicleMakeModel || "Not submitted"}</strong><small>{rider.vehicleRegistrationMasked ? `Registration ${rider.vehicleRegistrationMasked}` : "No registration submitted"}</small></td><td data-label="Approval / account"><span className={`rider-status ${rider.status.toLowerCase()}`}>{rider.status}</span><small>{rider.accountStatus || "Account status unavailable"} · {rider.emailVerified ? "Email verified" : "Email unverified"}</small></td><td data-label="Availability"><span className={`rider-status availability-${rider.availabilityStatus.toLowerCase()}`}>{rider.availabilityStatus}</span><small>{rider.availabilityUpdatedAt ? new Date(rider.availabilityUpdatedAt).toLocaleString() : "No status changes"}</small></td><td data-label="Actions"><button className="restaurant-action-secondary" onClick={() => void openDetails(rider)}>View profile</button></td></tr>)}
            {!loading && riders.length === 0 && <tr><td colSpan={6}><div className="rider-empty"><span>⇢</span><strong>No rider profiles found</strong><p>Real rider registrations and their submitted details will appear here.</p></div></td></tr>}
          </tbody></table></div>
          <div className="restaurant-pagination"><span>{pagination ? `${pagination.total} rider${pagination.total === 1 ? "" : "s"} · Page ${page} of ${lastPage}` : "Loading…"}</span><div><button disabled={!pagination?.hasPreviousPage || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</button><button disabled={!pagination?.hasNextPage || loading} onClick={() => setPage((value) => value + 1)}>Next</button></div></div>
        </section>
      </main>
    </div>
    {selected && <div className="restaurant-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><section className="restaurant-modal rider-details-modal" role="dialog" aria-modal="true"><div className="restaurant-modal-header"><div className="csp-inline-62b398623f6f"><span className={`rider-profile-avatar availability-${(selected.availabilityStatus || "OFFLINE").toLowerCase()}`} title={`Rider ${selected.availabilityStatus || "OFFLINE"}`} aria-label={`${selected.name}, ${selected.availabilityStatus || "OFFLINE"}`} role="img">{profilePhotoUrl ? <img src={profilePhotoUrl} alt="" /> : selected.name.trim().charAt(0).toUpperCase()}<i aria-hidden="true" /></span><div className="csp-inline-9bf27b2fcfde"><span className="admin-eyebrow">RIDER PROFILE</span><h2>{selected.name}</h2></div></div><button onClick={() => setSelected(null)}>×</button></div>{detailsLoading ? <div className="restaurant-modal-loading"><span className="admin-loader" />Loading rider verification…</div> : <div className="rider-details">
      <div className="rider-detail-status"><span className={`rider-status ${selected.status.toLowerCase()}`}>{selected.status}</span><span>Account: {selected.accountStatus || "Unknown"} · Email: {selected.emailVerified ? "Verified" : "Unverified"} · Availability: {selected.availabilityStatus || "OFFLINE"}</span></div>
      <div className="rider-detail-grid">
        <div><span>Phone</span><strong>{selected.phone}</strong></div><div><span>Address</span><strong>{selected.address || "Not submitted"}</strong></div><div><span>Date of birth</span><strong>{selected.dateOfBirth ? new Date(selected.dateOfBirth).toLocaleDateString() : "Not submitted"}</strong></div><div><span>CNIC</span><strong>{selected.cnicMasked || "Not submitted"}</strong></div><div><span>License</span><strong>{selected.licenseMasked || "Not submitted"}</strong></div><div><span>License expiry</span><strong>{selected.licenseExpiryDate ? new Date(selected.licenseExpiryDate).toLocaleDateString() : "Not submitted"}</strong></div><div><span>Vehicle</span><strong>{selected.vehicleType || "Not submitted"} · {selected.vehicleMakeModel || "—"}</strong></div><div><span>Registration</span><strong>{selected.vehicleRegistrationMasked || "Not submitted"}</strong></div><div><span>Color</span><strong>{selected.vehicleColor || "Not submitted"}</strong></div>
      </div>
      <h3 className="rider-section-title">Verification documents</h3>
      <div className="rider-document-grid">
        {([
          ["CNIC front", selected.documents.cnicFront],
          ["CNIC back", selected.documents.cnicBack],
          ["Driving license", selected.documents.drivingLicenseImage],
          ["Vehicle registration", selected.documents.vehicleRegistrationDocument],
          ["Insurance", selected.documents.insuranceDocument],
          ["Profile photo", selected.documents.profilePhoto]
        ] as const).map(([label, document]) => <button key={label} type="button" onClick={() => document && void viewDocument(selected, document)} disabled={!document}><span>{label}</span><strong>{document ? "View securely" : "Not submitted"}</strong></button>)}
      </div>
      {documentError && <p className="restaurant-inline-error">{documentError}</p>}
      {documentUrl && <div className="rider-document-viewer">{documentType === "application/pdf" ? <iframe src={documentUrl} title={documentName} /> : <img src={documentUrl} alt={documentName} />}<button onClick={() => { URL.revokeObjectURL(documentUrl); setDocumentUrl(""); }}>Close document</button></div>}
      {selected.rejectionReason && <div className="rider-rejection"><span>Rejection reason</span><p>{selected.rejectionReason}</p></div>}
      {selected.verificationNotes && <div className="rider-rejection"><span>Verification notes</span><p>{selected.verificationNotes}</p></div>}
      <h3 className="rider-section-title">Review history</h3>
      <div className="rider-history">{selected.reviewHistory.length ? selected.reviewHistory.map((entry, index) => <div key={`${entry.at}-${index}`}><strong>{entry.action}</strong><span>{new Date(entry.at).toLocaleString()}</span>{entry.reason && <p>{entry.reason}</p>}{entry.notes && <p>{entry.notes}</p>}</div>) : <p>No review actions recorded.</p>}</div>
      <div className="restaurant-modal-actions">
        {(selected.status === "PENDING") && <><button className="restaurant-action-reject" onClick={() => { setAction("REJECT"); setReason(""); }}>Reject</button><button className="restaurant-action-approve" onClick={() => { setAction("APPROVE"); setReason(""); }}>Approve rider</button></>}
        {selected.status === "APPROVED" && <button className="restaurant-action-reject" onClick={() => { setAction("SUSPEND"); setReason(""); }}>Suspend rider</button>}
        {selected.status === "SUSPENDED" && <button className="restaurant-action-approve" onClick={() => { setAction("REACTIVATE"); setReason(""); }}>Reactivate rider</button>}
      </div>
    </div>}</section></div>}
    {action && selected && <div className="restaurant-modal-backdrop"><section className="restaurant-modal rider-action-modal" role="dialog" aria-modal="true"><div className="restaurant-modal-header"><div><span className="admin-eyebrow">CONFIRMATION</span><h2>{action === "APPROVE" ? "Approve rider?" : action === "REJECT" ? "Reject rider" : action === "SUSPEND" ? "Suspend rider" : "Reactivate rider"}</h2></div><button onClick={() => setAction(null)}>×</button></div><p className="restaurant-action-copy">{action === "APPROVE" ? `Approve ${selected.name}?` : action === "REJECT" ? `Reject ${selected.name}. A reason is required.` : action === "SUSPEND" ? `Suspend ${selected.name}. A reason is required.` : `Reactivate ${selected.name}?`}</p>{(action === "REJECT" || action === "SUSPEND") && <label className="restaurant-reason-field"><span>{action === "REJECT" ? "Rejection reason" : "Suspension reason"} <b>Required</b></span><textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={5} minLength={5} maxLength={1000} /></label>}{(action === "APPROVE" || action === "REACTIVATE") && <label className="restaurant-reason-field"><span>Verification notes <b>Optional</b></span><textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={4} maxLength={1000} /></label>}{actionError && <p className="restaurant-inline-error">{actionError}</p>}<div className="restaurant-modal-actions"><button className="restaurant-action-secondary" onClick={() => setAction(null)}>Cancel</button><button className={`${action === "REJECT" || action === "SUSPEND" ? "restaurant-action-reject" : "restaurant-action-approve"}${actionBusy ? " bw-loading-button-parent" : ""}`} disabled={actionBusy || (action === "REJECT" || action === "SUSPEND") && reason.trim().length < 5} onClick={() => void submitAction()}>{actionBusy && <BiteWayLoading variant="button" message="Saving rider changes" />}{actionBusy ? "Saving…" : "Confirm"}</button></div></section></div>}
  </div>;
}
