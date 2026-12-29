"use client";

import { useCallback, useEffect, useState } from "react";
import { createClientUuid } from "@/utils/uuid";
import { downloadOwnerFinancialCsv, getAdminRestaurantSalesSummary, getRestaurantPayoutData, getRestaurantSalesSummary, submitRestaurantPayoutRequest } from "@/services/restaurantOwnerService";
import type { RestaurantPayoutData, RestaurantSalesSummary } from "@/services/restaurantOwnerService";
import { NOTIFICATION_RECEIVED_EVENT } from "@/services/notificationService";
import type { AppNotification } from "@/services/notificationService";
import { PayoutMethodsPanel } from "@/components/payouts/PayoutMethodsPanel";
import type { PayoutAccountRecord } from "@/services/payoutService";

const CATEGORY_COLOR_COUNT = 6;

function categoryColorClass(index: number) {
  return `owner-category-color-${index % CATEGORY_COLOR_COUNT}`;
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function dayLabel(date: string) {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

function orderDate(date: string) {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? "Date unavailable" : parsed.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function pointsFor(series: RestaurantSalesSummary["series"], value: "orderSalesCents" | "codCollectedCents") {
  const width = 720;
  const height = 220;
  const horizontalPadding = 24;
  const verticalPadding = 20;
  const maximum = Math.max(1, ...series.map((entry) => Math.max(entry.orderSalesCents, entry.codCollectedCents)));
  return series.map((entry, index) => {
    const x = series.length < 2
      ? width / 2
      : horizontalPadding + (index * (width - horizontalPadding * 2)) / (series.length - 1);
    const y = height - verticalPadding - (entry[value] / maximum) * (height - verticalPadding * 2);
    return `${x},${y}`;
  }).join(" ");
}

export function RestaurantAnalytics({ adminRestaurantId, section = "earnings" }: { adminRestaurantId?: string; section?: "overview" | "earnings" }) {
  const [days, setDays] = useState<7 | 30>(30);
  const [summary, setSummary] = useState<RestaurantSalesSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [payoutData, setPayoutData] = useState<RestaurantPayoutData | null>(null);
  const [payoutPage, setPayoutPage] = useState(1);
  const [payoutAmount, setPayoutAmount] = useState("");
  const [payoutNote, setPayoutNote] = useState("");
  const [payoutBusy, setPayoutBusy] = useState(false);
  const [payoutError, setPayoutError] = useState("");
  const [payoutNotice, setPayoutNotice] = useState("");
  const [payoutAccounts, setPayoutAccounts] = useState<PayoutAccountRecord[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");

  const handleAccountsChange = useCallback((list: PayoutAccountRecord[]) => {
    setPayoutAccounts(list);
    setSelectedAccountId((current) => {
      if (list.length === 0) return "";
      if (current && list.some((a) => a.id === current)) return current;
      return (list.find((a) => a.isDefault) ?? list[0]).id;
    });
  }, []);

  useEffect(() => {
    if (adminRestaurantId) {
      setPayoutData(null);
      return;
    }
    const controller = new AbortController();
    setPayoutError("");
    getRestaurantPayoutData(controller.signal, { page: payoutPage, limit: 10 }).then(setPayoutData).catch((requestError) => {
      if (!controller.signal.aborted) setPayoutError(requestError instanceof Error ? requestError.message : "Unable to load payout data.");
    });
    return () => controller.abort();
  }, [adminRestaurantId, payoutPage, refreshKey]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    (adminRestaurantId
      ? getAdminRestaurantSalesSummary(adminRestaurantId, days, controller.signal)
      : getRestaurantSalesSummary(days, controller.signal))
      .then((result) => {
        if (!controller.signal.aborted) setSummary(result);
      })
      .catch((requestError) => {
        if (!controller.signal.aborted && !(requestError instanceof Error && requestError.name === "AbortError")) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load sales data.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [adminRestaurantId, days, refreshKey]);

  useEffect(() => {
    const refreshOnNewOrder = (event: Event) => {
      const notification = (event as CustomEvent<AppNotification>).detail;
      if (notification?.type === "ORDER_PLACED") setRefreshKey((current) => current + 1);
    };
    window.addEventListener(NOTIFICATION_RECEIVED_EVENT, refreshOnNewOrder);
    return () => window.removeEventListener(NOTIFICATION_RECEIVED_EVENT, refreshOnNewOrder);
  }, []);

  const unavailable = loading || Boolean(error);
  const categoryTotal = summary?.salesByCategory.reduce((sum, item) => sum + item.orderValueCents, 0) ?? 0;
  let categoryOffset = 0;
  const categorySlices = summary?.salesByCategory.map((category, index) => {
    const share = categoryTotal ? (category.orderValueCents / categoryTotal) * 100 : 0;
    const slice = { category, index, share, offset: categoryOffset };
    categoryOffset += share;
    return slice;
  }) ?? [];
  const averageOrderCents = summary?.totals.orderCount
    ? Math.round(summary.totals.orderSalesCents / summary.totals.orderCount)
    : 0;

  async function submitPayout() {
    if (adminRestaurantId) return;
    const cents = Math.round(Number(payoutAmount) * 100);
    if (!Number.isSafeInteger(cents) || cents < 1) {
      setPayoutError("Enter a valid payout amount.");
      return;
    }
    setPayoutBusy(true);
    setPayoutError("");
    setPayoutNotice("");
    try {
      await submitRestaurantPayoutRequest({
        amountCents: cents,
        ...(selectedAccountId ? { payoutAccountId: selectedAccountId } : {}),
        note: payoutNote,
        requestId: createClientUuid()
      });
      setPayoutAmount("");
      setPayoutNote("");
      setPayoutPage(1);
      setPayoutNotice("Payout request submitted. It is pending Super Admin approval.");
      setPayoutData(await getRestaurantPayoutData(undefined, { page: 1, limit: 10 }));
    } catch (requestError) {
      setPayoutError(requestError instanceof Error ? requestError.message : "Unable to submit the payout request.");
    } finally {
      setPayoutBusy(false);
    }
  }

  return <section id="restaurant-sales" className="owner-analytics" data-restaurant-analytics-view={section}>
    <div className="owner-analytics-heading">
      <div><span>{section === "overview" ? "BUSINESS OVERVIEW" : "EARNINGS & PAYOUTS"}</span><h2>{section === "overview" ? "Today's overview" : "Sales and payments"}</h2><p>{section === "overview" ? "Today's orders and kitchen activity at a glance." : `Last ${days} days · Cancelled orders are excluded from sales.`}</p></div>
      <div className="owner-range-switch" role="group" aria-label="Sales chart range">
        <button type="button" className={days === 7 ? "selected" : ""} aria-pressed={days === 7} onClick={() => setDays(7)}>7 days</button>
        <button type="button" className={days === 30 ? "selected" : ""} aria-pressed={days === 30} onClick={() => setDays(30)}>30 days</button>
        {!adminRestaurantId && (
          <button
            type="button"
            onClick={() => {
              void downloadOwnerFinancialCsv().catch((e) => setPayoutError(e instanceof Error ? e.message : "Unable to export CSV."));
            }}
          >
            Export CSV
          </button>
        )}
      </div>
    </div>
    {summary && !loading && <section className="restaurant-today-overview" aria-label="Today's restaurant overview">
      <article><span>ORDERS TODAY</span><strong>{summary.today.orderCount}</strong><small>All orders received today</small></article>
      <article><span>PENDING</span><strong>{summary.today.pendingCount}</strong><small>Waiting for your response</small></article>
      <article><span>PREPARING</span><strong>{summary.today.preparingCount}</strong><small>Accepted and in preparation</small></article>
      <article><span>READY</span><strong>{summary.today.readyCount}</strong><small>Ready for pickup or dispatch</small></article>
      <article><span>COMPLETED</span><strong>{summary.today.completedCount}</strong><small>Finished today</small></article>
      <article className="sales"><span>SALES TODAY</span><strong>{formatCurrency(summary.today.salesCents)}</strong><small>Cancelled orders excluded</small></article>
    </section>}
    {!adminRestaurantId && <div className="restaurant-payout-controls csp-inline-0f37a9941682" >
      <PayoutMethodsPanel scope="restaurant" onAccountsChange={handleAccountsChange} />
      {!payoutData && payoutError && (
        <div className="owner-operations-error" role="alert">
          <span>{payoutError}</span>{" "}
          <button type="button" className="owner-action-pill" onClick={() => setRefreshKey((current) => current + 1)}>Try again</button>
        </div>
      )}
      {payoutData && <section className="owner-breakdown-panel" aria-label="Restaurant payout balance">
        <div className="owner-breakdown-heading"><h3>Earnings Wallet &amp; Cashout</h3><span>Platform commission applied · Manual transfer mode</span></div>
        <div className="owner-metric-grid csp-inline-817d83be36a3" >
          <article><span>TOTAL EARNINGS</span><strong>{formatCurrency(payoutData.balance.grossPayableCents)}</strong><small>Online + reconciled COD</small></article>
          <article><span>AVAILABLE</span><strong>{formatCurrency(payoutData.balance.availableCents)}</strong><small>Withdrawable now</small></article>
          <article><span>PENDING</span><strong>{formatCurrency(payoutData.balance.pendingCents)}</strong><small>Pending / approved</small></article>
          <article><span>PROCESSING</span><strong>{formatCurrency(payoutData.balance.processingCents ?? 0)}</strong><small>Transfer in progress</small></article>
          <article><span>TOTAL PAID</span><strong>{formatCurrency(payoutData.balance.settledCents)}</strong><small>Confirmed payouts</small></article>
        </div>
        <div className="owner-payout-form csp-inline-7bc4dbd8a1d5" >
          <label>Payment method
            <select value={selectedAccountId} onChange={(e) => setSelectedAccountId(e.target.value)} disabled={payoutAccounts.length === 0}>
              {payoutAccounts.length === 0
                ? <option value="">No saved method (optional)</option>
                : payoutAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.methodType} {acc.bankName ? `(${acc.bankName})` : ""} · {acc.maskedAccountNumber}
                  </option>
                ))}
            </select>
          </label>
          <label>Amount (USD)<input type="number" min="0.01" step="0.01" max={(payoutData.balance.availableCents / 100).toFixed(2)} value={payoutAmount} onChange={(event) => setPayoutAmount(event.target.value)} /></label>
          <label>Note<input type="text" maxLength={500} value={payoutNote} onChange={(event) => setPayoutNote(event.target.value)} /></label>
          <button type="button" className="owner-primary" disabled={payoutBusy || payoutData.balance.availableCents < 1} onClick={() => void submitPayout()}>{payoutBusy ? "Submitting…" : "Withdraw / Cashout"}</button>
        </div>
        {payoutNotice && <p className="owner-operations-success" role="status">{payoutNotice}</p>}
        {payoutError && <p className="owner-operations-error" role="alert">{payoutError}</p>}
        {payoutData.requests.length > 0 && <div className="owner-breakdown-grid csp-inline-6b594fb0cf7f" ><section className="owner-breakdown-panel"><h3>Payout history</h3>{payoutData.requests.map((request) => <article className="owner-breakdown-row" key={request.id}><div><strong>{formatCurrency(request.amountCents)}</strong>{request.payoutAccountSnapshot && <small> → {request.payoutAccountSnapshot.methodType} ({request.payoutAccountSnapshot.maskedAccountNumber})</small>}<small>{new Date(request.requestedAt).toLocaleString()}</small>{request.payoutReference && <small>Ref: {request.payoutReference}</small>}{request.reviewReason && <small> · {request.reviewReason}</small>}</div><span className={`payout-status-badge ${request.status.toLowerCase()}`}>{request.status}</span></article>)}{payoutData.pagination.totalPages > 1 && <nav className="owner-payout-pagination" aria-label="Payout history pages"><button type="button" className="owner-action-pill" disabled={!payoutData.pagination.hasPreviousPage} onClick={() => setPayoutPage((current) => current - 1)}>Previous</button><span>Page {payoutData.pagination.page} of {payoutData.pagination.totalPages}</span><button type="button" className="owner-action-pill" disabled={!payoutData.pagination.hasNextPage} onClick={() => setPayoutPage((current) => current + 1)}>Next</button></nav>}</section></div>}
      </section>}
    </div>}
    {error && <p className="owner-operations-error" role="alert">{error}</p>}
    <div className="owner-metric-grid restaurant-metric-grid" aria-live="polite">
      <article><span>ORDER SUBTOTAL</span><strong>{unavailable ? "—" : formatCurrency(summary?.totals.orderSalesCents ?? 0)}</strong><small>Before delivery fees; not profit</small></article>
      <article><span>ORDERS</span><strong>{unavailable ? "—" : summary?.totals.orderCount ?? 0}</strong><small>Non-cancelled orders</small></article>
      <article><span>AVERAGE ORDER</span><strong>{unavailable ? "—" : formatCurrency(averageOrderCents)}</strong><small>Average item subtotal</small></article>
      <article><span>COD COLLECTED</span><strong>{unavailable ? "—" : formatCurrency(summary?.totals.codCollectedCents ?? 0)}</strong><small>Confirmed cash collection records</small></article>
      <article><span>COD OUTSTANDING</span><strong>{unavailable ? "—" : formatCurrency(summary?.totals.codOutstandingCents ?? 0)}</strong><small>Orders marked unpaid or pending</small></article>
      <article><span>CASH RETURNED</span><strong>{unavailable ? "—" : formatCurrency(summary?.totals.cashReturnedCents ?? 0)}</strong><small>Confirmed cash returns in period</small></article>
      <article><span>PLATFORM COMMISSION</span><strong>{unavailable ? "—" : formatCurrency(summary?.totals.commission.earnedCommissionCents ?? 0)}</strong><small>Configured platform commission on eligible food subtotal</small></article>
      <article><span>COMMISSION ADJUSTMENTS</span><strong>{unavailable ? "—" : formatCurrency(summary?.totals.commission.reversedCommissionCents ?? 0)}</strong><small>Refund reversals in period</small></article>
      <article><span>NET COMMISSION</span><strong>{unavailable ? "—" : formatCurrency(summary?.totals.commission.payableCommissionCents ?? 0)}</strong><small>Earned minus reversed, excluding delivery fees</small></article>
    </div>
    <div className="owner-charts-grid">
      <section className="owner-chart-panel" aria-label={`Sales chart for the last ${days} days`}>
        <div className="owner-breakdown-heading"><h3>Sales over time</h3><span>Last {days} days</span></div>
        {loading ? <p role="status">Loading sales data…</p> : summary ? <>
          <div className="owner-chart-legend"><span><i className="order-sales-line" />Order subtotal</span><span><i className="cod-sales-line" />COD collected</span></div>
          <svg className="owner-sales-chart" viewBox="0 0 720 220" role="img" aria-label={`Daily order subtotal and COD collected for the last ${days} days in US dollars`}>
            {[0, 1, 2, 3].map((line) => <line key={line} x1="24" x2="696" y1={20 + line * 60} y2={20 + line * 60} className="owner-chart-gridline" />)}
            <polyline points={pointsFor(summary.series, "orderSalesCents")} className="owner-chart-order-sales" />
            <polyline points={pointsFor(summary.series, "codCollectedCents")} className="owner-chart-cod-sales" />
            {summary.series.map((entry, index) => {
              const point = (value: number) => {
                const max = Math.max(1, ...summary.series.map((row) => Math.max(row.orderSalesCents, row.codCollectedCents)));
                const x = summary.series.length < 2 ? 360 : 24 + index * (672 / (summary.series.length - 1));
                const y = 200 - (value / max) * 180;
                return { x, y };
              };
              const salesPoint = point(entry.orderSalesCents);
              const codPoint = point(entry.codCollectedCents);
              return <g key={entry.date}>
                <circle cx={salesPoint.x} cy={salesPoint.y} r="3" className="owner-chart-order-dot"><title>{dayLabel(entry.date)}: {formatCurrency(entry.orderSalesCents)} order subtotal</title></circle>
                <circle cx={codPoint.x} cy={codPoint.y} r="3" className="owner-chart-cod-dot"><title>{dayLabel(entry.date)}: {formatCurrency(entry.codCollectedCents)} COD collected</title></circle>
              </g>;
            })}
          </svg>
          <div className="owner-chart-labels"><span>{dayLabel(summary.series[0]?.date ?? "")}</span><span>{dayLabel(summary.series[Math.floor(summary.series.length / 2)]?.date ?? "")}</span><span>{dayLabel(summary.series[summary.series.length - 1]?.date ?? "")}</span></div>
        </> : <p>{error ? "Sales data could not be loaded." : "No sales data is available yet."}</p>}
      </section>
      <section className="owner-chart-panel owner-category-panel" aria-label="Sales by category">
        <div className="owner-breakdown-heading"><h3>Sales by category</h3><span>Item subtotal</span></div>
        {loading ? <p role="status">Loading category sales…</p> : summary ? <>
          <div className="owner-category-chart">
            <div className="owner-category-donut">
              <svg className="owner-category-donut-chart" viewBox="0 0 42 42" aria-hidden="true">
                <circle className="owner-category-donut-background" cx="21" cy="21" r="15.9" />
                {categorySlices.map((slice) => <circle
                  className={`owner-category-segment ${categoryColorClass(slice.index)}`}
                  key={slice.category.category}
                  cx="21"
                  cy="21"
                  r="15.9"
                  strokeDasharray={`${slice.share} ${100 - slice.share}`}
                  strokeDashoffset={-slice.offset}
                  transform="rotate(-90 21 21)"
                />)}
              </svg>
              <div><strong>{formatCurrency(categoryTotal)}</strong><span>sales</span></div>
            </div>
            <div className="owner-category-legend">
              {summary.salesByCategory.length ? categorySlices.map(({ category, index, share }) => {
                return <div key={category.category}>
                  <i className={categoryColorClass(index)} />
                  <span>{category.category} · {Math.round(share)}%</span><strong>{formatCurrency(category.orderValueCents)}</strong>
                </div>;
              }) : <p>No category sales yet.</p>}
            </div>
          </div>
        </> : <p>{error ? "Category sales could not be loaded." : "No category sales yet."}</p>}
      </section>
    </div>
    <div className="owner-breakdown-grid">
      <section className="owner-breakdown-panel" aria-labelledby="owner-payment-breakdown-heading">
        <div className="owner-breakdown-heading"><h3 id="owner-payment-breakdown-heading">Payment methods</h3><span>Order value by method</span></div>
        {loading ? <p role="status">Loading payment breakdown…</p> : summary ? <>
          {summary.paymentBreakdown.map((payment) => <article className="owner-breakdown-row" key={payment.method}>
            <div><strong>{payment.method === "COD" ? "Cash on delivery" : "Online (Stripe)"}</strong><small>{payment.orderCount} {payment.orderCount === 1 ? "order" : "orders"}</small></div>
            <strong>{formatCurrency(payment.orderValueCents)}</strong>
            {payment.method === "COD" && <small className="owner-breakdown-detail">Confirmed collected: {formatCurrency(summary.totals.codCollectedCents)} · Outstanding: {formatCurrency(payment.outstandingCents)}</small>}
            {payment.method === "STRIPE" && <small className="owner-breakdown-detail">Card payments processed via Stripe Checkout.</small>}
          </article>)}
          <p className="owner-breakdown-note">COD collected reflects confirmed cash records; unverified payment statuses are not counted as received.</p>
        </> : <p>{error ? "Payment breakdown could not be loaded." : "No payment data is available yet."}</p>}
      </section>
      <section className="owner-breakdown-panel" aria-labelledby="owner-order-source-heading">
        <div className="owner-breakdown-heading"><h3 id="owner-order-source-heading">Order type</h3><span>Delivery vs pickup</span></div>
        {loading ? <p role="status">Loading order types…</p> : summary ? summary.orderTypeBreakdown.map((orderType) => {
          const share = summary.totals.orderCount
            ? Math.round((orderType.orderCount / summary.totals.orderCount) * 100)
            : 0;
          return <article className="owner-breakdown-row" key={orderType.orderType}>
            <div><strong>{orderType.orderType === "DELIVERY" ? "Delivery" : "Pickup"}</strong><small>{orderType.orderCount} {orderType.orderCount === 1 ? "order" : "orders"} · {share}%</small></div>
            <strong>{formatCurrency(orderType.orderValueCents)}</strong>
          </article>;
        }) : <p>{error ? "Order type breakdown could not be loaded." : "No order data is available yet."}</p>}
        <p className="owner-breakdown-note">The system records delivery and pickup types; it does not track advertising or referral sources.</p>
      </section>
    </div>
    <div className="owner-breakdown-grid">
      <section className="owner-breakdown-panel" aria-labelledby="owner-top-products-heading">
        <div className="owner-breakdown-heading"><h3 id="owner-top-products-heading">Top products</h3><span>By item sales</span></div>
        {loading ? <p role="status">Loading best sellers…</p> : summary?.topProducts.length ? summary.topProducts.map((product, index) => <article className="owner-breakdown-row owner-product-row" key={product.name}>
          <div><strong><span className="owner-product-rank">{index + 1}</span>{product.name}</strong><small>{product.unitsSold} sold</small></div>
          <strong>{formatCurrency(product.orderValueCents)}</strong>
        </article>) : <p>{error ? "Top products could not be loaded." : "No products sold in this period."}</p>}
      </section>
      <section className="owner-breakdown-panel" aria-labelledby="owner-recent-orders-heading">
        <div className="owner-breakdown-heading"><h3 id="owner-recent-orders-heading">Recent orders</h3><span>Latest in this period</span></div>
        {loading ? <p role="status">Loading recent orders…</p> : summary?.recentOrders.length ? <div className="owner-recent-orders">
          {summary.recentOrders.map((order) => <article key={order.id}>
            <div><strong>#{order.id.slice(-8).toUpperCase()}</strong><small>{orderDate(order.createdAt)} · {order.type === "DELIVERY" ? "Delivery" : "Pickup"} · {order.paymentMethod === "COD" ? "COD" : "Online"}</small></div>
            <div><strong>{formatCurrency(order.totalCents)}</strong><span className={`owner-order-status ${order.status.toLowerCase()}`}>{order.status}</span></div>
          </article>)}
        </div> : <p>{error ? "Recent orders could not be loaded." : "No orders in this period."}</p>}
      </section>
    </div>
    {!adminRestaurantId && summary?.refunds && (
      <section className="owner-breakdown-panel csp-inline-6b594fb0cf7f"  aria-label="Refund history">
        <div className="owner-breakdown-heading">
          <h3>Refund history</h3>
          <span>{summary.refunds.length} requests</span>
        </div>
        {summary.refunds.length === 0 ? (
          <p>No refund requests recorded for your restaurant orders.</p>
        ) : (
          summary.refunds.map((ref) => (
            <article className="owner-breakdown-row" key={ref.id}>
              <div>
                <strong>Order #{ref.orderReference} · {formatCurrency(ref.amountCents)}</strong>
                <small>{ref.reason} · {new Date(ref.createdAt).toLocaleString()}</small>
              </div>
              <span>{ref.status}</span>
            </article>
          ))
        )}
      </section>
    )}
  </section>;
}
