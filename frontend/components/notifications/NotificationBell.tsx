"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";
import {
  NOTIFICATION_READ_STATE_CHANGED_EVENT,
  NOTIFICATION_RECEIVED_EVENT,
  NOTIFICATION_SOCKET_CONNECTED_EVENT,
  NOTIFICATION_SOCKET_DISCONNECTED_EVENT,
  RIDER_CUSTOMER_LOCATION_CLEARED_EVENT,
  rememberNotificationEvent
} from "@/services/notificationService";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead
} from "@/services/notificationService";
import type { AppNotification } from "@/services/notificationService";
import "./notifications.css";

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString();
}

function safeLink(value: string) {
  return value.startsWith("/") && !value.startsWith("//") ? value : "/notifications";
}

const BELL_CACHE_TTL_MS = 15_000;
let cachedBellSnapshot: {
  userId: string;
  notifications: AppNotification[];
  unreadCount: number;
  cachedAt: number;
} | null = null;

export function NotificationBell() {
  const router = useRouter();
  const { user } = useAuth();
  const panelRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLElement>(null);
  const recentNotificationIds = useRef(new Set<string>());
  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    user && cachedBellSnapshot?.userId === user.id ? cachedBellSnapshot.notifications : []
  );
  const [unreadCount, setUnreadCount] = useState(() =>
    user && cachedBellSnapshot?.userId === user.id ? cachedBellSnapshot.unreadCount : 0
  );
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [browserPermission, setBrowserPermission] = useState<"default" | "granted" | "denied" | "unsupported">("unsupported");

  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setBrowserPermission(Notification.permission);
    }
  }, []);

  const requestBrowserAlerts = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const result = await Notification.requestPermission();
      setBrowserPermission(result);
    } catch {
      // ignore permission prompt error
    }
  };

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const result = await listNotifications({ page: 1, limit: 6 }, signal);
    if (signal?.aborted) return;
    result.notifications.forEach((notification) => {
      rememberNotificationEvent(recentNotificationIds.current, notification.id);
    });
    setNotifications(result.notifications);
    setUnreadCount(result.unreadCount);
    if (user?.id) {
      cachedBellSnapshot = {
        userId: user.id,
        notifications: result.notifications,
        unreadCount: result.unreadCount,
        cachedAt: Date.now()
      };
    }
  }, [user?.id]);

  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setUnreadCount(0);
      recentNotificationIds.current.clear();
      cachedBellSnapshot = null;
      return;
    }
    recentNotificationIds.current.clear();
    const controller = new AbortController();
    const hasFreshCache =
      cachedBellSnapshot &&
      cachedBellSnapshot.userId === user.id &&
      Date.now() - cachedBellSnapshot.cachedAt < BELL_CACHE_TTL_MS;
    if (hasFreshCache) {
      setNotifications(cachedBellSnapshot!.notifications);
      setUnreadCount(cachedBellSnapshot!.unreadCount);
    } else {
      void refresh(controller.signal).catch((requestError) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load notifications.");
        }
      });
    }
    const socket = acquireSharedSocket();
    const onNewNotification = (notification: AppNotification) => {
      if (!notification || typeof notification.id !== "string" || typeof notification.title !== "string" ||
        !rememberNotificationEvent(recentNotificationIds.current, notification.id)) return;
      setNotifications((current) => {
        const next = [notification, ...current.filter((item) => item.id !== notification.id)].slice(0, 6);
        if (user?.id) {
          cachedBellSnapshot = {
            userId: user.id,
            notifications: next,
            unreadCount: (cachedBellSnapshot?.userId === user.id ? cachedBellSnapshot.unreadCount : unreadCount) + (notification.isRead ? 0 : 1),
            cachedAt: Date.now()
          };
        }
        return next;
      });
      setUnreadCount((current) => current + (notification.isRead ? 0 : 1));
      window.dispatchEvent(new CustomEvent(NOTIFICATION_RECEIVED_EVENT, { detail: notification }));
      if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
        try {
          const browserNote = new Notification(notification.title, {
            body: notification.message,
            icon: "/icon.png"
          });
          browserNote.onclick = () => {
            window.focus();
            if (notification.link) {
              router.push(safeLink(notification.link));
            }
            browserNote.close();
          };
        } catch {
          // ignore browser notification restriction
        }
      }
      setError("");
    };
    const onConnect = () => {
      window.dispatchEvent(new Event(NOTIFICATION_SOCKET_CONNECTED_EVENT));
      void refresh().catch((requestError) => {
        setError(requestError instanceof Error ? requestError.message : "Unable to refresh notifications.");
      });
    };
    const onDisconnect = () => {
      window.dispatchEvent(new Event(NOTIFICATION_SOCKET_DISCONNECTED_EVENT));
    };
    const onCustomerLocCleared = (update: unknown) => {
      if (typeof update !== "object" || update === null ||
        typeof (update as { orderId?: unknown }).orderId !== "string" ||
        typeof (update as { updatedAt?: unknown }).updatedAt !== "string") return;
      window.dispatchEvent(new CustomEvent(RIDER_CUSTOMER_LOCATION_CLEARED_EVENT, { detail: update }));
    };
    socket.on("notification:new", onNewNotification);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("rider:customer-location-cleared", onCustomerLocCleared);
    const refreshReadState = () => void refresh().catch((requestError) => {
      setError(requestError instanceof Error ? requestError.message : "Unable to refresh notifications.");
    });
    window.addEventListener(NOTIFICATION_READ_STATE_CHANGED_EVENT, refreshReadState);
    const poller = window.setInterval(() => {
      if (!socket.connected) {
        void refresh().catch((requestError) => {
          setError(requestError instanceof Error ? requestError.message : "Unable to refresh notifications.");
        });
      }
    }, 60_000);
    return () => {
      controller.abort();
      window.clearInterval(poller);
      window.removeEventListener(NOTIFICATION_READ_STATE_CHANGED_EVENT, refreshReadState);
      socket.off("notification:new", onNewNotification);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("rider:customer-location-cleared", onCustomerLocCleared);
      releaseSharedSocket();
    };
  }, [refresh, user]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        !panelRef.current?.contains(event.target) &&
        !popoverRef.current?.contains(event.target)
      ) setOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("keydown", closeEscape);
    };
  }, [open]);

  async function visit(notification: AppNotification) {
    setError("");
    if (!notification.isRead) {
      setUnreadCount((current) => Math.max(0, current - 1));
      setNotifications((current) => {
        const next = current.map((item) => item.id === notification.id ? { ...item, isRead: true } : item);
        if (user?.id && cachedBellSnapshot?.userId === user.id) {
          cachedBellSnapshot = {
            ...cachedBellSnapshot,
            notifications: next,
            unreadCount: Math.max(0, cachedBellSnapshot.unreadCount - 1),
            cachedAt: Date.now()
          };
        }
        return next;
      });
      void markNotificationRead(notification.id).catch(() => undefined);
    }
    setOpen(false);
    router.push(safeLink(notification.link));
  }

  async function markAllRead() {
    setBusy(true);
    setError("");
    try {
      const result = await markAllNotificationsRead();
      setUnreadCount(result.unreadCount);
      setNotifications((current) => {
        const next = current.map((item) => ({ ...item, isRead: true, readAt: item.readAt ?? result.readAt }));
        if (user?.id) {
          cachedBellSnapshot = {
            userId: user.id,
            notifications: next,
            unreadCount: result.unreadCount,
            cachedAt: Date.now()
          };
        }
        return next;
      });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to mark notifications as read.");
    } finally {
      setBusy(false);
    }
  }

  async function showPanel() {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (!nextOpen) return;
    if (notifications.length === 0) setLoading(true);
    setError("");
    try { await refresh(); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Unable to load notifications."); }
    finally { setLoading(false); }
  }

  if (!user) return null;
  return <div className="notification-bell" ref={panelRef}>
    <button className="notification-bell-trigger" type="button" aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`} aria-expanded={open} onClick={() => void showPanel()}>
      <Bell size={19} strokeWidth={2} aria-hidden="true" />
      {unreadCount > 0 && <span className="notification-unread-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>}
    </button>
    {open && typeof document !== "undefined" && createPortal(<section ref={popoverRef} className="notification-popover" aria-label="Recent notifications">
      <header><div><strong>Notifications</strong><small>{unreadCount ? `${unreadCount} unread` : "You're all caught up"}</small></div>
        <div className="notification-popover-actions">
          {browserPermission === "default" && (
            <button type="button" onClick={() => void requestBrowserAlerts()}>Enable alerts</button>
          )}
          {unreadCount > 0 && <button type="button" disabled={busy} onClick={() => void markAllRead()}>Mark all read</button>}
        </div>
      </header>
      {error && <p className="notification-inline-error" role="alert">{error}</p>}
      {loading && <p className="notification-state" role="status">Loading notifications…</p>}
      {!loading && !error && notifications.length === 0 && <p className="notification-state">No notifications yet.</p>}
      {!loading && <div className="notification-list">{notifications.map((notification) => <button
        className={`notification-item${notification.isRead ? "" : " unread"}`}
        type="button"
        key={notification.id}
        disabled={busy}
        onClick={() => void visit(notification)}
      >
        <span className="notification-item-dot" />
        <span className="notification-item-copy"><strong>{notification.title}</strong><span>{notification.message}</span><time>{dateLabel(notification.createdAt)}</time></span>
      </button>)}</div>}
      <Link href="/notifications" className="notification-view-all" onClick={() => setOpen(false)}>View notification center</Link>
    </section>, document.body)}
  </div>;
}
