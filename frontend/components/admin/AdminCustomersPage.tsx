"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import { logout } from "@/services/authService";
import {
  getAdminCustomer,
  listAdminCustomerOrders,
  listAdminCustomers,
  updateAdminCustomerStatus
} from "@/services/adminCustomerService";
import { ApiError } from "@/services/apiClient";
import type {
  AdminCustomerDetails,
  AdminCustomerOrder,
  AdminCustomerRecord,
  AdminCustomerSummary,
  CustomerAccountStatus,
  CustomerStatusTransition
} from "@/types/adminCustomer";
import type { PaginationMetadata } from "@/types/api";

const emptySummary: AdminCustomerSummary = { total: 0, verified: 0, unverified: 0, active: 0, suspended: 0, recentlyRegistered: 0 };
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const formatMoney = (cents: number) => currency.format(cents / 100);
const formatDate = (value: string) => new Date(value).toLocaleDateString();

export function AdminCustomersPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, error: sessionError, clearUser, refresh } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [customers, setCustomers] = useState<AdminCustomerRecord[]>([]);
  const [summary, setSummary] = useState<AdminCustomerSummary>(emptySummary);
  const [pagination, setPagination] = useState<PaginationMetadata | null>(null);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<CustomerAccountStatus | "">("");
  const [verified, setVerified] = useState<"" | "true" | "false">("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<"createdAt" | "name" | "email">("createdAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [selected, setSelected] = useState<AdminCustomerDetails | null>(null);
  const [selectedRow, setSelectedRow] = useState<AdminCustomerRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [orders, setOrders] = useState<AdminCustomerOrder[]>([]);
  const [ordersPagination, setOrdersPagination] = useState<PaginationMetadata | null>(null);
  const [ordersPage, setOrdersPage] = useState(1);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [modalError, setModalError] = useState("");
  const [action, setAction] = useState<CustomerStatusTransition | null>(null);
  const [reason, setReason] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const result = await listAdminCustomers({
        page,
        limit: 10,
        ...(search ? { search } : {}),
        ...(status ? { status } : {}),
        ...(verified ? { emailVerified: verified === "true" } : {}),
        ...(fromDate ? { fromDate } : {}),
        ...(toDate ? { toDate } : {}),
        sortBy,
        sortOrder
      }, signal);
      setCustomers(result.customers);
      setPagination(result.pagination);
      setSummary(result.summary);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) { clearUser(); router.replace("/login"); }
      else if (requestError instanceof ApiError && requestError.status === 403) setForbidden(true);
      else if (!(requestError instanceof Error && requestError.name === "AbortError")) setError(requestError instanceof Error ? requestError.message : "Unable to load customers.");
    } finally { setLoading(false); }
  }, [clearUser, fromDate, page, router, search, sortBy, sortOrder, status, toDate, verified]);

  useEffect(() => {
    if (sessionLoading || sessionError) return;
    if (!user) { router.replace("/login"); return; }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") { setForbidden(true); return; }
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, router, sessionError, sessionLoading, user]);

  async function signOut() {
    setLoggingOut(true);
    try { await logout(); clearUser(); router.replace("/login"); }
    finally { setLoggingOut(false); }
  }

  async function openDetails(customer: AdminCustomerRecord) {
    setSelectedRow(customer);
    setSelected(null);
    setOrders([]);
    setOrdersPage(1);
    setModalError("");
    setDetailLoading(true);
    try {
      const [details, orderResult] = await Promise.all([
        getAdminCustomer(customer.id),
        listAdminCustomerOrders(customer.id, 1, 10)
      ]);
      setSelected(details);
      setOrders(orderResult.orders);
      setOrdersPagination(orderResult.pagination);
    } catch (requestError) {
      setModalError(requestError instanceof Error ? requestError.message : "Unable to load customer details.");
    } finally { setDetailLoading(false); }
  }

  async function changeOrdersPage(nextPage: number) {
    if (!selected) return;
    setOrdersLoading(true);
    setModalError("");
    try {
      const result = await listAdminCustomerOrders(selected.customer.id, nextPage, 10);
      setOrders(result.orders);
      setOrdersPagination(result.pagination);
      setOrdersPage(nextPage);
    } catch (requestError) {
      setModalError(requestError instanceof Error ? requestError.message : "Unable to load customer orders.");
    } finally { setOrdersLoading(false); }
  }

  async function submitStatusChange() {
    if (!selected || !action) return;
    if (action === "SUSPENDED" && (reason.trim().length < 5 || reason.trim().length > 1000)) {
      setActionError("Enter a suspension reason between 5 and 1000 characters.");
      return;
    }
    setActionBusy(true);
    setActionError("");
    try {
      await updateAdminCustomerStatus(selected.customer.id, action, reason.trim() || undefined);
      setNotice(`Customer ${action === "SUSPENDED" ? "suspended" : "reactivated"} successfully.`);
      setAction(null);
      setReason("");
      await Promise.all([load(), openDetails(selectedRow ?? {
        ...selected.customer,
        orderCount: selected.orderSummary.orderCount,
        totalOrderValueCents: selected.orderSummary.totalOrderValueCents
      })]);
    } catch (requestError) {
      setActionError(requestError instanceof Error ? requestError.message : "The account status update failed.");
    } finally { setActionBusy(false); }
  }

  if (sessionError) return <main className="admin-gate"><section><h1>Session unavailable</h1><p>{sessionError}</p><button className="admin-primary-button" onClick={() => void refresh()}>Retry</button></section></main>;
  if (sessionLoading || !user) return <AdminSessionLoading />;
  if (forbidden) return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><button className="admin-primary-button" onClick={() => void signOut()}>Sign out</button></section></main>;

  const lastPage = Math.max(1, pagination?.totalPages ?? 1);
  const activityLabel = (activity: string) => activity === "CUSTOMER_SUSPEND" ? "Account suspended" : "Account reactivated";
  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="customers" />
    <div className="admin-main">
      <AdminHeader user={user} section="Customers" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((open) => !open)} />
      <main className="admin-content admin-customer-content bw-dash-view">
        <section className="admin-page-heading"><div><span className="admin-eyebrow">CUSTOMER OPERATIONS</span><h1>Customer management</h1><p>Review customer accounts, order history, and account status.</p></div><div className="admin-live-tag"><i /> Live database data</div></section>
        <section className="customer-summary-grid" aria-label="Customer account summary">
          {[
            { label: "Total customers", value: summary.total, filter: "" },
            { label: "Verified", value: summary.verified, filter: "verified" },
            { label: "Unverified", value: summary.unverified, filter: "unverified" },
            { label: "Active", value: summary.active, filter: "ACTIVE" },
            { label: "Suspended", value: summary.suspended, filter: "SUSPENDED" },
            { label: "Registered · 30 days", value: summary.recentlyRegistered, filter: "recent" }
          ].map((item) => <button className="customer-summary-card" key={item.label} onClick={() => {
            if (item.filter === "verified") setVerified("true");
            else if (item.filter === "unverified") setVerified("false");
            else if (item.filter === "ACTIVE" || item.filter === "SUSPENDED") setStatus(item.filter);
            else if (item.filter === "recent") {
              const date = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
              setFromDate(date);
            } else { setStatus(""); setVerified(""); setFromDate(""); }
            setPage(1);
          }}><span>{item.label}</span><strong>{item.value}</strong></button>)}
        </section>
        <section className="admin-customer-panel">
          <div className="customer-toolbar"><div><h2>Customer directory</h2><p>Search name, email, or phone. Results are paginated from the database.</p></div>
            <div className="customer-filters">
              <input type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search customers" aria-label="Search customers by name, email, or phone" />
              <select aria-label="Account status" value={status} onChange={(event) => { setStatus(event.target.value as CustomerAccountStatus | ""); setPage(1); }}><option value="">All account statuses</option><option value="PENDING">Pending</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option><option value="REJECTED">Rejected</option></select>
              <select aria-label="Email verification" value={verified} onChange={(event) => { setVerified(event.target.value as "" | "true" | "false"); setPage(1); }}><option value="">All verification states</option><option value="true">Verified</option><option value="false">Unverified</option></select>
              <label><span>From</span><input type="date" aria-label="Registration date from" value={fromDate} onChange={(event) => { setFromDate(event.target.value); setPage(1); }} /></label>
              <label><span>To</span><input type="date" aria-label="Registration date to" value={toDate} onChange={(event) => { setToDate(event.target.value); setPage(1); }} /></label>
              <select aria-label="Sort customers by" value={sortBy} onChange={(event) => { setSortBy(event.target.value as "createdAt" | "name" | "email"); setPage(1); }}><option value="createdAt">Registration date</option><option value="name">Name</option><option value="email">Email</option></select>
              <select aria-label="Sort direction" value={sortOrder} onChange={(event) => { setSortOrder(event.target.value as "asc" | "desc"); setPage(1); }}><option value="desc">Descending</option><option value="asc">Ascending</option></select>
            </div>
          </div>
          {notice && <div className="restaurant-success" role="status">{notice}<button onClick={() => setNotice("")}>×</button></div>}
          {error && <div className="admin-error" role="alert"><div><strong>Unable to load customers</strong><span>{error}</span></div><button onClick={() => void load()}>Try again</button></div>}
          <div className="customer-table-wrap"><table className="admin-customer-table"><thead><tr><th>Customer</th><th>Contact</th><th>Account</th><th>Registered</th><th>Orders / total value</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>
            {loading && <tr className="customer-loading-row"><td colSpan={6}><div className="customer-loading-skeleton" role="status" aria-label="Loading customers"><span /><span /><span /></div></td></tr>}
            {!loading && customers.map((customer) => <tr key={customer.id}>
              <td data-label="Customer"><strong>{customer.name}</strong><small>{customer.email}</small></td>
              <td data-label="Contact"><strong>{customer.phone || "No phone on file"}</strong></td>
              <td data-label="Account"><span className={`customer-badge ${customer.status.toLowerCase()}`}>{customer.status}</span><small>{customer.emailVerified ? "Email verified" : "Email unverified"}</small></td>
              <td data-label="Registered">{formatDate(customer.createdAt)}</td>
              <td data-label="Orders / value"><strong>{customer.orderCount} orders</strong><small>{formatMoney(customer.totalOrderValueCents)}</small></td>
              <td data-label="Actions"><button className="restaurant-action-secondary" onClick={() => void openDetails(customer)}>View details</button></td>
            </tr>)}
            {!loading && customers.length === 0 && <tr><td colSpan={6}><div className="customer-empty"><span>♙</span><strong>No customers found</strong><p>Try changing your search or filters. No sample customer records are shown.</p></div></td></tr>}
          </tbody></table></div>
          <div className="restaurant-pagination"><span>{pagination ? `${pagination.total} customer${pagination.total === 1 ? "" : "s"} · Page ${page} of ${lastPage}` : "Loading…"}</span><div><button disabled={!pagination?.hasPreviousPage || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</button><button disabled={!pagination?.hasNextPage || loading} onClick={() => setPage((value) => value + 1)}>Next</button></div></div>
        </section>
      </main>
    </div>
    {selectedRow && <div className="restaurant-modal-backdrop customer-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { setSelectedRow(null); setSelected(null); } }}>
      <section className="restaurant-modal customer-details-modal" role="dialog" aria-modal="true" aria-labelledby="customer-detail-title">
        <div className="restaurant-modal-header"><div><span className="admin-eyebrow">CUSTOMER PROFILE</span><h2 id="customer-detail-title">{selected?.customer.name ?? selectedRow.name}</h2></div><button aria-label="Close customer details" onClick={() => { setSelectedRow(null); setSelected(null); }}>×</button></div>
        {detailLoading ? <div className="restaurant-modal-loading"><span className="admin-loader" />Loading customer profile and order history…</div> : modalError && !selected ? <div className="customer-detail-error"><p>{modalError}</p><button className="restaurant-action-secondary" onClick={() => void openDetails(selectedRow)}>Retry</button></div> : selected && <>
          <div className="customer-details-body">
            <div className="customer-profile-status"><span className={`customer-badge ${selected.customer.status.toLowerCase()}`}>{selected.customer.status}</span><span>{selected.customer.emailVerified ? "Email verified" : "Email unverified"}</span><span>Registered {formatDate(selected.customer.createdAt)}</span></div>
            <div className="customer-profile-grid">
              <div><span>Email</span><strong>{selected.customer.email}</strong></div><div><span>Phone</span><strong>{selected.customer.phone || "Not provided"}</strong></div>
              <div><span>Order count</span><strong>{selected.orderSummary.orderCount}</strong></div><div><span>Total order value</span><strong>{formatMoney(selected.orderSummary.totalOrderValueCents)}</strong></div>
            </div>
            <h3 className="customer-section-title">Saved addresses</h3>
            {selected.addresses.length ? <div className="customer-address-list">{selected.addresses.map((address) => <article key={address.id}><div><strong>{address.customLabel || address.label}{address.isDefault ? " · Default" : ""}</strong><span>{address.recipientName}</span></div><p>{[address.streetAddress, address.building, address.apartment, address.area, address.city, address.postalCode, address.country].filter(Boolean).join(", ")}</p></article>)}</div> : <p className="customer-muted">No saved addresses.</p>}
            <h3 className="customer-section-title">Orders</h3>
            {ordersLoading && <p className="customer-muted">Loading orders…</p>}
            {!ordersLoading && orders.length > 0 && <div className="customer-orders-list">{orders.map((order) => <article key={order.id}>
              <div><strong>#{order.orderReference}</strong><span>{formatDate(order.createdAt)}</span></div>
              <div><span className="customer-badge neutral">{order.status}</span><small>{order.restaurantName} · {order.type}</small></div>
              <div><strong>{formatMoney(order.totalCents)}</strong><small>{order.paymentMethod} · {order.paymentStatus}{order.deliveryStatus ? ` · ${order.deliveryStatus}` : ""}</small></div>
            </article>)}</div>}
            {!ordersLoading && orders.length === 0 && <p className="customer-muted">No orders found.</p>}
            {ordersPagination && ordersPagination.totalPages > 1 && <div className="customer-orders-pagination"><span>Page {ordersPage} of {ordersPagination.totalPages}</span><button disabled={!ordersPagination.hasPreviousPage || ordersLoading} onClick={() => void changeOrdersPage(ordersPage - 1)}>Previous</button><button disabled={!ordersPagination.hasNextPage || ordersLoading} onClick={() => void changeOrdersPage(ordersPage + 1)}>Next</button></div>}
            <h3 className="customer-section-title">Recent account activity</h3>
            {selected.recentActivity.length ? <div className="customer-activity-list">{selected.recentActivity.map((item, index) => <article key={`${item.action}-${item.at}-${index}`}><strong>{activityLabel(item.action)}</strong><time>{new Date(item.at).toLocaleString()}</time>{item.reason && <p>{item.reason}</p>}</article>)}</div> : <p className="customer-muted">No administrative account activity recorded.</p>}
            {modalError && <p className="restaurant-inline-error" role="alert">{modalError}</p>}
            <div className="customer-status-actions">
              {selected.customer.status === "ACTIVE"
                ? <button className="restaurant-action-reject" onClick={() => { setAction("SUSPENDED"); setReason(""); setActionError(""); }}>Suspend customer</button>
                : selected.customer.status === "SUSPENDED" && <button className="restaurant-action-approve" onClick={() => { setAction("ACTIVE"); setReason(""); setActionError(""); }}>Reactivate customer</button>}
            </div>
          </div>
        </>}
      </section>
    </div>}
    {action && selected && <div className="restaurant-modal-backdrop customer-confirm-backdrop"><section className="restaurant-modal rider-action-modal" role="dialog" aria-modal="true" aria-labelledby="customer-action-title">
      <div className="restaurant-modal-header"><div><span className="admin-eyebrow">CONFIRMATION</span><h2 id="customer-action-title">{action === "SUSPENDED" ? "Suspend customer?" : "Reactivate customer?"}</h2></div><button aria-label="Close confirmation" onClick={() => setAction(null)}>×</button></div>
      <p className="restaurant-action-copy">{action === "SUSPENDED" ? `Suspend ${selected.customer.name}? Their current sessions will be revoked and they will be unable to sign in until reactivated.` : `Reactivate ${selected.customer.name}? They will be able to sign in again.`}</p>
      {action === "SUSPENDED" && <label className="restaurant-reason-field"><span>Suspension reason <b>Required</b></span><textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={4} minLength={5} maxLength={1000} /></label>}
      {actionError && <p className="restaurant-inline-error" role="alert">{actionError}</p>}
      <div className="restaurant-modal-actions"><button className="restaurant-action-secondary" onClick={() => setAction(null)}>Cancel</button><button className={action === "SUSPENDED" ? "restaurant-action-reject" : "restaurant-action-approve"} disabled={actionBusy || action === "SUSPENDED" && reason.trim().length < 5} onClick={() => void submitStatusChange()}>{actionBusy ? "Saving…" : "Confirm"}</button></div>
    </section></div>}
  </div>;
}
