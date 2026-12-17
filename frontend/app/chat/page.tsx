"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  BITEWAY_PENDING_CHAT_STORAGE_KEY,
  openLiveChatBox
} from "@/services/floatingDockEvents";
import type { ChatChannelType } from "@/services/chatService";

export default function ChatRedirectPage() {
  const router = useRouter();
  const { user, loading } = useAuth();

  useEffect(() => {
    if (loading) return;

    const params = new URLSearchParams(window.location.search);
    const conversationId = (params.get("conversationId") ?? "").trim() || undefined;
    const channelType = ((params.get("channelType") ?? "").trim() || undefined) as ChatChannelType | undefined;
    const orderId = (params.get("orderId") ?? "").trim() || undefined;
    const deliveryId = (params.get("deliveryId") ?? "").trim() || undefined;
    const restaurantId = (params.get("restaurantId") ?? "").trim() || undefined;
    const targetUserId = (params.get("targetUserId") ?? "").trim() || undefined;
    const subject = (params.get("subject") ?? "").trim() || undefined;

    if (user?.role === "SUPER_ADMIN" || user?.role === "ADMIN") {
      router.replace("/admin/support");
      return;
    }

    const payload = { conversationId, channelType, orderId, deliveryId, restaurantId, targetUserId, subject };
    try {
      window.sessionStorage.setItem(BITEWAY_PENDING_CHAT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }

    const targetPath =
      user?.role === "RIDER"
        ? "/rider/dashboard/active-order"
        : user?.role === "RESTAURANT_OWNER"
          ? "/restaurant/dashboard"
          : user
            ? "/orders"
            : "/";

    openLiveChatBox(payload);
    router.replace(targetPath);
  }, [loading, router, user]);

  return null;
}
