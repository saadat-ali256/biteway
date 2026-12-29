"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Header } from "@/components/layout/Header";
import { useAuth } from "@/components/auth/AuthProvider";
import { LiveChatWorkspace } from "@/components/chat/LiveChatWorkspace";
import type { ChatChannelType } from "@/services/chatService";

export default function ChatInboxPage() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const [initialConversationId, setInitialConversationId] = useState<string | undefined>(undefined);
  const [openRequestToken, setOpenRequestToken] = useState(0);
  const [autoOpenParams, setAutoOpenParams] = useState<{
    channelType: ChatChannelType;
    orderId?: string;
    deliveryId?: string;
    restaurantId?: string;
    targetUserId?: string;
    subject?: string;
  } | null>(null);

  useEffect(() => {
    if (user?.role === "SUPER_ADMIN" || user?.role === "ADMIN") {
      router.replace("/admin/support");
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const conversationId = (params.get("conversationId") ?? "").trim() || undefined;
    const channelType = ((params.get("channelType") ?? "").trim() || undefined) as ChatChannelType | undefined;
    const orderId = (params.get("orderId") ?? "").trim() || undefined;
    const deliveryId = (params.get("deliveryId") ?? "").trim() || undefined;
    const restaurantId = (params.get("restaurantId") ?? "").trim() || undefined;
    const targetUserId = (params.get("targetUserId") ?? "").trim() || undefined;
    const subject = (params.get("subject") ?? "").trim() || undefined;
    setInitialConversationId(conversationId);
    setAutoOpenParams(
      channelType
        ? { channelType, orderId, deliveryId, restaurantId, targetUserId, subject }
        : null
    );
    if (channelType || conversationId) {
      setOpenRequestToken((t) => t + 1);
    }
  }, [router, user?.role]);

  return (
    <main className="tracking-page">
      <Header />
      <section className="tracking-shell">
        <div className="tracking-content">
          {!loading && !user ? (
            <div className="bw-livechat-login-box">
              <p>Sign in to open your Live Chat inbox.</p>
              <Link className="commerce-action" href="/login?next=/chat">
                Sign in
              </Link>
            </div>
          ) : (
            <LiveChatWorkspace
              initialConversationId={initialConversationId}
              autoOpenParams={autoOpenParams}
              openRequestToken={openRequestToken}
            />
          )}
        </div>
      </section>
    </main>
  );
}
