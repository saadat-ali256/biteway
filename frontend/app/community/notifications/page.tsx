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
      <section className="community-card" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
          <div>
            <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: "1.4px", color: "#087f78" }}>COMMUNITY ACTIVITY</span>
            <h1 style={{ margin: "4px 0 0", fontSize: 22, fontWeight: 800 }}>
              Notifications {unreadCount > 0 ? `(${unreadCount} unread)` : ""}
            </h1>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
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
      {loading && <div className="community-card"><div className="community-skeleton" style={{ height: 180 }} /></div>}

      {!loading && !error && items.length === 0 && (
        <div className="community-card" style={{ textAlign: "center", padding: 36, display: "grid", gap: 10, justifyItems: "center" }}>
          <Bell size={28} color="#13b8ac" />
          <strong style={{ fontSize: 16 }}>You are all caught up</strong>
          <p style={{ margin: 0, fontSize: 13, color: "var(--bw-muted)" }}>
            Likes, comments, replies, new followers, and community updates will appear here.
          </p>
          <Link href="/community" className="community-btn-primary">Back to feed</Link>
        </div>
      )}

      {!loading && items.length > 0 && (
        <div style={{ display: "grid", gap: 10 }}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="community-card"
              onClick={() => void handleRead(item)}
              style={{
                textAlign: "left",
                cursor: "pointer",
                borderColor: item.isRead ? "var(--bw-border)" : "#a9e3dd",
                background: item.isRead ? "#ffffff" : "#f2fbfa",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12
              }}
            >
              <div style={{ display: "grid", gap: 4 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {!item.isRead && <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#13b8ac" }} />}
                  <strong style={{ fontSize: 14 }}>{item.title}</strong>
                </div>
                <span style={{ fontSize: 13, color: "var(--bw-muted)" }}>{item.message}</span>
                <small style={{ fontSize: 11, color: "var(--bw-muted)" }}>{new Date(item.createdAt).toLocaleString()}</small>
              </div>
              <span style={{ fontSize: 11, fontWeight: 700, color: "#087f78" }}>{item.isRead ? "Read" : "New"}</span>
            </button>
          ))}
        </div>
      )}
    </CommunityShell>
  );
}
