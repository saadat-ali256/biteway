"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Download, ShoppingBag, Store, Truck, TrendingUp } from "lucide-react";
import {
  downloadOwnerFinancialCsv,
  getAdminRestaurantSalesSummary,
  getRestaurantPayoutData,
  getRestaurantSalesSummary,
  type RestaurantPayoutData,
  type RestaurantSalesSummary
} from "@/services/restaurantOwnerService";
import {
  getAdminRestaurantOrders,
  getOwnedOrders,
  type OwnerOrder
} from "@/services/restaurantOperationsService";
import { NOTIFICATION_RECEIVED_EVENT } from "@/services/notificationService";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";
import { AnimatedCounter } from "@/components/ui/AnimatedCounter";
import "./restaurant-overview.css";

interface RestaurantOverviewPanelProps {
  restaurantName: string;
  adminRestaurantId?: string;
  onNavigateSection: (section: "orders" | "menu" | "earnings" | "inventory") => void;
}

function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);
}

function formatCompactMoney(cents: number): string {
  const dollars = cents / 100;
  if (dollars >= 1000) return `$${(dollars / 1000).toFixed(1)}k`;
  return `$${Math.round(dollars)}`;
}

function shortDayLabel(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  return Number.isNaN(parsed.getTime())
    ? isoDate
    : parsed.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
}

function formatTime(iso: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime())
    ? "--"
    : parsed.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function statusPillTone(status: string): string {
  const key = status.toUpperCase();
  if (key === "READY" || key === "DELIVERED" || key === "COMPLETED") return "ready";
  if (key === "PREPARING" || key === "ACCEPTED") return "preparing";
  if (key === "CANCELLED") return "cancelled";
  return "pending";
}

