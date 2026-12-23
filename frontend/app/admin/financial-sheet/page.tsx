"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { useAuth } from "@/components/auth/AuthProvider";
import { listAdminCashReturns, type AdminCashReturnRecord } from "@/services/adminCashReturnService";
import { listAdminPayments, type AdminPaymentRecord } from "@/services/adminPaymentService";
import { ApiError } from "@/services/apiClient";
import { logout } from "@/services/authService";
import { listAdminAllPayouts, type AdminUnifiedPayoutItem } from "@/services/payoutService";
import "./financial-sheet.css";

type SheetTab = "payments" | "payouts" | "cash";
type SheetRow = Record<string, string | number>;
type PageResult<T> = {
  items: T[];
  pagination: { hasNextPage: boolean };
};
type FinancialSheets = Record<SheetTab, SheetRow[]>;

const tabLabels: Record<SheetTab, string> = {
  payments: "Payments",
  payouts: "Rider & restaurant payouts",
  cash: "Rider cash returns"
};

const money = (cents: number | null | undefined) => ((cents ?? 0) / 100).toFixed(2);
const csvValue = (value: string | number) => {
  const text = String(value);
  const safeText = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
};

async function loadEveryPage<T>(
  getPage: (page: number) => Promise<PageResult<T>>
): Promise<T[]> {
  const records: T[] = [];
  let page = 1;
  while (true) {
    const result = await getPage(page);
    records.push(...result.items);
    if (!result.pagination.hasNextPage) return records;
    page += 1;
  }
}

function paymentRows(records: AdminPaymentRecord[]): SheetRow[] {
  return records.map((record) => ({
    "Order reference": record.orderReference,
    "Order ID": record.id,
    "Restaurant": record.restaurantName,
    "Restaurant ID": record.restaurantId,
    "Restaurant status": record.restaurantStatus,
    "Order status": record.orderStatus,
    "Payment method": record.paymentMethod,
    "Payment status": record.paymentStatus,
    "Collection status": record.collectionStatus,
    "Collection type": record.collectionType ?? "",
    "Cash return status": record.cashReturnStatus,
    "Subtotal (USD)": money(record.subtotal),
    "Delivery fee (USD)": money(record.deliveryFee),
    "Payable amount (USD)": money(record.payableAmount),
    "Collected amount (USD)": record.collectedAmount === null ? "" : money(record.collectedAmount),
    "Collected at": record.collectedAt ?? "",
    "Cash returned amount (USD)": record.cashReturnedAmount === null ? "" : money(record.cashReturnedAmount),
    "Cash returned at": record.cashReturnedAt ?? "",
    "Created at": record.createdAt
  }));
}

function payoutRows(records: AdminUnifiedPayoutItem[]): SheetRow[] {
  return records.map((record) => ({
    "Recipient type": record.recipientType,
    "Recipient": record.recipientName,
    "Recipient email": record.recipientEmail,
    "Recipient phone": record.recipientPhone ?? "",
    "Recipient ID": record.recipientId,
    "Recipient account status": record.recipientAccountStatus,
    "Recipient profile status": record.recipientProfileStatus,
    "Recipient availability": record.recipientAvailabilityStatus ?? "",
    "Payout ID": record.id,
    "Amount (USD)": money(record.amountCents),
    "Currency": record.currency,
    "Payout status": record.status,
    "Available balance (USD)": money(record.availableBalanceCents),
    "Transfer mode": record.transferMode,
    "Payout method": record.payoutMethod ?? "",
    "Account holder": record.payoutAccountSnapshot?.accountHolderName ?? "",
    "Bank / wallet": record.payoutAccountSnapshot?.bankName ?? "",
    "Masked account": record.payoutAccountSnapshot?.maskedAccountNumber ?? "",
    "Payout reference": record.payoutReference ?? "",
    "Note": record.note,
    "Review reason": record.reviewReason ?? "",
    "Failure reason": record.failureReason ?? "",
    "Requested at": record.requestedAt,
    "Approved at": record.approvedAt ?? "",
    "Processing at": record.processingAt ?? "",
    "Paid at": record.paidAt ?? "",
    "Reviewed at": record.reviewedAt ?? "",
    "Status history": JSON.stringify(record.history)
  }));
}

function cashRows(records: AdminCashReturnRecord[]): SheetRow[] {
  return records.map((record) => ({
    "Rider": record.riderName,
    "Rider email": record.riderEmail,
    "Rider phone": record.rider?.phone ?? "",
    "Rider ID": record.riderId,
    "Rider user ID": record.riderUserId,
    "Rider account status": record.rider?.accountStatus ?? "UNAVAILABLE",
    "Rider profile status": record.rider?.profileStatus ?? "UNAVAILABLE",
    "Rider availability": record.rider?.availabilityStatus ?? "UNAVAILABLE",
    "Cash return ID": record.id,
    "Amount (USD)": money(record.amount),
    "Currency": record.currency,
    "Return status": record.status,
    "Note": record.note,
    "Order references": record.allocations.map((allocation) => allocation.orderReference).join(", "),
    "Allocations": JSON.stringify(record.allocations),
    "Submitted at": record.submittedAt,
    "Confirmed at": record.confirmedAt ?? "",
    "Confirmed by": record.confirmedBy ?? "",
    "Rejected at": record.rejectedAt ?? "",
    "Rejected by": record.rejectedBy ?? "",
    "Rejection reason": record.rejectionReason ?? "",
    "Status history": JSON.stringify(record.history)
  }));
}

