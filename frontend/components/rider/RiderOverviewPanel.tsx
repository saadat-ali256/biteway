"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Bike,
  CheckCircle2,
  Clock,
  Headphones,
  MapPin,
  Package,
  Pause,
  Play,
  Radio,
  Star,
  UserRound,
  Wallet
} from "lucide-react";
import {
  type RiderAvailability,
  type RiderAvailabilityStatus,
  type RiderAssignment,
  type RiderCurrentDelivery,
  type RiderDashboard,
  type RiderDeliveryHistoryItem,
  type RiderEarningsSummary
} from "@/services/riderService";

import "./rider-overview.css";

function formatUsdCents(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);
}

interface RiderOverviewPanelProps {
  dashboard: RiderDashboard;
  availability: RiderAvailability | null;
  availabilityStatus: RiderAvailabilityStatus;
  currentDelivery: RiderCurrentDelivery | null;
  assignment: RiderAssignment | null;
  earnings: RiderEarningsSummary | null;
  earningsLoading: boolean;
  deliveryHistory: RiderDeliveryHistoryItem[];
  canGoOnline: boolean;
  availabilityBusy: boolean;
  availabilityNotice: string;
  availabilityError: string;
  locationSharingError: string;
  missingDocuments: string[];
  licenseExpiryValid: boolean;
  onToggleAvailability: () => Promise<void>;
  onToggleAvailabilityLocationSharing: () => Promise<void>;
}

interface DayBucket {
  key: string;
  label: string;
  deliveries: number;
  earningsCents: number;
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function buildLast7DaysBuckets(
  deliveryHistory: RiderDeliveryHistoryItem[],
  earnings: RiderEarningsSummary | null
): DayBucket[] {
  const days: DayBucket[] = [];
  const map = new Map<string, DayBucket>();
  const now = new Date();
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(now);
    d.setDate(now.getDate() - offset);
    const key = localDateKey(d);
    const label = d.toLocaleDateString("en-US", { weekday: "short" });
    const bucket: DayBucket = { key, label, deliveries: 0, earningsCents: 0 };
    days.push(bucket);
    map.set(key, bucket);
  }

  for (const item of deliveryHistory) {
    if (item.deliveryStatus !== "DELIVERED") continue;
    const rawDate = item.deliveredAt || item.createdAt;
    if (!rawDate) continue;
    const d = new Date(rawDate);
    if (Number.isNaN(d.getTime())) continue;
    const bucket = map.get(localDateKey(d));
    if (bucket) bucket.deliveries += 1;
  }

  for (const trip of earnings?.recentDeliveries ?? []) {
    const d = new Date(trip.deliveredAt);
    if (Number.isNaN(d.getTime())) continue;
    const bucket = map.get(localDateKey(d));
    if (bucket) {
      bucket.earningsCents += trip.deliveryFeeCents;
      if (deliveryHistory.length === 0) {
        bucket.deliveries += 1;
      }
    }
  }