export function RestaurantOverviewPanel({
  restaurantName,
  adminRestaurantId,
  onNavigateSection
}: RestaurantOverviewPanelProps) {
  const [days, setDays] = useState<7 | 30>(7);
  const [summary, setSummary] = useState<RestaurantSalesSummary | null>(null);
  const [orders, setOrders] = useState<OwnerOrder[]>([]);
  const [payoutData, setPayoutData] = useState<RestaurantPayoutData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exportError, setExportError] = useState("");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const loadData = useCallback(async (signal?: AbortSignal) => {
    try {
      const [salesRes, ordersRes, payoutRes] = await Promise.all([
        adminRestaurantId
          ? getAdminRestaurantSalesSummary(adminRestaurantId, days, signal)
          : getRestaurantSalesSummary(days, signal),
        adminRestaurantId
          ? getAdminRestaurantOrders(adminRestaurantId, signal).catch(() => [])
          : getOwnedOrders(signal).catch(() => []),
        !adminRestaurantId
          ? getRestaurantPayoutData(signal, { page: 1, limit: 5 }).catch(() => null)
          : Promise.resolve(null)
      ]);
      if (signal?.aborted) return;
      setSummary(salesRes);
      setOrders(ordersRes);
      setPayoutData(payoutRes);
      setError("");
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Unable to load restaurant overview.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [adminRestaurantId, days]);

  useEffect(() => {
    setLoading(true);
    const controller = new AbortController();
    void loadData(controller.signal);

    const onRefresh = () => void loadData();
    window.addEventListener(NOTIFICATION_RECEIVED_EVENT, onRefresh);
    const socket = acquireSharedSocket();
    socket.on("restaurant:order-updated", onRefresh);

    return () => {
      controller.abort();
      window.removeEventListener(NOTIFICATION_RECEIVED_EVENT, onRefresh);
      socket.off("restaurant:order-updated", onRefresh);
      releaseSharedSocket();
    };
  }, [loadData]);

  const series = useMemo(() => summary?.series ?? [], [summary]);
  const chartW = 540;
  const chartH = 190;
  const padL = 42;
  const padR = 16;
  const padT = 18;
  const padB = 24;

  const maxSales = useMemo(
    () => Math.max(100, ...series.map((s) => Math.max(s.orderSalesCents, s.codCollectedCents))),
    [series]
  );

  const chartPoints = useMemo(() => {
    if (!series.length) return [];
    const spanX = chartW - padL - padR;
    const spanY = chartH - padT - padB;
    return series.map((entry, idx) => {
      const x = series.length < 2 ? padL + spanX / 2 : padL + (idx / (series.length - 1)) * spanX;
      const ySales = chartH - padB - (entry.orderSalesCents / maxSales) * spanY;
      const yCod = chartH - padB - (entry.codCollectedCents / maxSales) * spanY;
      return { x, ySales, yCod, entry };
    });
  }, [series, maxSales]);

  const salesPath = chartPoints
    .map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.ySales.toFixed(1)}`)
    .join(" ");
  const codPath = chartPoints
    .map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.yCod.toFixed(1)}`)
    .join(" ");
  const salesAreaPath =
    chartPoints.length > 0
      ? `${salesPath} L ${chartPoints[chartPoints.length - 1].x.toFixed(1)} ${(chartH - padB).toFixed(1)} L ${chartPoints[0].x.toFixed(1)} ${(chartH - padB).toFixed(1)} Z`
      : "";

  const activePoint =
    chartPoints[hoveredIdx ?? Math.max(0, chartPoints.length - 1)] ?? null;

  const activeKitchenCount = useMemo(() => {
    if (orders.length > 0) {
      return orders.filter((o) => ["PLACED", "ACCEPTED", "PREPARING", "READY"].includes(o.status)).length;
    }
    return (
      (summary?.today.pendingCount ?? 0) +
      (summary?.today.preparingCount ?? 0) +
      (summary?.today.readyCount ?? 0)
    );
  }, [orders, summary]);

  const totalOrdersCount = summary?.totals.orderCount ?? 0;
  const deliveryRow = summary?.orderTypeBreakdown.find((o) => o.orderType === "DELIVERY");
  const pickupRow = summary?.orderTypeBreakdown.find((o) => o.orderType === "PICKUP");
  const stripeRow = summary?.paymentBreakdown.find((p) => p.method === "STRIPE");

  const deliveryPct = totalOrdersCount ? Math.round(((deliveryRow?.orderCount ?? 0) / totalOrdersCount) * 100) : 0;
  const pickupPct = totalOrdersCount ? Math.round(((pickupRow?.orderCount ?? 0) / totalOrdersCount) * 100) : 0;
  const stripePct = totalOrdersCount ? Math.round(((stripeRow?.orderCount ?? 0) / totalOrdersCount) * 100) : 0;

  const averageOrderCents = summary?.totals.orderCount
    ? Math.round(summary.totals.orderSalesCents / summary.totals.orderCount)
    : 0;

  const recentRows = useMemo(() => {
    if (orders.length > 0) {
      return orders.slice(0, 4).map((o) => ({
        id: o.id,
        ref: o.orderReference,
        itemsCount: o.items.reduce((sum, item) => sum + item.quantity, 0),
        type: o.type,
        totalCents: o.total,
        status: o.status,
        createdAt: o.createdAt,
        paymentMethod: o.paymentMethod,
        hasAssignedRider: Boolean(o.hasAssignedRider),
        deliveryStatus: o.deliveryStatus ?? null
      }));
    }
    return (summary?.recentOrders ?? []).slice(0, 4).map((o) => ({
      id: o.id,
      ref: o.id.slice(-8).toUpperCase(),
      itemsCount: null as number | null,
      type: o.type,
      totalCents: o.totalCents,
      status: o.status,
      createdAt: o.createdAt,
      paymentMethod: o.paymentMethod,
      hasAssignedRider: false,
      deliveryStatus: null as string | null
    }));
  }, [orders, summary]);

  const liveQueueRows = useMemo(() => {
    const active = orders.filter((o) => ["PLACED", "ACCEPTED", "PREPARING", "READY"].includes(o.status));
    return (active.length > 0 ? active : orders).slice(0, 4);
  }, [orders]);

  return (
    <section className="rest-ov-shell" id="restaurant-overview-bento" aria-label="Restaurant dashboard overview">
      {/* Top Toolbar matching reference */}
      <div className="rest-ov-topbar">
        <div>
          <h1>Dashboard</h1>
          <p>{restaurantName} · Live kitchen, sales &amp; dispatch snapshot</p>
        </div>
        <div className="rest-ov-toolbar-actions">
          <div className="rest-ov-period-select" role="group" aria-label="Select analytics range">
            <button
              type="button"
              className={days === 7 ? "is-active" : ""}
              onClick={() => setDays(7)}
            >
              Weekly
            </button>
            <button
              type="button"
              className={days === 30 ? "is-active" : ""}
              onClick={() => setDays(30)}
            >
              Monthly
            </button>
          </div>
          {!adminRestaurantId && (
            <button
              type="button"
              className="rest-ov-export-btn"
              onClick={() => {
                setExportError("");
                void downloadOwnerFinancialCsv().catch((e) =>
                  setExportError(e instanceof Error ? e.message : "Unable to export spreadsheet.")
                );
              }}
            >
              <Download size={14} />
              <span>Export spreadsheet</span>
            </button>
          )}
          <button
            type="button"
            className="rest-ov-primary-cta"
            onClick={() => onNavigateSection("orders")}
          >
            Manage Orders
          </button>
        </div>
      </div>

      {error && <p className="owner-operations-error" role="alert">{error}</p>}
      {exportError && <p className="owner-operations-error" role="alert">{exportError}</p>}

      {/* Row 1: 4 Minimal KPI Cards */}
      <div className="rest-ov-kpis">
        <article className="rest-ov-kpi-card">
          <div className="rest-ov-kpi-head">
            <span>TODAY&apos;S REVENUE</span>
            <button type="button" onClick={() => onNavigateSection("earnings")} aria-label="Open earnings">
              <ArrowUpRight size={15} />
            </button>
          </div>
          <strong>{loading && !summary ? "…" : <AnimatedCounter value={summary?.today.salesCents ?? 0} format="currency" />}</strong>
          <small className="rest-ov-trend-up">
            <TrendingUp size={13} /> {days}d sales: {formatMoney(summary?.totals.orderSalesCents ?? 0)}
          </small>
        </article>

        <article className="rest-ov-kpi-card">
          <div className="rest-ov-kpi-head">
            <span>ACTIVE ORDERS</span>
            <button type="button" onClick={() => onNavigateSection("orders")} aria-label="Open orders">
              <ArrowUpRight size={15} />
            </button>
          </div>
          <strong>{loading && !summary ? "…" : <AnimatedCounter value={activeKitchenCount} />}</strong>
          <small className="rest-ov-inline-splits">
            <span><b>{summary?.today.pendingCount ?? 0}</b> New</span>
            <span><b>{summary?.today.preparingCount ?? 0}</b> Prep</span>
            <span><b>{summary?.today.readyCount ?? 0}</b> Ready</span>
          </small>
        </article>

        <article className="rest-ov-kpi-card">
          <div className="rest-ov-kpi-head">
            <span>TODAY COMPLETED</span>
            <button type="button" onClick={() => onNavigateSection("orders")} aria-label="Open orders">
              <ArrowUpRight size={15} />
            </button>
          </div>
          <strong>
            {loading && !summary
              ? "…"
              : `${summary?.today.completedCount ?? 0}/${summary?.today.orderCount ?? 0}`}
          </strong>
          <small>{totalOrdersCount} orders in last {days} days</small>
        </article>

        <article className="rest-ov-kpi-card">
          <div className="rest-ov-kpi-head">
            <span>{payoutData ? "AVAILABLE PAYOUT" : "AVERAGE ORDER"}</span>
            <button type="button" onClick={() => onNavigateSection("earnings")} aria-label="Open payouts">
              <ArrowUpRight size={15} />
            </button>
          </div>
          <strong>
            {loading && !summary
              ? "…"
              : payoutData
                ? formatMoney(payoutData.balance.availableCents)
                : formatMoney(averageOrderCents)}
          </strong>
          <small>
            {payoutData
              ? `Avg basket ${formatMoney(averageOrderCents)}`
              : `${summary?.totals.commission.commissionRatePercent ?? 5}% platform fee`}
          </small>
        </article>
      </div>

      {/* Row 2: Revenue Overview Chart + Orders Summary & Recent Orders */}
      <div className="rest-ov-mid-grid">
        <section className="rest-ov-card">
          <div className="rest-ov-card-head">
            <h2>REVENUE OVERVIEW</h2>
            <div className="rest-ov-seg-tabs">
              <button type="button" className={days === 7 ? "is-active" : ""} onClick={() => setDays(7)}>7D</button>
              <button type="button" className={days === 30 ? "is-active" : ""} onClick={() => setDays(30)}>30D</button>
            </div>
          </div>

          <div className="rest-ov-chart-box">
            {activePoint && (
              <div className="rest-ov-chart-readout">
                <span>{shortDayLabel(activePoint.entry.date)}</span>
                <strong>Sales {formatMoney(activePoint.entry.orderSalesCents)}</strong>
                <small>COD {formatMoney(activePoint.entry.codCollectedCents)}</small>
              </div>
            )}
            <svg viewBox={`0 0 ${chartW} ${chartH}`} className="rest-ov-chart-svg" role="img" aria-label="Revenue overview line chart">
              <defs>
                <linearGradient id="restSalesFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#16a34a" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#16a34a" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {[0, 0.33, 0.66, 1].map((ratio, idx) => {
                const y = chartH - padB - ratio * (chartH - padT - padB);
                return (
                  <g key={idx}>
                    <line x1={padL} x2={chartW - padR} y1={y} y2={y} stroke="#eef2f6" strokeWidth="1" />
                    <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#94a3b8">
                      {formatCompactMoney(maxSales * ratio)}
                    </text>
                  </g>
                );
              })}

              {activePoint && (
                <line
                  x1={activePoint.x}
                  x2={activePoint.x}
                  y1={padT}
                  y2={chartH - padB}
                  stroke="#d97706"
                  strokeWidth="1.2"
                  strokeDasharray="4 4"
                />
              )}

              {salesAreaPath && <path d={salesAreaPath} fill="url(#restSalesFill)" />}
              {codPath && <path d={codPath} fill="none" stroke="#cbd5e1" strokeWidth="1.8" />}
              {salesPath && <path d={salesPath} fill="none" stroke="#16a34a" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />}

              {chartPoints.map((pt, idx) => (
                <circle
                  key={pt.entry.date}
                  cx={pt.x}
                  cy={pt.ySales}
                  r={idx === (hoveredIdx ?? chartPoints.length - 1) ? 4.5 : 2.5}
                  fill={idx === (hoveredIdx ?? chartPoints.length - 1) ? "#16a34a" : "#ffffff"}
                  stroke="#16a34a"
                  strokeWidth="1.8"
                  className="rest-ov-chart-point"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                />
              ))}
            </svg>
            {series.length > 0 && (
              <div className="rest-ov-x-labels">
                {series
                  .filter((_, idx) =>
                    series.length <= 7 || idx === 0 || idx === Math.floor(series.length / 2) || idx === series.length - 1
                  )
                  .map((s) => (
                    <span key={s.date}>{shortDayLabel(s.date)}</span>
                  ))}
              </div>
            )}
          </div>
        </section>

        <section className="rest-ov-card">
          <div className="rest-ov-card-head">
            <h2>ORDERS</h2>
            <div className="rest-ov-seg-tabs">
              <button type="button" className={days === 7 ? "is-active" : ""} onClick={() => setDays(7)}>7D</button>
              <button type="button" className={days === 30 ? "is-active" : ""} onClick={() => setDays(30)}>30D</button>
            </div>
          </div>

          <div className="rest-ov-orders-count">{totalOrdersCount}</div>
          <div className="rest-ov-split-bars">
            <div className="rest-ov-split-col">
              <span>Delivery</span>
              <div className="rest-ov-bar-row">
                <strong>{deliveryRow?.orderCount ?? 0}</strong>
                <div className="rest-ov-track"><progress className="orange" value={deliveryPct} max={100} aria-label="Delivery orders percentage" /></div>
                <small>{deliveryPct}%</small>
              </div>
            </div>
            <div className="rest-ov-split-col">
              <span>Pickup</span>
              <div className="rest-ov-bar-row">
                <strong>{pickupRow?.orderCount ?? 0}</strong>
                <div className="rest-ov-track"><progress className="amber" value={pickupPct} max={100} aria-label="Pickup orders percentage" /></div>
                <small>{pickupPct}%</small>
              </div>
            </div>
            <div className="rest-ov-split-col">
              <span>Online</span>
              <div className="rest-ov-bar-row">
                <strong>{stripeRow?.orderCount ?? 0}</strong>
                <div className="rest-ov-track"><progress className="green" value={stripePct} max={100} aria-label="Online payment orders percentage" /></div>
                <small>{stripePct}%</small>
              </div>
            </div>
          </div>

          <h3 className="rest-ov-subcaption">RECENT ORDERS</h3>
          <div className="rest-ov-table-wrap">
            {recentRows.length === 0 ? (
              <p className="rest-ov-empty">No recent orders recorded in this range.</p>
            ) : (
              <table className="rest-ov-table">
                <thead>
                  <tr>
                    <th>Order ID</th>
                    <th>Items</th>
                    <th>Type</th>
                    <th>Price</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {recentRows.map((row) => (
                    <tr key={row.id}>
                      <td><strong>#{row.ref}</strong></td>
                      <td>{row.itemsCount !== null ? `${row.itemsCount} item${row.itemsCount === 1 ? "" : "s"}` : row.paymentMethod}</td>
                      <td>
                        <span className="rest-ov-type-cell">
                          {row.type === "DELIVERY" ? <Truck size={13} /> : <Store size={13} />}
                          {row.type === "DELIVERY" ? "Delivery" : "Pickup"}
                        </span>
                      </td>
                      <td><strong>{formatMoney(row.totalCents)}</strong></td>
                      <td>
                        <span className={`rest-ov-pill ${statusPillTone(row.status)}`}>
                          <i /> {row.status[0] + row.status.slice(1).toLowerCase()}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      {/* Row 3: Live Kitchen Queue + Popular Items */}
      <div className="rest-ov-bottom-grid">
        <section className="rest-ov-card">
          <div className="rest-ov-card-head">
            <h2>LIVE KITCHEN &amp; DISPATCH QUEUE</h2>
            <button type="button" className="rest-ov-primary-cta sm" onClick={() => onNavigateSection("orders")}>
              View Live Orders
            </button>
          </div>
          <div className="rest-ov-table-wrap">
            {liveQueueRows.length === 0 ? (
              <p className="rest-ov-empty">No active kitchen orders right now.</p>
            ) : (
              <table className="rest-ov-table">
                <thead>
                  <tr>
                    <th>Order Ref</th>
                    <th>Placed At</th>
                    <th>Dispatch</th>
                    <th>Status</th>
                    <th>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {liveQueueRows.map((order) => (
                    <tr key={order.id}>
                      <td>
                        <div className="rest-ov-order-cell">
                          <span className="rest-ov-order-badge"><ShoppingBag size={14} /></span>
                          <div>
                            <strong>#{order.orderReference}</strong>
                            <small>{order.items.reduce((s, i) => s + i.quantity, 0)} items · {order.paymentMethod}</small>
                          </div>
                        </div>
                      </td>
                      <td>{formatTime(order.createdAt)}</td>
                      <td>
                        {order.type === "PICKUP"
                          ? "Counter Pickup"
                          : order.hasAssignedRider
                            ? order.deliveryStatus?.replaceAll("_", " ") ?? "Rider Assigned"
                            : "Awaiting Rider"}
                      </td>
                      <td>
                        <span className={`rest-ov-pill ${statusPillTone(order.status)}`}>
                          <i /> {order.status[0] + order.status.slice(1).toLowerCase()}
                        </span>
                      </td>
                      <td><strong>{formatMoney(order.total)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <section className="rest-ov-card">
          <div className="rest-ov-card-head">
            <h2>POPULAR ITEMS</h2>
            <div className="rest-ov-seg-tabs">
              <button type="button" className={days === 7 ? "is-active" : ""} onClick={() => setDays(7)}>7D</button>
              <button type="button" className={days === 30 ? "is-active" : ""} onClick={() => setDays(30)}>30D</button>
            </div>
          </div>

          <div className="rest-ov-popular-list">
            {!summary?.topProducts.length ? (
              <p className="rest-ov-empty">Top-selling menu items will appear after completed orders.</p>
            ) : (
              summary.topProducts.slice(0, 5).map((item, idx) => (
                <div className="rest-ov-popular-row" key={item.name}>
                  <div className="rest-ov-pop-left">
                    <span className="rest-ov-pop-rank">{idx + 1}</span>
                    <strong>{item.name}</strong>
                  </div>
                  <div className="rest-ov-pop-right">
                    <span>{item.unitsSold} {item.unitsSold === 1 ? "order" : "orders"}</span>
                    <small>↗ {formatMoney(item.orderValueCents)}</small>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </section>
  );
}
