"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { LiveChatWorkspace } from "@/components/chat/LiveChatWorkspace";
import {
  BITEWAY_CLOSE_CHAT_EVENT,
  BITEWAY_OPEN_CHAT_EVENT,
  BITEWAY_PENDING_CHAT_STORAGE_KEY,
  type OpenLiveChatPayload
} from "@/services/floatingDockEvents";
import { prefetchMyConversations, type ChatChannelType } from "@/services/chatService";
import "./floating-chat-dock.css";

function headerTitleForChannel(channelType?: ChatChannelType): { title: string; subtitle: string } {
  switch (channelType) {
    case "CUSTOMER_RIDER":
      return { title: "Rider Chat", subtitle: "Live order messages with courier" };
    case "CUSTOMER_SUPPORT":
    case "RIDER_SUPPORT":
    case "RESTAURANT_SUPPORT":
      return { title: "Support Chat", subtitle: "Real-time BiteWay Support" };
    case "CUSTOMER_RESTAURANT":
      return { title: "Restaurant Chat", subtitle: "Message restaurant about your order" };
    case "RIDER_RESTAURANT":
      return { title: "Rider ↔ Restaurant", subtitle: "Pickup coordination chat" };
    default:
      return { title: "Live Chat", subtitle: "Rider, Restaurant & Support messages" };
  }
}

export function FloatingLiveChatWidget() {
  const pathname = usePathname();
  const { user } = useAuth();
  const drawerRef = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!user || user.role === "SUPER_ADMIN" || user.role === "ADMIN") return;
    if (pathname?.startsWith("/login") || pathname?.startsWith("/register") || pathname?.startsWith("/chat")) return;
    prefetchMyConversations(user.id);
  }, [pathname, user]);
  const [requestToken, setRequestToken] = useState(0);
  const [initialConversationId, setInitialConversationId] = useState<string | undefined>(undefined);
  const [autoOpenParams, setAutoOpenParams] = useState<{
    channelType: ChatChannelType;
    orderId?: string;
    deliveryId?: string;
    restaurantId?: string;
    targetUserId?: string;
    subject?: string;
  } | null>(null);

  useEffect(() => {
    const applyPayload = (payload: OpenLiveChatPayload = {}) => {
      setInitialConversationId(payload.conversationId || undefined);
      if (payload.channelType) {
        setAutoOpenParams({
          channelType: payload.channelType,
          orderId: payload.orderId,
          deliveryId: payload.deliveryId,
          restaurantId: payload.restaurantId,
          targetUserId: payload.targetUserId,
          subject: payload.subject
        });
      } else {
        setAutoOpenParams(null);
      }
      setRequestToken((t) => t + 1);
      setOpen(true);
    };

    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<OpenLiveChatPayload>).detail ?? {};
      applyPayload(detail);
    };
    const onClose = () => setOpen(false);

    window.addEventListener(BITEWAY_OPEN_CHAT_EVENT, onOpen);
    window.addEventListener(BITEWAY_CLOSE_CHAT_EVENT, onClose);

    try {
      const raw = window.sessionStorage.getItem(BITEWAY_PENDING_CHAT_STORAGE_KEY);
      if (raw) {
        window.sessionStorage.removeItem(BITEWAY_PENDING_CHAT_STORAGE_KEY);
        const parsed = JSON.parse(raw) as OpenLiveChatPayload;
        applyPayload(parsed);
      }
    } catch {
      // Ignore storage parsing errors
    }

    return () => {
      window.removeEventListener(BITEWAY_OPEN_CHAT_EVENT, onOpen);
      window.removeEventListener(BITEWAY_CLOSE_CHAT_EVENT, onClose);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onOutsidePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !drawerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onOutsidePointerDown);
    return () => document.removeEventListener("pointerdown", onOutsidePointerDown);
  }, [open]);

  if (!open || pathname?.startsWith("/admin/support") || pathname?.startsWith("/chat")) return null;

  const heading = headerTitleForChannel(autoOpenParams?.channelType);

  return (
    <aside
      ref={drawerRef}
      className="bw-livechat-drawer"
      role="dialog"
      aria-label={heading.title}
    >
      <header className="bw-livechat-header">
        <div>
          <strong>{heading.title}</strong>
          <small>{heading.subtitle}</small>
        </div>
        <button
          type="button"
          className="bw-livechat-close"
          aria-label="Close Live Chat"
          onClick={() => setOpen(false)}
        >
          ✕
        </button>
      </header>
      <div className="bw-livechat-body">
        {!user ? (
          <div className="bw-livechat-login-box">
            <p>Sign in to view or start your Rider, Restaurant, and Support chats.</p>
            <Link
              className="commerce-action"
              href={`/login?next=${encodeURIComponent(pathname || "/")}`}
              onClick={() => setOpen(false)}
            >
              Sign in
            </Link>
          </div>
        ) : (
          <LiveChatWorkspace
            compact
            initialConversationId={initialConversationId}
            autoOpenParams={autoOpenParams}
            openRequestToken={requestToken}
          />
        )}
      </div>
    </aside>
  );
}
