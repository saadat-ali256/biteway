"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { CommunityShell } from "@/components/community/CommunityShell";
import {
  getCommunityNotifications,
  markAllCommunityNotificationsRead,
  markCommunityNotificationRead
} from "@/services/communityService";
import type { CommunityNotificationItem } from "@/types/community";

export default function CommunityNotificationsPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [items, setItems] = useState<CommunityNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const res = await getCommunityNotifications({ page: 1, limit: 30, unreadOnly }, signal);
      if (!signal?.aborted) {
        setItems(res.notifications);
        setUnreadCount(res.unreadCount);
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Unable to load notifications.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [unreadOnly]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace(`/login?next=${encodeURIComponent("/community/notifications")}`);
      return;
    }
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [authLoading, user, load, router]);

  async function handleRead(item: CommunityNotificationItem) {
    if (!item.isRead) {
      try {
        const res = await markCommunityNotificationRead(item.id);
        setUnreadCount(res.unreadCount);
        setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)));
      } catch {
        // ignored
      }
    }
    const safe = item.link.startsWith("/") && !item.link.startsWith("//") ? item.link : "/community";
    router.push(safe);
  }

  async function handleMarkAllRead() {
    setBusy(true);
    try {
      await markAllCommunityNotificationsRead();
      setUnreadCount(0);
      setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
    } finally {
      setBusy(false);
    }
  }

  return (
    <CommunityShell>
      <section className="community-card csp-inline-90441d48fe4b" >
        <div className="csp-inline-35f6cb0311cd">
          <div>
            <span className="csp-inline-48b599fd7256">COMMUNITY ACTIVITY</span>
            <h1 className="csp-inline-0d815e064d2e">
              Notifications {unreadCount > 0 ? `(${unreadCount} unread)` : ""}
            </h1>
          </div>
          <div className="csp-inline-22e013774335">
            <button
              type="button"
              className={unreadOnly ? "community-btn-primary" : "community-btn-secondary"}
              onClick={() => setUnreadOnly((v) => !v)}
            >
              {unreadOnly ? "Showing unread" : "Unread only"}
            </button>
            {unreadCount > 0 && (
              <button type="button" className="community-btn-secondary" disabled={busy} onClick={() => void handleMarkAllRead()}>
                <CheckCheck size={15} /> Mark all read
              </button>
            )}
          </div>
        </div>
      </section>

      {error && <div className="community-card" role="alert">{error}</div>}
      {loading && <div className="community-card"><div className="community-skeleton csp-inline-05376cea89e6"  /></div>}

      {!loading && !error && items.length === 0 && (
        <div className="community-card csp-inline-a9282fe37563" >
          <Bell size={28} color="#13b8ac" />
          <strong className="csp-inline-d4f30425a187">You are all caught up</strong>
          <p className="csp-inline-d5041c2380fb">
            Likes, comments, replies, new followers, and community updates will appear here.
          </p>
          <Link href="/community" className="community-btn-primary">Back to feed</Link>
        </div>
      )}

      {!loading && items.length > 0 && (
        <div className="csp-inline-bb1badad51b4">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`community-card community-notification-card${item.isRead ? "" : " is-unread"}`}
              onClick={() => void handleRead(item)}
            >
              <div className="csp-inline-a32823d65a41">
                <div className="csp-inline-d2084bedb355">
                  {!item.isRead && <span className="csp-inline-ba552137ad73" />}
                  <strong className="csp-inline-7fced492d671">{item.title}</strong>
                </div>
                <span className="csp-inline-9a57bf0acea6">{item.message}</span>
                <small className="csp-inline-cd7646a033af">{new Date(item.createdAt).toLocaleString()}</small>
              </div>
              <span className="csp-inline-4a6ee0a0a2fb">{item.isRead ? "Read" : "New"}</span>
            </button>
          ))}
        </div>
      )}
    </CommunityShell>
  );
}
