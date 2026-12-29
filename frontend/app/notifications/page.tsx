"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellRing,
  Bike,
  CheckCheck,
  ChevronRight,
  Clock,
  CreditCard,
  ShoppingBag,
  Star,
  XCircle
} from "lucide-react";
import { Header } from "@/components/layout/Header";
import { useAuth } from "@/components/auth/AuthProvider";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATION_READ_STATE_CHANGED_EVENT,
  rememberNotificationEvent
} from "@/services/notificationService";
import type { AppNotification, NotificationPage, NotificationType } from "@/services/notificationService";
import styles from "./notifications.module.css";

type ReadFilter = "all" | "unread" | "read";

function formattedDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  const absolute = date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  });
  if (diffSec < 60 && diffSec >= 0) return `Just now · ${absolute}`;
  if (diffSec < 3600 && diffSec > 0) return `${Math.floor(diffSec / 60)}m ago · ${absolute}`;
  if (diffSec < 86400 && diffSec > 0) return `${Math.floor(diffSec / 3600)}h ago · ${absolute}`;
  return absolute;
}

function safeLink(value: string) {
  return value.startsWith("/") && !value.startsWith("//") ? value : "/notifications";
}

function announceReadStateChanged() {
  window.dispatchEvent(new Event(NOTIFICATION_READ_STATE_CHANGED_EVENT));
}

function renderNotificationVisual(type: NotificationType) {
  switch (type) {
    case "ORDER_PLACED":
    case "ORDER_STATUS":
      return { Icon: ShoppingBag, toneClass: styles.toneTeal };
    case "ORDER_CANCELLED":
      return { Icon: XCircle, toneClass: styles.toneRose };
    case "RIDER_ASSIGNMENT":
    case "DELIVERY_STATUS":
      return { Icon: Bike, toneClass: styles.toneTeal };
    case "PAYMENT_CONFIRMED":
    case "CASH_RETURN_CONFIRMED":
      return { Icon: CreditCard, toneClass: styles.toneGreen };
    case "PAYMENT_FAILED":
      return { Icon: AlertTriangle, toneClass: styles.toneRose };
    case "RESTAURANT_REVIEW":
    case "RIDER_REVIEW":
      return { Icon: Star, toneClass: styles.toneAmber };
    default:
      return { Icon: BellRing, toneClass: styles.toneTeal };
  }
}

