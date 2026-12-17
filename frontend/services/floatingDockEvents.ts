import type { ChatChannelType } from "@/services/chatService";

export const BITEWAY_OPEN_CHAT_EVENT = "biteway:open-live-chat";
export const BITEWAY_CLOSE_CHAT_EVENT = "biteway:close-live-chat";
export const BITEWAY_OPEN_AI_EVENT = "biteway:open-food-ai";
export const BITEWAY_CLOSE_AI_EVENT = "biteway:close-food-ai";
export const BITEWAY_PENDING_CHAT_STORAGE_KEY = "biteway_pending_live_chat_v1";

export interface OpenLiveChatPayload {
  conversationId?: string;
  channelType?: ChatChannelType;
  orderId?: string;
  deliveryId?: string;
  restaurantId?: string;
  targetUserId?: string;
  subject?: string;
}

export function openLiveChatBox(payload: OpenLiveChatPayload = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(BITEWAY_CLOSE_AI_EVENT));
  window.dispatchEvent(new CustomEvent<OpenLiveChatPayload>(BITEWAY_OPEN_CHAT_EVENT, { detail: payload }));
}

export function closeLiveChatBox(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(BITEWAY_CLOSE_CHAT_EVENT));
}

export function openFoodAiBox(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(BITEWAY_CLOSE_CHAT_EVENT));
  window.dispatchEvent(new CustomEvent(BITEWAY_OPEN_AI_EVENT));
}

export function closeFoodAiBox(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(BITEWAY_CLOSE_AI_EVENT));
}