function downloadCsv(name: string, rows: SheetRow[]) {
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  const contents = [columns.map(csvValue).join(","), ...rows.map((row) => columns.map((column) => csvValue(row[column] ?? "")).join(","))].join("\r\n");
  const blob = new Blob(["\uFEFF", contents], { type: "text/csv;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `biteway-${name}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

export default function AdminFinancialSheetPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [sheets, setSheets] = useState<FinancialSheets | null>(null);
  const [activeTab, setActiveTab] = useState<SheetTab>("payments");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") return;

    const controller = new AbortController();
    setLoading(true);
    setError("");

    const getAllPayments = loadEveryPage(async (page) => {
      const result = await listAdminPayments({ page, limit: 100 }, controller.signal);
      return { items: result.payments, pagination: result.pagination };
    });
    const getAllPayouts = loadEveryPage(async (page) => {
      const result = await listAdminAllPayouts({ status: "ALL", page, limit: 100 }, controller.signal);
      return { items: result.requests, pagination: result.pagination };
    });
    const getAllCashReturns = loadEveryPage(async (page) => {
      const result = await listAdminCashReturns({ page, limit: 100 }, controller.signal);
      return { items: result.returns, pagination: result.pagination };
    });

    Promise.all([getAllPayments, getAllPayouts, getAllCashReturns]).then(([payments, payouts, cashReturns]) => {
      if (!controller.signal.aborted) {
        setSheets({
          payments: paymentRows(payments),
          payouts: payoutRows(payouts),
          cash: cashRows(cashReturns)
        });
      }
    }).catch((requestError: unknown) => {
      if (controller.signal.aborted) return;
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else {
        setError(requestError instanceof Error ? requestError.message : "Unable to load financial records.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });

    return () => controller.abort();
  }, [clearUser, router, sessionLoading, user]);

  const rows = useMemo(() => sheets?.[activeTab] ?? [], [activeTab, sheets]);

  if (sessionLoading || !user) return <AdminSessionLoading description="Checking administrator access…" />;
  if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") {
    return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><p>Financial records are restricted to authorized administrators.</p><Link className="admin-primary-button" href="/">Return to BiteWay</Link></section></main>;
  }

  async function signOut() {
    setLoggingOut(true);
    try {
      await logout();
      clearUser();
      router.replace("/login");
    } finally {
      setLoggingOut(false);
    }
  }

  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];

  return (
    <div className="admin-shell">
      <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="payments" />
      <div className="admin-main">
        <AdminHeader user={user} menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((open) => !open)} />
        <main className="admin-content bw-dash-view">
          <section className="admin-page-heading">
            <div>
              <span className="admin-eyebrow">FINANCIAL REPORTING</span>
              <h1>Financial sheet</h1>
              <p>Review all payment, payout, and rider cash-return records. Account numbers are masked.</p>
            </div>
            <div className="bw-row-gap-md">
              <button type="button" className="admin-primary-button" disabled={loading || rows.length === 0} onClick={() => downloadCsv(activeTab, rows)}>
                Download {activeTab === "cash" ? "Rider Cash" : tabLabels[activeTab]} CSV
              </button>
              <div className="admin-live-tag"><i /> {loading ? "Loading all records" : "All records loaded"}</div>
            </div>
          </section>

          <section className="bw-kpi-grid" aria-label="Financial ledger record counts">
            <article className="bw-kpi-card"><span>Order Payments</span><strong>{sheets ? sheets.payments.length : "—"}</strong><small>Complete ledger rows</small></article>
            <article className="bw-kpi-card"><span>Payout Records</span><strong>{sheets ? sheets.payouts.length : "—"}</strong><small>Restaurant &amp; rider payouts</small></article>
            <article className="bw-kpi-card"><span>Cash Return Rows</span><strong>{sheets ? sheets.cash.length : "—"}</strong><small>COD remittances</small></article>
          </section>

          {error && <div className="admin-error" role="alert"><div><strong>Financial sheet unavailable</strong><span>{error}</span></div></div>}

          <section className="financial-sheet-panel">
            <div className="financial-sheet-tabs" role="tablist" aria-label="Financial record categories">
              {(Object.keys(tabLabels) as SheetTab[]).map((tab) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab}
                  className={activeTab === tab ? "active" : ""}
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                >
                  {tabLabels[tab]} <span>{sheets?.[tab].length ?? "—"}</span>
                </button>
              ))}
            </div>
            {loading ? <p className="financial-sheet-message" role="status">Loading financial records…</p>
              : error ? <p className="financial-sheet-message">Retry by refreshing this page.</p>
                : rows.length === 0 ? <p className="financial-sheet-message">No records found for this category.</p>
                  : <div className="financial-sheet-table-wrap">
                    <table className="financial-sheet-table">
                      <thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
                      <tbody>
                        {rows.map((row, index) => (
                          <tr key={`${activeTab}-${index}`}>
                            {columns.map((column) => <td key={column} title={String(row[column])}>{row[column]}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>}
            <p className="financial-sheet-footnote">The download is an Excel-compatible CSV. Sensitive payout account numbers are never included; only masked account values are shown.</p>
          </section>
        </main>
      </div>
    </div>
  );
}