export default function NotificationsPage() {
  const router = useRouter();
  const { user, loading: sessionLoading } = useAuth();
  const [result, setResult] = useState<NotificationPage | null>(null);
  const [page, setPage] = useState(1);
  const [readFilter, setReadFilter] = useState<ReadFilter>("all");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const recentNotificationIds = useRef(new Set<string>());
  const notificationEventOwner = useRef<string | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const data = await listNotifications({
      page,
      limit: 20,
      ...(readFilter === "unread" ? { read: false } : readFilter === "read" ? { read: true } : {})
    }, signal);
    if (!signal?.aborted) {
      data.notifications.forEach((notification) => {
        rememberNotificationEvent(recentNotificationIds.current, notification.id);
      });
      setResult(data);
    }
  }, [page, readFilter]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login?next=%2Fnotifications");
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void refresh(controller.signal)
      .catch((requestError) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load notifications.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refresh, router, sessionLoading, user]);

  useEffect(() => {
    if (!user) {
      recentNotificationIds.current.clear();
      notificationEventOwner.current = null;
      return;
    }
    if (notificationEventOwner.current !== user.id) {
      recentNotificationIds.current.clear();
      notificationEventOwner.current = user.id;
    }
    const socket = acquireSharedSocket();
    const onNewNotification = (notification: AppNotification) => {
      if (
        page !== 1 ||
        readFilter === "read" ||
        !notification ||
        typeof notification.id !== "string" ||
        !rememberNotificationEvent(recentNotificationIds.current, notification.id)
      ) {
        return;
      }
      setResult((current) => current ? {
        ...current,
        notifications: [notification, ...current.notifications.filter((item) => item.id !== notification.id)].slice(0, current.pagination.limit),
        pagination: {
          ...current.pagination,
          total: current.pagination.total + 1,
          totalPages: Math.ceil((current.pagination.total + 1) / current.pagination.limit)
        },
        unreadCount: current.unreadCount + (notification.isRead ? 0 : 1)
      } : current);
    };
    const onConnect = () => {
      void refresh().catch((requestError) => {
        setActionError(requestError instanceof Error ? requestError.message : "Unable to refresh notifications.");
      });
    };
    const onReadStateChanged = () => {
      void refresh().catch(() => undefined);
    };
    socket.on("notification:new", onNewNotification);
    socket.on("connect", onConnect);
    window.addEventListener(NOTIFICATION_READ_STATE_CHANGED_EVENT, onReadStateChanged);
    const poller = window.setInterval(() => {
      if (!socket.connected) {
        void refresh().catch((requestError) => {
          setActionError(requestError instanceof Error ? requestError.message : "Unable to refresh notifications.");
        });
      }
    }, 60_000);
    return () => {
      window.clearInterval(poller);
      window.removeEventListener(NOTIFICATION_READ_STATE_CHANGED_EVENT, onReadStateChanged);
      socket.off("notification:new", onNewNotification);
      socket.off("connect", onConnect);
      releaseSharedSocket();
    };
  }, [page, readFilter, refresh, user]);

  function visit(notification: AppNotification) {
    setActionError("");
    if (!notification.isRead) {
      setResult((current) => {
        if (!current) return current;
        const nextNotifications = readFilter === "unread"
          ? current.notifications.filter((item) => item.id !== notification.id)
          : current.notifications.map((item) =>
              item.id === notification.id
                ? { ...item, isRead: true, readAt: item.readAt ?? new Date().toISOString() }
                : item
            );
        return {
          ...current,
          unreadCount: Math.max(0, current.unreadCount - 1),
          notifications: nextNotifications
        };
      });
      void markNotificationRead(notification.id)
        .then(() => {
          announceReadStateChanged();
        })
        .catch(() => {
          setActionError("Notification could not be marked as read.");
        });
    }
    router.push(safeLink(notification.link));
  }

  async function markAllRead() {
    if (busy) return;
    setBusy(true);
    setActionError("");
    try {
      const read = await markAllNotificationsRead();
      setResult((current) => current ? {
        ...current,
        unreadCount: read.unreadCount,
        notifications: readFilter === "unread"
          ? []
          : current.notifications.map((notification) => ({
              ...notification,
              isRead: true,
              readAt: notification.readAt ?? read.readAt
            }))
      } : current);
      announceReadStateChanged();
    } catch (requestError) {
      setActionError(requestError instanceof Error ? requestError.message : "Unable to mark notifications as read.");
    } finally {
      setBusy(false);
    }
  }

  if (sessionLoading || !user) {
    return (
      <main className={`commerce-page ${styles.page}`}>
        <section className={styles.shell}>
          <div className={styles.skeletonList} role="status" aria-label="Checking your session">
            <div className={styles.skeletonRow}>
              <div className={styles.skeletonIcon} />
              <div className={styles.skeletonCopy}>
                <div className={styles.skeletonLineWide} />
                <div className={styles.skeletonLineFull} />
                <div className={styles.skeletonLineShort} />
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  const backHref = user.role === "SUPER_ADMIN"
    ? "/admin/dashboard"
    : user.role === "RIDER"
      ? "/rider/dashboard"
      : user.role === "RESTAURANT_OWNER" || user.role === "RESTAURANT"
        ? "/restaurant/dashboard"
        : "/account";
  const backLabel = user.role === "CUSTOMER" ? "Back to account" : "Back to workspace";
  const unreadCount = result?.unreadCount ?? 0;

  return (
    <main className={`commerce-page ${styles.page}`}>
      {user.role === "CUSTOMER" && <Header />}
      <section className={styles.shell}>
        <div className={styles.topNav}>
          <Link className={styles.backLink} href={backHref}>
            <ArrowLeft size={15} aria-hidden="true" />
            <span>{backLabel}</span>
          </Link>
        </div>

        <header className={styles.headerCard}>
          <div className={styles.headingCopy}>
            <span className={styles.eyebrow}>
              <Bell size={13} aria-hidden="true" />
              Your BiteWay
            </span>
            <div className={styles.titleRow}>
              <h1>Notifications</h1>
              {unreadCount > 0 ? (
                <span className={styles.unreadPill}>
                  {unreadCount} unread
                </span>
              ) : (
                <span className={styles.unreadPillMuted}>
                  All caught up
                </span>
              )}
            </div>
            <p className={styles.subtitle}>
              {unreadCount > 0
                ? `You have ${unreadCount} unread update${unreadCount === 1 ? "" : "s"} across your orders and deliveries.`
                : "Order updates, rider arrivals, and payment confirmations appear here in real time."}
            </p>
          </div>
          <button
            type="button"
            className={styles.markAllBtn}
            disabled={busy || !unreadCount}
            onClick={() => void markAllRead()}
          >
            <CheckCheck size={16} aria-hidden="true" />
            <span>{busy ? "Marking..." : "Mark all as read"}</span>
          </button>
        </header>

        <div className={styles.controlsBar}>
          <div className={styles.filterTabs} role="tablist" aria-label="Filter notifications">
            {(
              [
                { id: "all", label: "All" },
                { id: "unread", label: "Unread" },
                { id: "read", label: "Read" }
              ] as const
            ).map((tab) => {
              const active = readFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`${styles.filterTab}${active ? ` ${styles.filterTabActive}` : ""}`}
                  onClick={() => {
                    setReadFilter(tab.id);
                    setPage(1);
                  }}
                >
                  <span>{tab.label}</span>
                  {tab.id === "unread" && unreadCount > 0 && (
                    <span className={styles.tabBadge}>{unreadCount}</span>
                  )}
                </button>
              );
            })}
          </div>

          {!loading && result && (
            <span className={styles.totalLabel}>
              {result.pagination.total} notification{result.pagination.total === 1 ? "" : "s"}
            </span>
          )}
        </div>

        {error && (
          <div className={styles.errorBanner} role="alert">
            <span className={styles.errorBannerLeft}>
              <AlertTriangle size={17} aria-hidden="true" />
              <span>{error}</span>
            </span>
            <button
              type="button"
              className={styles.retryBtn}
              onClick={() => {
                setError("");
                void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Unable to load notifications."));
              }}
            >
              Try again
            </button>
          </div>
        )}

        {actionError && !error && (
          <div className={styles.errorBanner} role="alert">
            <span className={styles.errorBannerLeft}>
              <AlertTriangle size={17} aria-hidden="true" />
              <span>{actionError}</span>
            </span>
            <button type="button" className={styles.retryBtn} onClick={() => setActionError("")}>
              Dismiss
            </button>
          </div>
        )}

        {loading && (
          <div className={styles.skeletonList} role="status" aria-label="Loading notification history">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className={styles.skeletonRow}>
                <div className={styles.skeletonIcon} />
                <div className={styles.skeletonCopy}>
                  <div className={styles.skeletonLineWide} />
                  <div className={styles.skeletonLineFull} />
                  <div className={styles.skeletonLineShort} />
                </div>
              </div>
            ))}
          </div>
        )}

        {!loading && !error && result?.notifications.length === 0 && (
          <div className={styles.emptyCard}>
            <div className={styles.emptyIcon}>
              <Bell size={24} aria-hidden="true" />
            </div>
            <h2>
              {readFilter === "unread"
                ? "No unread notifications"
                : readFilter === "read"
                  ? "No read notifications yet"
                  : "No notifications yet"}
            </h2>
            <p>
              {readFilter !== "all"
                ? "Switch back to All to see your complete notification history."
                : "When you place an order or get delivery updates, they’ll show up right here."}
            </p>
            {readFilter !== "all" ? (
              <button
                type="button"
                className={styles.emptyAction}
                onClick={() => {
                  setReadFilter("all");
                  setPage(1);
                }}
              >
                Show all notifications
              </button>
            ) : user.role === "CUSTOMER" ? (
              <Link href="/restaurants" className={styles.emptyAction}>
                Browse restaurants
              </Link>
            ) : null}
          </div>
        )}

        {!loading && !error && Boolean(result?.notifications.length) && (
          <div className={styles.list}>
            {result?.notifications.map((notification) => {
              const { Icon, toneClass } = renderNotificationVisual(notification.type);
              return (
                <button
                  type="button"
                  className={`${styles.row}${notification.isRead ? "" : ` ${styles.rowUnread}`}`}
                  key={notification.id}
                  onClick={() => visit(notification)}
                >
                  <span className={`${styles.iconBox} ${toneClass}`} aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <span className={styles.rowBody}>
                    <span className={styles.rowTop}>
                      <strong className={styles.rowTitle}>{notification.title}</strong>
                      {!notification.isRead && <span className={styles.newBadge}>New</span>}
                    </span>
                    <p className={styles.rowMessage}>{notification.message}</p>
                    <span className={styles.rowMeta}>
                      <time className={styles.rowTime} dateTime={notification.createdAt}>
                        <Clock size={12} aria-hidden="true" />
                        <span>{formattedDate(notification.createdAt)}</span>
                      </time>
                    </span>
                  </span>
                  <ChevronRight size={18} className={styles.rowChevron} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        )}

        {result && result.pagination.totalPages > 1 && (
          <nav className={styles.pagination} aria-label="Notification pages">
            <button
              type="button"
              className={styles.pageBtn}
              disabled={!result.pagination.hasPreviousPage}
              onClick={() => setPage((current) => current - 1)}
            >
              Previous
            </button>
            <span className={styles.pageText}>
              Page {result.pagination.page} of {result.pagination.totalPages}
            </span>
            <button
              type="button"
              className={styles.pageBtn}
              disabled={!result.pagination.hasNextPage}
              onClick={() => setPage((current) => current + 1)}
            >
              Next
            </button>
          </nav>
        )}
      </section>
    </main>
  );
}
