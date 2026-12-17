"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { Header } from "@/components/layout/Header";
import { useAuth } from "@/components/auth/AuthProvider";
import { apiBaseUrl } from "@/services/apiClient";
import { NOTIFICATION_READ_STATE_CHANGED_EVENT, rememberNotificationEvent } from "@/services/notificationService";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead
} from "@/services/notificationService";
import type { AppNotification, NotificationPage } from "@/services/notificationService";

function formattedDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString();
}

function safeLink(value: string) {
  return value.startsWith("/") && !value.startsWith("//") ? value : "/notifications";
}

function announceReadStateChanged() {
  window.dispatchEvent(new Event(NOTIFICATION_READ_STATE_CHANGED_EVENT));
}

export default function NotificationsPage() {
  const router = useRouter();
  const { user, loading: sessionLoading } = useAuth();
  const [result, setResult] = useState<NotificationPage | null>(null);
  const [page, setPage] = useState(1);
  const [readFilter, setReadFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
      router.replace("/login");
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
    const socket = io(apiBaseUrl, {
      withCredentials: true,
      transports: ["websocket", "polling"],
      reconnection: true
    });
    socket.on("notification:new", (notification: AppNotification) => {
      if (page !== 1 || readFilter === "read" || !notification || typeof notification.id !== "string" ||
        !rememberNotificationEvent(recentNotificationIds.current, notification.id)) return;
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
    });
    socket.on("connect", () => void refresh().catch((requestError) => {
      setError(requestError instanceof Error ? requestError.message : "Unable to refresh notifications.");
    }));
    const poller = window.setInterval(() => {
      if (!socket.connected) void refresh().catch((requestError) => {
        setError(requestError instanceof Error ? requestError.message : "Unable to refresh notifications.");
      });
    }, 60_000);
    return () => {
      window.clearInterval(poller);
      socket.disconnect();
    };
  }, [page, readFilter, refresh, user]);

  async function visit(notification: AppNotification) {
    setError("");
    setBusy(true);
    try {
      if (!notification.isRead) {
        const response = await markNotificationRead(notification.id);
        setResult((current) => current ? {
          ...current,
          unreadCount: response.unreadCount,
          notifications: current.notifications.map((item) => item.id === notification.id ? response.data : item)
        } : current);
        announceReadStateChanged();
      }
      router.push(safeLink(notification.link));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to open this notification.");
    } finally {
      setBusy(false);
    }
  }

  async function markAllRead() {
    setBusy(true);
    setError("");
    try {
      const read = await markAllNotificationsRead();
      setResult((current) => current ? {
        ...current,
        unreadCount: read.unreadCount,
        notifications: current.notifications.map((notification) => ({
          ...notification,
          isRead: true,
          readAt: notification.readAt ?? read.readAt
        }))
      } : current);
      announceReadStateChanged();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to mark notifications as read.");
    } finally {
      setBusy(false);
    }
  }

  if (sessionLoading || !user) return <main className="commerce-page"><section className="notification-center"><p role="status">Checking your session…</p></section></main>;
  const backHref = user.role === "SUPER_ADMIN" ? "/admin/dashboard" : user.role === "RIDER" ? "/rider/dashboard" : user.role === "RESTAURANT_OWNER" || user.role === "RESTAURANT" ? "/restaurant/dashboard" : "/account";
  const backLabel = user.role === "CUSTOMER" ? "Back to account" : "Back to workspace";
  return <main className="commerce-page">
    {user.role === "CUSTOMER" && <Header />}
    <section className="notification-center">
      <Link className="commerce-back" href={backHref}>← {backLabel}</Link>
      <div className="notification-center-heading">
        <div><span className="commerce-eyebrow">YOUR BITEWAY</span><h1>Notifications</h1><p>{result?.unreadCount ? `${result.unreadCount} unread notification${result.unreadCount === 1 ? "" : "s"}` : "You’re all caught up."}</p></div>
        <button type="button" disabled={busy || !result?.unreadCount} onClick={() => void markAllRead()}>Mark all as read</button>
      </div>
      <label className="notification-filter">Show
        <select value={readFilter} onChange={(event) => { setReadFilter(event.target.value); setPage(1); }}>
          <option value="all">All notifications</option><option value="unread">Unread</option><option value="read">Read</option>
        </select>
      </label>
      {error && <p className="notification-center-state notification-error" role="alert">{error}<button type="button" onClick={() => void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Unable to load notifications."))}>Try again</button></p>}
      {loading && <p className="notification-center-state" role="status">Loading notification history…</p>}
      {!loading && !error && result?.notifications.length === 0 && <p className="notification-center-state">No notifications to show.</p>}
      {!loading && !error && Boolean(result?.notifications.length) && <div className="notification-center-list">
        {result?.notifications.map((notification) => <button
          type="button"
          className={`notification-center-row${notification.isRead ? "" : " unread"}`}
          key={notification.id}
          disabled={busy}
          onClick={() => void visit(notification)}
        >
          <span />
          <span><strong>{notification.title}</strong><p>{notification.message}</p><time>{formattedDate(notification.createdAt)}</time></span>
        </button>)}
      </div>}
      {result && result.pagination.totalPages > 1 && <nav className="notification-pagination" aria-label="Notification pages">
        <button type="button" disabled={!result.pagination.hasPreviousPage} onClick={() => setPage((current) => current - 1)}>Previous</button>
        <span>Page {result.pagination.page} of {result.pagination.totalPages}</span>
        <button type="button" disabled={!result.pagination.hasNextPage} onClick={() => setPage((current) => current + 1)}>Next</button>
      </nav>}
    </section>
  </main>;
}