  return days;
}

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "Just now";
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 60_000) return "Just now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function formatOnlineDuration(
  status: RiderAvailabilityStatus,
  lastOnlineAt: string | null | undefined,
  nowMs: number
): string {
  if (status === "OFFLINE" || !lastOnlineAt) return "Offline";
  const startedMs = Date.parse(lastOnlineAt);
  if (!Number.isFinite(startedMs) || startedMs > nowMs) return "Active";
  const totalMins = Math.max(1, Math.floor((nowMs - startedMs) / 60_000));
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

export function RiderOverviewPanel({
  dashboard,
  availability,
  availabilityStatus,
  currentDelivery,
  assignment,
  earnings,
  earningsLoading,
  deliveryHistory,
  canGoOnline,
  availabilityBusy,
  availabilityNotice,
  availabilityError,
  locationSharingError,
  missingDocuments,
  licenseExpiryValid,
  onToggleAvailability,
  onToggleAvailabilityLocationSharing
}: RiderOverviewPanelProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [hoveredEarnIdx, setHoveredEarnIdx] = useState<number | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const buckets = useMemo(
    () => buildLast7DaysBuckets(deliveryHistory, earnings),
    [deliveryHistory, earnings]
  );

  const todayDelivered = earnings?.today.deliveredCount ?? buckets[buckets.length - 1]?.deliveries ?? 0;
  const yesterdayDelivered = buckets[buckets.length - 2]?.deliveries ?? 0;
  const deliveryDelta = todayDelivered - yesterdayDelivered;

  const totalDelivered = earnings?.summary.deliveredCount ?? deliveryHistory.filter((i) => i.deliveryStatus === "DELIVERED").length;
  const totalFailed = earnings?.summary.failedCount ?? deliveryHistory.filter((i) => i.deliveryStatus === "FAILED").length;
  const completionRate =
    totalDelivered + totalFailed > 0
      ? Math.round((totalDelivered / (totalDelivered + totalFailed)) * 100)
      : null;

  const onlineDurationText = formatOnlineDuration(
    availabilityStatus,
    availability?.lastOnlineAt ?? dashboard.profile.lastOnlineAt,
    nowMs
  );

  const maxBarDeliveries = Math.max(4, ...buckets.map((b) => b.deliveries));
  const yTicks = [
    maxBarDeliveries,
    Math.round(maxBarDeliveries * 0.66),
    Math.round(maxBarDeliveries * 0.33),
    0
  ];

  // Earnings sparkline / area SVG geometry
  const maxEarn = Math.max(500, ...buckets.map((b) => b.earningsCents));
  const chartW = 360;
  const chartH = 132;
  const padX = 22;
  const padY = 18;
  const points = buckets.map((bucket, idx) => {
    const x = padX + (idx / Math.max(1, buckets.length - 1)) * (chartW - padX * 2);
    const y = chartH - padY - (bucket.earningsCents / maxEarn) * (chartH - padY * 2);
    return { x, y, bucket };
  });

  const linePath = points
    .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(chartH - padY).toFixed(1)} L ${points[0].x.toFixed(1)} ${(chartH - padY).toFixed(1)} Z`
      : "";

  const peakIndex = buckets.reduce(
    (bestIdx, b, i, arr) => (b.earningsCents >= arr[bestIdx].earningsCents ? i : bestIdx),
    0
  );
  const focusEarnIdx = hoveredEarnIdx ?? peakIndex;
  const focusPoint = points[focusEarnIdx] ?? points[0];

  const recentActivityItems = useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      timeText: string;
      tone: "green" | "blue" | "amber" | "teal";
      kind: "check" | "bike" | "pin" | "box";
    }> = [];

    if (currentDelivery) {
      items.push({
        id: `cur-${currentDelivery.deliveryId}`,
        title: `#${currentDelivery.orderReference} · ${currentDelivery.deliveryStatus.replaceAll("_", " ")}`,
        timeText: formatRelativeTime(currentDelivery.startedAt || currentDelivery.pickedUpAt || currentDelivery.acceptedAt),
        tone: currentDelivery.deliveryStatus === "OUT_FOR_DELIVERY" ? "teal" : "blue",
        kind: "bike"
      });
    }
    if (assignment?.assignmentStatus === "OFFERED") {
      items.push({
        id: `offer-${assignment.deliveryId}`,
        title: `New offer #${assignment.orderReference} (${assignment.restaurant?.name ?? "Restaurant"})`,
        timeText: "Awaiting response",
        tone: "amber",
        kind: "box"
      });
    }

    for (const trip of deliveryHistory.slice(0, 4)) {
      if (items.length >= 4) break;
      const done = trip.deliveryStatus === "DELIVERED";
      items.push({
        id: trip.deliveryId,
        title: `${done ? "Delivered" : trip.deliveryStatus.replaceAll("_", " ")} #${trip.orderReference} · ${trip.restaurantName ?? trip.restaurant?.name ?? "Restaurant"}`,
        timeText: formatRelativeTime(trip.deliveredAt || trip.acceptedAt || trip.createdAt),
        tone: done ? "green" : "amber",
        kind: done ? "check" : "pin"
      });
    }
    return items.slice(0, 4);
  }, [currentDelivery, assignment, deliveryHistory]);

  const statusTone = availabilityStatus.toLowerCase();

  return (
    <section className="rider-ov-suite" id="rider-overview-panel" aria-label="Rider dashboard overview">
      {/* Top Offer / Active Trip Alert Strip if an action is waiting */}
      {(assignment?.assignmentStatus === "OFFERED" || currentDelivery) && (
        <div className="rider-ov-action-banner">
          <div>
            <strong>
              {assignment?.assignmentStatus === "OFFERED"
                ? `New Delivery Offer #${assignment.orderReference} — ${assignment.restaurant?.name ?? "Restaurant"}`
                : `Active Trip #${currentDelivery?.orderReference} · ${currentDelivery?.deliveryStatus.replaceAll("_", " ")}`}
            </strong>
            <span>
              {assignment?.assignmentStatus === "OFFERED"
                ? "Accept or review this delivery request now."
                : "Open the live delivery map to track pickup and customer drop-off."}
            </span>
          </div>
          <Link href={assignment?.assignmentStatus === "OFFERED" ? "/rider/dashboard/requests" : "/rider/dashboard/active-order"}>
            {assignment?.assignmentStatus === "OFFERED" ? "Review Offer →" : "Open Live Map →"}
          </Link>
        </div>
      )}

      {/* 4 KPI Cards Row */}
      <div className="rider-ov-kpis">
        <article className="rider-ov-kpi">
          <div className="rider-ov-kpi-icon mint">
            <Bike size={21} />
          </div>
          <div className="rider-ov-kpi-body">
            <span>Today&apos;s Deliveries</span>
            <strong>{earningsLoading && !earnings ? "…" : todayDelivered}</strong>
            <small className={deliveryDelta >= 0 ? "up" : ""}>
              {deliveryDelta > 0
                ? `↑ +${deliveryDelta} vs yesterday`
                : `${totalDelivered} total completed`}
            </small>
          </div>
          <svg className="rider-ov-spark" viewBox="0 0 60 28" aria-hidden="true">
            <path d="M2 24 C14 22, 20 12, 30 16 C40 20, 48 6, 58 10" fill="none" stroke="#10b981" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M2 24 C14 22, 20 12, 30 16 C40 20, 48 6, 58 10 L58 28 L2 28 Z" fill="rgba(16,185,129,0.14)" />
          </svg>
        </article>

        <article className="rider-ov-kpi">
          <div className="rider-ov-kpi-icon teal">
            <Wallet size={21} />
          </div>
          <div className="rider-ov-kpi-body">
            <span>Today&apos;s Earnings</span>
            <strong>{earnings ? formatUsdCents(earnings.today.deliveryFeesCents) : earningsLoading ? "…" : "$0.00"}</strong>
            <small className="up">
              {earnings ? `Total: ${formatUsdCents(earnings.summary.deliveryFeesCents)}` : "Verified delivery fees"}
            </small>
          </div>
          <svg className="rider-ov-spark" viewBox="0 0 60 28" aria-hidden="true">
            <path d="M2 22 C14 18, 22 22, 32 14 C42 7, 48 12, 58 5" fill="none" stroke="#0d9488" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M2 22 C14 18, 22 22, 32 14 C42 7, 48 12, 58 5 L58 28 L2 28 Z" fill="rgba(13,148,136,0.14)" />
          </svg>
        </article>

        <article className="rider-ov-kpi">
          <div className="rider-ov-kpi-icon amber">
            <Star size={21} fill="currentColor" />
          </div>
          <div className="rider-ov-kpi-body">
            <span>Completion Rate</span>
            <strong>{completionRate !== null ? `${completionRate}%` : "--"}</strong>
            <small>
              {totalDelivered > 0 ? `★ ${totalDelivered} completed` : "Awaiting first trip"}
            </small>
          </div>
          <svg className="rider-ov-spark" viewBox="0 0 60 28" aria-hidden="true">
            <path d="M2 20 C16 20, 22 14, 34 15 C44 16, 50 9, 58 7" fill="none" stroke="#f59e0b" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M2 20 C16 20, 22 14, 34 15 C44 16, 50 9, 58 7 L58 28 L2 28 Z" fill="rgba(245,158,11,0.14)" />
          </svg>
        </article>

        <article className="rider-ov-kpi">
          <div className="rider-ov-kpi-icon ocean">
            <Clock size={21} />
          </div>
          <div className="rider-ov-kpi-body">
            <span>Online Time</span>
            <strong>{onlineDurationText}</strong>
            <small className={availabilityStatus !== "OFFLINE" ? "up" : ""}>
              {availabilityStatus === "ONLINE"
                ? "↑ Receiving nearby offers"
                : availabilityStatus === "BUSY"
                  ? "Active delivery running"
                  : "Currently offline"}
            </small>
          </div>
        </article>
      </div>

      {/* Main Split: 7-Day Performance Bar Chart + Your Status Ring Card */}
      <div className="rider-ov-main-grid">
        <section className="rider-ov-card rider-ov-performance">
          <header className="rider-ov-card-head">
            <h2>Your Performance</h2>
            <span className="rider-ov-head-pill">This Week</span>
          </header>
          <div className="rider-ov-bar-chart">
            <div className="rider-ov-y-axis">
              {yTicks.map((val, idx) => (
                <span key={`${val}-${idx}`}>{val}</span>
              ))}
            </div>
            <div className="rider-ov-bars">
              {buckets.map((bucket) => {
                const heightPct = bucket.deliveries > 0
                  ? Math.max(12, Math.round((bucket.deliveries / maxBarDeliveries) * 100))
                  : 4;
                return (
                  <div className="rider-ov-bar-col" key={bucket.key}>
                    <span className="rider-ov-bar-val">{bucket.deliveries}</span>
                    <div className="rider-ov-bar-track">
                      <progress
                        className={`rider-ov-bar-fill${bucket.deliveries === 0 ? " is-zero" : ""}`}
                        value={heightPct}
                        max={100}
                        title={`${bucket.label}: ${bucket.deliveries} delivery(s)`}
                        aria-label={`${bucket.label}: ${bucket.deliveries} deliveries`}
                      />
                    </div>
                    <span className="rider-ov-bar-day">{bucket.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="rider-ov-card rider-ov-status-panel">
          <header className="rider-ov-card-head">
            <h2>Your Status</h2>
            {availability?.availabilityLocationSharingEnabled && availabilityStatus !== "OFFLINE" && (
              <span className="rider-ov-head-pill live">
                <Radio size={12} /> GPS On
              </span>
            )}
          </header>
          <div className="rider-ov-status-body">
            <div className={`rider-ov-ring ${statusTone}`}>
              <div className="rider-ov-ring-inner">
                <Bike size={34} strokeWidth={2.1} />
              </div>
            </div>
            <h3>
              {availabilityStatus === "ONLINE"
                ? "Online"
                : availabilityStatus === "BUSY"
                  ? "On Delivery"
                  : "Offline"}
            </h3>
            <p>
              {availabilityStatus === "ONLINE"
                ? "Ready to receive delivery offers"
                : availabilityStatus === "BUSY"
                  ? "Active delivery in progress"
                  : canGoOnline
                    ? "Go online to receive nearby delivery offers"
                    : missingDocuments.length > 0 || !licenseExpiryValid
                      ? "Upload missing verification docs or renew license to go online."
                      : "Availability unlocks after account verification."}
            </p>
            <button
              type="button"
              className={`rider-ov-primary-btn ${statusTone}`}
              onClick={() => void onToggleAvailability()}
              disabled={!canGoOnline || availabilityBusy || availabilityStatus === "BUSY"}
            >
              {availabilityStatus === "ONLINE" ? <Pause size={15} /> : <Play size={15} />}
              <span>
                {availabilityBusy
                  ? "Updating…"
                  : availabilityStatus === "ONLINE"
                    ? "Go Offline"
                    : availabilityStatus === "BUSY"
                      ? "Delivery Active"
                      : "Go Online"}
              </span>
            </button>

            {["ONLINE", "BUSY"].includes(availabilityStatus) && (
              <button
                type="button"
                className="rider-ov-gps-btn"
                onClick={() => void onToggleAvailabilityLocationSharing()}
                disabled={availabilityBusy || (availabilityStatus !== "ONLINE" && !availability?.availabilityLocationSharingEnabled)}
              >
                <Radio size={13} />
                <span>
                  {availability?.availabilityLocationSharingEnabled
                    ? "Dispatch GPS Active (Tap to Pause)"
                    : "Enable Dispatch GPS"}
                </span>
              </button>
            )}

            {availabilityNotice && <p className="rider-availability-feedback success" role="status">{availabilityNotice}</p>}
            {availabilityError && <p className="rider-availability-feedback error" role="alert">{availabilityError}</p>}
            {locationSharingError && <p className="rider-availability-feedback error" role="alert">{locationSharingError}</p>}
          </div>
        </section>
      </div>

      {/* Bottom 3-Column Row: Recent Activity + Earnings Overview + Quick Actions */}
      <div className="rider-ov-bottom-grid">
        <section className="rider-ov-card">
          <div className="rider-ov-subhead">
            <h2>Recent Activity</h2>
            <Link href="/rider/dashboard/history">
              View All <ArrowRight size={14} />
            </Link>
          </div>
          <div className="rider-ov-activity-list">
            {recentActivityItems.length === 0 ? (
              <p className="rider-ov-empty-note">Your recent pickups and completed drops will appear here.</p>
            ) : (
              recentActivityItems.map((item) => (
                <div className="rider-ov-activity-row" key={item.id}>
                  <span className={`rider-ov-act-icon ${item.tone}`}>
                    {item.kind === "check" ? (
                      <CheckCircle2 size={15} />
                    ) : item.kind === "bike" ? (
                      <Bike size={15} />
                    ) : item.kind === "box" ? (
                      <Package size={15} />
                    ) : (
                      <MapPin size={15} />
                    )}
                  </span>
                  <div className="rider-ov-act-text">
                    <strong>{item.title}</strong>
                  </div>
                  <time>{item.timeText}</time>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rider-ov-card">
          <div className="rider-ov-subhead">
            <h2>Earnings Overview</h2>
            <Link href="/rider/dashboard/earnings">
              This Week <ArrowRight size={14} />
            </Link>
          </div>
          <div className="rider-ov-line-wrap">
            {focusPoint && (
              <div
                className={`rider-ov-chart-tooltip rider-ov-chart-tooltip--point-${focusEarnIdx}`}
              >
                {formatUsdCents(focusPoint.bucket.earningsCents)}
              </div>
            )}
            <svg viewBox={`0 0 ${chartW} ${chartH}`} className="rider-ov-line-svg" aria-label="Weekly earnings trend">
              <defs>
                <linearGradient id="riderEarnGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#14b8a6" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="#14b8a6" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              {areaPath && <path d={areaPath} fill="url(#riderEarnGrad)" />}
              {linePath && <path d={linePath} fill="none" stroke="#0d9488" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />}
              {points.map((pt, idx) => (
                <circle
                  key={pt.bucket.key}
                  cx={pt.x}
                  cy={pt.y}
                  r={idx === focusEarnIdx ? 5.2 : 3.6}
                  fill={idx === focusEarnIdx ? "#0f766e" : "#ffffff"}
                  stroke="#0d9488"
                  strokeWidth="2.5"
                  className="rider-ov-chart-point"
                  onClick={() => setHoveredEarnIdx(idx)}
                  onMouseEnter={() => setHoveredEarnIdx(idx)}
                  onMouseLeave={() => setHoveredEarnIdx(null)}
                />
              ))}
            </svg>
            <div className="rider-ov-line-days">
              {buckets.map((b) => (
                <span key={b.key}>{b.label}</span>
              ))}
            </div>
          </div>
        </section>

        <section className="rider-ov-card">
          <div className="rider-ov-subhead">
            <h2>Quick Actions</h2>
          </div>
          <div className="rider-ov-quick-grid">
            <Link
              href={currentDelivery ? "/rider/dashboard/active-order" : "/rider/dashboard/requests"}
              className="rider-ov-quick-tile"
            >
              <span><Package size={19} /></span>
              <strong>{currentDelivery ? "Active Trip" : "View Deliveries"}</strong>
            </Link>
            <Link href="/rider/dashboard/earnings" className="rider-ov-quick-tile">
              <span><Wallet size={19} /></span>
              <strong>My Earnings</strong>
            </Link>
            <Link href="/rider/dashboard/profile" className="rider-ov-quick-tile">
              <span><UserRound size={19} /></span>
              <strong>Profile</strong>
            </Link>
            <Link href="/rider/dashboard/support" className="rider-ov-quick-tile">
              <span><Headphones size={19} /></span>
              <strong>Help &amp; Support</strong>
            </Link>
          </div>
        </section>
      </div>
    </section>
  );
}
