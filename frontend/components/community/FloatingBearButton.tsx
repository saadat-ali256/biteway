"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";
import {
  COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT,
  COMMUNITY_NOTIFICATION_RECEIVED_EVENT,
  getUnreadCommunityNotificationCount
} from "@/services/communityService";
import "./community.css";

export function FloatingBearButton() {
  const pathname = usePathname();
  const { user, loading } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);

  const isHomePage = pathname === "/";

  const refreshUnread = useCallback(async (signal?: AbortSignal) => {
    if (!user) {
      setUnreadCount(0);
      return;
    }
    try {
      const count = await getUnreadCommunityNotificationCount(signal);
      if (!signal?.aborted) setUnreadCount(count);
    } catch {
      // Ignore transient errors on floating button badge
    }
  }, [user]);

  useEffect(() => {
    if (loading || !user || !isHomePage) {
      if (!user || !isHomePage) setUnreadCount(0);
      return;
    }
    const controller = new AbortController();
    void refreshUnread(controller.signal);

    const socket = acquireSharedSocket();

    const onCommunityNotif = () => {
      setUnreadCount((prev) => prev + 1);
      window.dispatchEvent(new Event(COMMUNITY_NOTIFICATION_RECEIVED_EVENT));
    };
    socket.on("community:notification:new", onCommunityNotif);

    const onCountChanged = () => void refreshUnread();
    window.addEventListener(COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT, onCountChanged);

    return () => {
      controller.abort();
      window.removeEventListener(COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT, onCountChanged);
      socket.off("community:notification:new", onCommunityNotif);
      releaseSharedSocket();
    };
  }, [loading, user, isHomePage, refreshUnread]);

  if (!isHomePage) return null;

  return (
    <Link
      href="/community"
      className="bw-bear-fab bw-float-bear"
      aria-label="Open BiteWay Community"
      title="Open BiteWay Community"
    >
      <span className="bw-bear-fab-ring" aria-hidden="true" />
      <span className="bw-bear-fab-avatar">
        <Image
          src="/images/biteway-login-bear.png"
          alt=""
          width={48}
          height={48}
          className="bw-bear-fab-image"
          unoptimized
          priority={false}
        />
      </span>
      <span className="bw-bear-fab-tooltip" aria-hidden="true">Community</span>
      {user && unreadCount > 0 && (
        <span className="bw-bear-fab-badge" aria-label={`${unreadCount} unread community notifications`}>
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      )}
    </Link>
  );
}
