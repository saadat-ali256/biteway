"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Banknote,
  Bike,
  Download,
  FileSpreadsheet,
  ShoppingBag,
  Store,
  TrendingUp,
  Truck,
  Users
} from "lucide-react";
import type { AdminDashboardSummary } from "@/types/admin";
import { AnimatedCounter } from "@/components/ui/AnimatedCounter";
import {
  listAdminOrders,
  type AdminOrderRecord
} from "@/services/adminOrderService";
import {
  listAdminPayments,
  listAdminRestaurantPayoutRequests,
  type AdminPaymentList
} from "@/services/adminPaymentService";
import {
  getAdminLiveMap,
  type AdminLiveMapData
} from "@/services/adminDeliveryService";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";
import "./admin-overview.css";

interface AdminOverviewPanelProps {
  summary: AdminDashboardSummary;
  onRefreshSummary?: () => void;
}

function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);
}

function formatCompactMoney(cents: number): string {
  const dollars = (cents || 0) / 100;
  if (dollars >= 1000) return `$${(dollars / 1000).toFixed(1)}k`;
  return `$${Math.round(dollars)}`;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "--"
    : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function statusTone(status: string): "ready" | "preparing" | "cancelled" | "pending" {
  const upper = status.toUpperCase();
  if (upper === "DELIVERED" || upper === "COMPLETED" || upper === "READY") return "ready";
  if (upper === "PREPARING" || upper === "ACCEPTED" || upper === "PICKED_UP" || upper === "OUT_FOR_DELIVERY") return "preparing";
  if (upper === "CANCELLED" || upper === "FAILED") return "cancelled";
  return "pending";
}

function escapeCsvCell(value: unknown): string {
  const text = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function AdminOverviewPanel({ summary, onRefreshSummary }: AdminOverviewPanelProps) {
  const [windowDays, setWindowDays] = useState<7 | 14>(7);
  const [orders, setOrders] = useState<AdminOrderRecord[]>([]);
  const [paymentSummary, setPaymentSummary] = useState<AdminPaymentList["summary"] | null>(null);
  const [pendingPayoutCount, setPendingPayoutCount] = useState(0);
  const [liveMap, setLiveMap] = useState<AdminLiveMapData | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const loadSupplemental = useCallback(async (signal?: AbortSignal) => {
    const [ordersRes, paymentsRes, payoutsRes, liveRes] = await Promise.all([
      listAdminOrders({ page: 1, limit: 60 }, signal).catch(() => null),
      listAdminPayments({ page: 1, limit: 15 }, signal).catch(() => null),
      listAdminRestaurantPayoutRequests(1, 25, signal).catch(() => null),
      getAdminLiveMap(signal).catch(() => null)
    ]);
    if (signal?.aborted) return;
    if (ordersRes) setOrders(ordersRes.orders);
    if (paymentsRes) setPaymentSummary(paymentsRes.summary);
    if (payoutsRes) {
      setPendingPayoutCount(payoutsRes.requests.filter((r) => r.status === "PENDING").length);
    }
    if (liveRes) setLiveMap(liveRes);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadSupplemental(controller.signal);

    const socket = acquireSharedSocket();
    const onLiveEvent = () => {
      void loadSupplemental();
      onRefreshSummary?.();
    };
    socket.on("admin:order-updated", onLiveEvent);
    socket.on("order:status", onLiveEvent);

    return () => {
      controller.abort();
      socket.off("admin:order-updated", onLiveEvent);
      socket.off("order:status", onLiveEvent);
      releaseSharedSocket();
    };
  }, [loadSupplemental, onRefreshSummary]);

  const series = useMemo(() => {
    const now = new Date();
    const buckets: Array<{ dateKey: string; label: string; revenueCents: number; count: number }> = [];
    const bucketMap = new Map<string, { dateKey: string; label: string; revenueCents: number; count: number }>();

    for (let i = windowDays - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString("en-US", {
        weekday: windowDays === 7 ? "short" : undefined,
        month: windowDays === 14 ? "short" : undefined,
        day: windowDays === 14 ? "numeric" : undefined
      });
      const entry = { dateKey: key, label, revenueCents: 0, count: 0 };
      buckets.push(entry);
      bucketMap.set(key, entry);
    }

    for (const order of orders) {
      if (order.status === "CANCELLED") continue;
      const key = order.createdAt.slice(0, 10);
      const bucket = bucketMap.get(key);
      if (bucket) {
        bucket.revenueCents += order.total || 0;
        bucket.count += 1;
      }
    }
    return buckets;
  }, [orders, windowDays]);

  const windowStats = useMemo(() => {
    const cutoff = Date.now() - windowDays * 86_400_000;
    const scoped = orders.filter((o) => {
      const t = Date.parse(o.createdAt);
      return Number.isNaN(t) || t >= cutoff;
    });
    const delivery = scoped.filter((o) => o.type === "DELIVERY").length;
    const pickup = scoped.filter((o) => o.type === "PICKUP").length;
    const cancelled = scoped.filter((o) => o.status === "CANCELLED").length;
    const revenueCents = scoped
      .filter((o) => o.status !== "CANCELLED")
      .reduce((acc, o) => acc + (o.total || 0), 0);
    const total = Math.max(1, scoped.length);
    return {
      count: scoped.length,
      delivery,
      pickup,
      cancelled,
      deliveryPct: Math.round((delivery / total) * 100),
      pickupPct: Math.round((pickup / total) * 100),
      cancelledPct: Math.round((cancelled / total) * 100),
      revenueCents
    };
  }, [orders, windowDays]);

  const chartW = 540;
  const chartH = 190;
  const padL = 44;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const maxRev = Math.max(1000, ...series.map((s) => s.revenueCents));

  const points = series.map((item, idx) => {
    const x = padL + (idx / Math.max(1, series.length - 1)) * (chartW - padL - padR);
    const y = chartH - padB - (item.revenueCents / maxRev) * (chartH - padT - padB);
    return { x, y, item };
  });

  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(chartH - padB).toFixed(1)} L ${points[0].x.toFixed(1)} ${(chartH - padB).toFixed(1)} Z`
      : "";

  const activePoint = hoveredIdx !== null ? points[hoveredIdx] : points[points.length - 1];
  const recentOrders = orders.slice(0, 5);
  const liveDeliveries = liveMap?.activeDeliveries ?? [];
  const onlineRidersCount = liveMap?.activeRiders.filter((r) => Boolean(r.location)).length ?? 0;
  const totalUsers = summary.totalCustomers + summary.totalRestaurantOwners + summary.totalRiders;

  function exportOverviewCsv() {
    const rows = [
      ["Order Reference", "Restaurant", "Type", "Status", "Payment Method", "Payment Status", "Total USD", "Created At"],
      ...orders.map((o) => [
        `#${o.orderReference}`,
        o.restaurantName,
        o.type,
        o.status,
        o.paymentMethod,
        o.paymentStatus,
        ((o.total || 0) / 100).toFixed(2),
        o.createdAt
      ])
    ];
    const csv = rows.map((r) => r.map(escapeCsvCell).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `biteway-admin-orders-${windowDays}d.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="admin-ov-shell">
      {/* Top Toolbar */}
      <div className="admin-ov-topbar">
        <div>
          <h1>Platform Overview</h1>
          <p>Live snapshot of BiteWay orders, revenue, fleet operations, and restaurants.</p>
        </div>
        <div className="admin-ov-toolbar-actions">
          <div className="admin-ov-seg-tabs" role="group" aria-label="Timeframe">
            <button
              type="button"
              className={windowDays === 7 ? "is-active" : ""}
              onClick={() => setWindowDays(7)}
            >
              7 Days
            </button>
            <button
              type="button"
              className={windowDays === 14 ? "is-active" : ""}
              onClick={() => setWindowDays(14)}
            >
              14 Days
            </button>
          </div>
          <Link href="/admin/riders" className="admin-ov-live-pill">
            <span className="admin-ov-live-dot" />
            <span>{liveDeliveries.length} active trip(s) · {onlineRidersCount} GPS online</span>
          </Link>
          <button type="button" className="admin-ov-export-btn" onClick={exportOverviewCsv}>
            <Download size={14} />
            <span>Export CSV</span>
          </button>
          <Link href="/admin/orders" className="admin-ov-primary-cta">
            Manage Orders
            <ArrowUpRight size={14} />
          </Link>
        </div>
      </div>

      {/* Row 1: 4 Minimal White KPI Cards */}
      <div className="admin-ov-kpis">
        <article className="admin-ov-kpi-card">
          <div className="admin-ov-kpi-head">
            <span>{windowDays}-DAY ORDER VOLUME</span>
            <Link href="/admin/payments" className="admin-ov-icon-link" aria-label="View payments">
              <ArrowUpRight size={14} />
            </Link>
          </div>
          <div className="admin-ov-kpi-value">{formatMoney(windowStats.revenueCents)}</div>
          <div className="admin-ov-kpi-sub">
            <span className="admin-ov-trend-up">
              <TrendingUp size={13} />
              {paymentSummary
                ? `${formatMoney(paymentSummary.commission.earnedCommissionCents)} commission`
                : `${windowStats.count} recent orders`}
            </span>
          </div>
        </article>

        <article className="admin-ov-kpi-card">
          <div className="admin-ov-kpi-head">
            <span>TOTAL ORDERS</span>
            <Link href="/admin/orders" className="admin-ov-icon-link" aria-label="View all orders">
              <ArrowUpRight size={14} />
            </Link>
          </div>
          <div className="admin-ov-kpi-value"><AnimatedCounter value={summary.totalOrders} /></div>
          <div className="admin-ov-kpi-sub">
            <span><strong>{windowStats.delivery}</strong> Delivery</span>
            <span><strong>{windowStats.pickup}</strong> Pickup</span>
          </div>
        </article>

        <article className="admin-ov-kpi-card">
          <div className="admin-ov-kpi-head">
            <span>RESTAURANTS</span>
            <Link href="/admin/restaurants" className="admin-ov-icon-link" aria-label="Manage restaurants">
              <ArrowUpRight size={14} />
            </Link>
          </div>
          <div className="admin-ov-kpi-value">
            {summary.activeRestaurants}/{summary.totalRestaurants}
          </div>
          <div className="admin-ov-kpi-sub">
            {summary.pendingRestaurants > 0 ? (
              <span className="admin-ov-trend-warn">{summary.pendingRestaurants} awaiting approval</span>
            ) : (
              <span className="admin-ov-trend-up">All applications reviewed</span>
            )}
          </div>
        </article>

        <article className="admin-ov-kpi-card">
          <div className="admin-ov-kpi-head">
            <span>PLATFORM USERS</span>
            <Link href="/admin/riders" className="admin-ov-icon-link" aria-label="View riders and users">
              <ArrowUpRight size={14} />
            </Link>
          </div>
          <div className="admin-ov-kpi-value"><AnimatedCounter value={totalUsers} /></div>
          <div className="admin-ov-kpi-sub">
            <span><strong>{summary.totalCustomers}</strong> Customers</span>
            <span><strong>{summary.totalRiders}</strong> Riders</span>
          </div>
        </article>
      </div>

      {/* Row 2: Revenue Trend Chart + Order Split & Recent Orders */}
      <div className="admin-ov-bento-mid">
        <section className="admin-ov-card">
          <div className="admin-ov-card-head">
            <span className="admin-ov-card-title">REVENUE &amp; PAYMENT OVERVIEW</span>
            <Link href="/admin/financial-sheet" className="admin-ov-link-all">
              Open financial sheet →
            </Link>
          </div>

          <div className="admin-ov-chart-wrap">
            {activePoint && (
              <div className="admin-ov-chart-tooltip">
                {activePoint.item.dateKey}: {formatMoney(activePoint.item.revenueCents)} ({activePoint.item.count} orders)
              </div>
            )}
            <svg viewBox={`0 0 ${chartW} ${chartH}`} className="admin-ov-chart-svg" role="img" aria-label="Platform daily revenue chart">
              <defs>
                <linearGradient id="adminOvAreaFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0d9488" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#0d9488" stopOpacity="0.01" />
                </linearGradient>
              </defs>
              {[0, 0.33, 0.66, 1].map((t, idx) => {
                const y = chartH - padB - t * (chartH - padT - padB);
                return (
                  <g key={idx}>
                    <line x1={padL} y1={y} x2={chartW - padR} y2={y} stroke="#f1f5f9" strokeWidth="1" />
                    <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#9ca3af">
                      {formatCompactMoney(maxRev * t)}
                    </text>
                  </g>
                );
              })}

              {areaPath && <path d={areaPath} fill="url(#adminOvAreaFill)" />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke="#0d9488"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {points.map((pt, idx) => (
                <g key={pt.item.dateKey}>
                  {(windowDays === 7 || idx % 2 === 0 || idx === points.length - 1) && (
                    <text x={pt.x} y={chartH - 7} textAnchor="middle" fontSize="10" fill="#6b7280">
                      {pt.item.label || pt.item.dateKey.slice(5)}
                    </text>
                  )}
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={hoveredIdx === idx ? 5.5 : 3.5}
                    fill={hoveredIdx === idx ? "#0f766e" : "#ffffff"}
                    stroke="#0d9488"
                    strokeWidth="2.2"
                    className="admin-ov-chart-point"
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                  />
                </g>
              ))}
            </svg>
          </div>

          <div className="admin-ov-chart-metrics">
            <div>
              <span>Paid Orders</span>
              <strong>{paymentSummary ? paymentSummary.paidOrders : "--"}</strong>
            </div>
            <div>
              <span>COD Collected</span>
              <strong>{paymentSummary ? formatMoney(paymentSummary.totalCodCollected) : "--"}</strong>
            </div>
            <div>
              <span>COD Outstanding</span>
              <strong>{paymentSummary ? formatMoney(paymentSummary.totalCodOutstanding) : "--"}</strong>
            </div>
            <div>
              <span>Payable Commission</span>
              <strong>{paymentSummary ? formatMoney(paymentSummary.commission.payableCommissionCents) : "--"}</strong>
            </div>
          </div>
        </section>

        <section className="admin-ov-card">
          <div className="admin-ov-card-head">
            <span className="admin-ov-card-title">ORDERS ({windowDays}D SNAPSHOT)</span>
            <Link href="/admin/orders" className="admin-ov-link-all">
              All orders →
            </Link>
          </div>

          <div className="admin-ov-orders-big">{windowStats.count}</div>

          <div className="admin-ov-split-row">
            <div className="admin-ov-split-item">
              <span>Delivery</span>
              <div className="admin-ov-split-barline">
                <strong>{windowStats.delivery}</strong>
                <div className="admin-ov-split-track">
                  <progress className="admin-ov-split-fill delivery" value={windowStats.deliveryPct} max={100} aria-label="Delivery orders percentage" />
                </div>
                <small>{windowStats.deliveryPct}%</small>
              </div>
            </div>
            <div className="admin-ov-split-item">
              <span>Pickup</span>
              <div className="admin-ov-split-barline">
                <strong>{windowStats.pickup}</strong>
                <div className="admin-ov-split-track">
                  <progress className="admin-ov-split-fill pickup" value={windowStats.pickupPct} max={100} aria-label="Pickup orders percentage" />
                </div>
                <small>{windowStats.pickupPct}%</small>
              </div>
            </div>
            <div className="admin-ov-split-item">
              <span>Cancelled</span>
              <div className="admin-ov-split-barline">
                <strong>{windowStats.cancelled}</strong>
                <div className="admin-ov-split-track">
                  <progress className="admin-ov-split-fill cancelled" value={windowStats.cancelledPct} max={100} aria-label="Cancelled orders percentage" />
                </div>
                <small>{windowStats.cancelledPct}%</small>
              </div>
            </div>
          </div>

          <div className="admin-ov-subtable-head">
            <span>RECENT ORDERS</span>
            <Link href="/admin/orders" className="admin-ov-link-all">Inspect queue</Link>
          </div>

          {recentOrders.length === 0 ? (
            <div className="admin-ov-empty">No recent orders recorded yet.</div>
          ) : (
            <div className="admin-ov-table-wrap">
              <table className="admin-ov-table">
                <thead>
                  <tr>
                    <th>Order ID</th>
                    <th>Restaurant</th>
                    <th>Type</th>
                    <th>Price</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {recentOrders.map((order) => (
                    <tr key={order.id}>
                      <td className="admin-ov-order-id">#{order.orderReference}</td>
                      <td>{order.restaurantName}</td>
                      <td>
                        <span className="admin-ov-type-cell">
                          {order.type === "DELIVERY" ? <Truck size={13} /> : <ShoppingBag size={13} />}
                          {order.type.toLowerCase()}
                        </span>
                      </td>
                      <td>{formatMoney(order.total)}</td>
                      <td>
                        <span className={`admin-ov-pill ${statusTone(order.status)}`}>
                          {order.status.replaceAll("_", " ").toLowerCase()}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Row 3: Live Delivery Operations + Quick Shortcuts */}
      <div className="admin-ov-bento-bot">
        <section className="admin-ov-card">
          <div className="admin-ov-card-head">
            <span className="admin-ov-card-title">LIVE DELIVERY OPERATIONS</span>
            <Link href="/admin/riders" className="admin-ov-primary-cta sm">
              Open Live Fleet Map
            </Link>
          </div>

          {liveDeliveries.length === 0 ? (
            <div className="admin-ov-empty">
              No active delivery dispatches at this moment. Active courier routes and live GPS trips will appear here.
            </div>
          ) : (
            <div className="admin-ov-ops-list">
              {liveDeliveries.slice(0, 4).map((del) => (
                <article className="admin-ov-ops-row" key={del.deliveryId}>
                  <div>
                    <strong>
                      Order #{del.orderReference} · {del.restaurant?.name ?? "Restaurant"}
                    </strong>
                    <small>
                      {del.rider ? `Rider: ${del.rider.name}` : `Assignment: ${del.assignmentStatus}`}
                      {del.riderLocation
                        ? ` · GPS live (${formatDateTime(del.riderLocation.updatedAt)})`
                        : " · Waiting for rider GPS"}
                    </small>
                  </div>
                  <span className={`admin-ov-pill ${statusTone(del.deliveryStatus)}`}>
                    {del.deliveryStatus.replaceAll("_", " ").toLowerCase()}
                  </span>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="admin-ov-card">
          <div className="admin-ov-card-head">
            <span className="admin-ov-card-title">OPERATIONS SHORTCUTS</span>
          </div>

          <div className="admin-ov-quick-grid">
            <Link href="/admin/restaurants" className="admin-ov-quick-card">
              <div className="admin-ov-quick-head">
                <Store size={17} />
                <ArrowUpRight size={14} />
              </div>
              <strong>{summary.pendingRestaurants}</strong>
              <span>Pending Restaurants</span>
            </Link>

            <Link href="/admin/payouts" className="admin-ov-quick-card">
              <div className="admin-ov-quick-head">
                <Banknote size={17} />
                <ArrowUpRight size={14} />
              </div>
              <strong>{pendingPayoutCount}</strong>
              <span>Pending Payouts</span>
            </Link>

            <Link href="/admin/riders" className="admin-ov-quick-card">
              <div className="admin-ov-quick-head">
                <Bike size={17} />
                <ArrowUpRight size={14} />
              </div>
              <strong>{onlineRidersCount}</strong>
              <span>Riders Sharing GPS</span>
            </Link>

            <Link href="/admin/customers" className="admin-ov-quick-card">
              <div className="admin-ov-quick-head">
                <Users size={17} />
                <ArrowUpRight size={14} />
              </div>
              <strong>{summary.totalCustomers}</strong>
              <span>Customer Accounts</span>
            </Link>

            <Link href="/admin/financial-sheet" className="admin-ov-quick-card admin-ov-quick-card--full">
              <div className="admin-ov-quick-head">
                <FileSpreadsheet size={17} />
                <ArrowUpRight size={14} />
              </div>
              <strong>{paymentSummary ? formatMoney(paymentSummary.commission.earnedCommissionCents) : "$0.00"}</strong>
              <span>Platform Financial Sheet &amp; Commission Ledger</span>
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
