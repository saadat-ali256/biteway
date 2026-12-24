import { apiClient, ApiError, resolveApiUrl } from "@/services/apiClient";
import type { PaginationMetadata } from "@/types/api";

export type ChatChannelType =
  | "CUSTOMER_RESTAURANT"
  | "CUSTOMER_RIDER"
  | "RIDER_RESTAURANT"
  | "CUSTOMER_SUPPORT"
  | "RESTAURANT_SUPPORT"
  | "RIDER_SUPPORT"
  | "ADMIN_DIRECT";

export interface ChatParticipant {
  userId: string;
  role: string;
  displayName: string;
  isSelf: boolean;
  online: boolean;
  lastSeenAt: string | null;
  lastReadAt: string | null;
  lastDeliveredAt: string | null;
}

export interface ChatConversationSummary {
  id: string;
  channelType: ChatChannelType;
  status: "OPEN" | "CLOSED";
  subject: string;
  supportCategory: string;
  orderId: string | null;
  orderReference: string | null;
  deliveryId: string | null;
  restaurantId: string | null;
  assignedAdminId: string | null;
  participants: ChatParticipant[];
  lastMessageText: string;
  lastMessageSenderId: string | null;
  lastMessageAt: string;
  unreadCount: number;
  reportsCount: number;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageAttachment {
  attachmentId: string;
  originalName: string;
  mimeType: string;
  size: number;
  url: string;
}

export interface ChatMessageItem {
  id: string;
  conversationId: string;
  senderId: string;
  senderRole: string;
  senderName: string;
  clientMessageId: string | null;
  body: string;
  attachment: ChatMessageAttachment | null;
  deliveredTo: Array<{ userId: string; at: string }>;
  readBy: Array<{ userId: string; at: string }>;
  isReported: boolean;
  isHiddenByModeration: boolean;
  createdAt: string;
}

export interface ChatReportItem {
  id: string;
  conversationId: string;
  messageId: string | null;
  messagePreview: string | null;
  messageHidden: boolean;
  reporterId: string;
  reporterRole: string;
  reportedUserId: string | null;
  reason: string;
  details: string;
  status: "PENDING" | "REVIEWED" | "ACTION_TAKEN" | "DISMISSED";
  resolutionNote: string;
  reviewedAt: string | null;
  createdAt: string;
}

export interface AdminSupportInboxResponse {
  conversations: ChatConversationSummary[];
  stats: {
    openCount: number;
    closedCount: number;
    unassignedCount: number;
    pendingReportsCount: number;
  };
  admins: Array<{ id: string; name: string; role: string }>;
  pagination: PaginationMetadata;
}

export async function createOrOpenConversation(input: {
  channelType: ChatChannelType;
  orderId?: string;
  deliveryId?: string;
  restaurantId?: string;
  targetUserId?: string;
  subject?: string;
  supportCategory?: "ORDER" | "PAYMENT" | "REFUND" | "DELIVERY" | "ACCOUNT" | "GENERAL";
}): Promise<ChatConversationSummary> {
  const res = await apiClient.post<{ success: boolean; data: ChatConversationSummary }>("/api/chat/conversations", input);
  return res.data;
}

export async function listMyConversations(
  params: { q?: string; channelType?: ChatChannelType; status?: "OPEN" | "CLOSED"; page?: number; limit?: number } = {},
  signal?: AbortSignal
): Promise<{ conversations: ChatConversationSummary[]; pagination: PaginationMetadata }> {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.channelType) qs.set("channelType", params.channelType);
  if (params.status) qs.set("status", params.status);
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  const query = qs.toString();
  const res = await apiClient.get<{ success: boolean; data: { conversations: ChatConversationSummary[]; pagination: PaginationMetadata } }>(
    `/api/chat/conversations${query ? `?${query}` : ""}`,
    signal
  );
  return res.data;
}

export async function getUnreadChatCount(signal?: AbortSignal): Promise<number> {
  const res = await apiClient.get<{ success: boolean; data: { unreadCount: number } }>("/api/chat/unread-count", signal);
  return res.data.unreadCount;
}

export async function getConversationMessages(
  conversationId: string,
  params: { page?: number; limit?: number; after?: string; q?: string } = {},
  signal?: AbortSignal
): Promise<{ conversation: ChatConversationSummary; messages: ChatMessageItem[]; pagination: PaginationMetadata }> {
  const qs = new URLSearchParams();
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.after) qs.set("after", params.after);
  if (params.q) qs.set("q", params.q);
  const query = qs.toString();
  const res = await apiClient.get<{
    success: boolean;
    data: { conversation: ChatConversationSummary; messages: ChatMessageItem[]; pagination: PaginationMetadata };
  }>(`/api/chat/conversations/${encodeURIComponent(conversationId)}/messages${query ? `?${query}` : ""}`, signal);
  return res.data;
}

export async function sendChatMessage(
  conversationId: string,
  input: { body?: string; clientMessageId?: string; attachment?: File | null }
): Promise<{ message: ChatMessageItem; duplicate: boolean; assistantMessage?: ChatMessageItem }> {
  if (input.attachment) {
    const csrf = await apiClient.get<{ success: boolean; data?: { csrfToken?: string } }>("/api/auth/csrf");
    const csrfToken = csrf.data?.csrfToken;
    if (!csrfToken) throw new ApiError("Unable to obtain security token.");

    const form = new FormData();
    if (input.body) form.append("body", input.body);
    if (input.clientMessageId) form.append("clientMessageId", input.clientMessageId);
    form.append("attachment", input.attachment);

    const response = await fetch(
      resolveApiUrl(`/api/chat/conversations/${encodeURIComponent(conversationId)}/messages`),
      {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "X-CSRF-Token": csrfToken },
        body: form
      }
    );
    const payload = (await response.json()) as {
      success: boolean;
      message?: string;
      data: { message: ChatMessageItem; duplicate: boolean; assistantMessage?: ChatMessageItem };
    };
    if (!response.ok) {
      throw new ApiError(payload.message || "Unable to upload attachment.", response.status);
    }
    return payload.data;
  }

  const res = await apiClient.post<{ success: boolean; data: { message: ChatMessageItem; duplicate: boolean; assistantMessage?: ChatMessageItem } }>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages`,
    { body: input.body ?? "", ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}) }
  );
  return res.data;
}

export async function markConversationDelivered(conversationId: string): Promise<void> {
  await apiClient.post(`/api/chat/conversations/${encodeURIComponent(conversationId)}/delivered`, {});
}

export async function markConversationRead(conversationId: string): Promise<void> {
  await apiClient.post(`/api/chat/conversations/${encodeURIComponent(conversationId)}/read`, {});
}

export async function reportChat(input: {
  conversationId: string;
  messageId?: string;
  reason: "SPAM" | "HARASSMENT" | "FRAUD" | "INAPPROPRIATE" | "PRIVACY" | "OTHER";
  details?: string;
}): Promise<void> {
  await apiClient.post("/api/chat/reports", input);
}

export async function adminListSupportInbox(
  params: { q?: string; status?: "OPEN" | "CLOSED"; channelType?: ChatChannelType; assignment?: string; page?: number } = {},
  signal?: AbortSignal
): Promise<AdminSupportInboxResponse> {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.status) qs.set("status", params.status);
  if (params.channelType) qs.set("channelType", params.channelType);
  if (params.assignment) qs.set("assignment", params.assignment);
  if (params.page) qs.set("page", String(params.page));
  const query = qs.toString();
  const res = await apiClient.get<{ success: boolean; data: AdminSupportInboxResponse }>(
    `/api/chat/admin/inbox${query ? `?${query}` : ""}`,
    signal
  );
  return res.data;
}

export async function adminUpdateSupportConversation(
  conversationId: string,
  input: { assignedAdminId?: string | null; status?: "OPEN" | "CLOSED" }
): Promise<ChatConversationSummary> {
  const res = await apiClient.patch<{ success: boolean; data: ChatConversationSummary }>(
    `/api/chat/admin/conversations/${encodeURIComponent(conversationId)}`,
    input
  );
  return res.data;
}

export async function adminListChatReports(status?: string, signal?: AbortSignal): Promise<{ reports: ChatReportItem[] }> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  const res = await apiClient.get<{ success: boolean; data: { reports: ChatReportItem[] } }>(
    `/api/chat/admin/reports${qs}`,
    signal
  );
  return res.data;
}

export async function adminModerateChatReport(
  reportId: string,
  input: { status: "REVIEWED" | "ACTION_TAKEN" | "DISMISSED"; resolutionNote?: string; hideMessage?: boolean }
): Promise<void> {
  await apiClient.post(`/api/chat/admin/reports/${encodeURIComponent(reportId)}/moderate`, input);
}

export async function adminListChatDirectory(
  params: { q?: string; role?: string } = {},
  signal?: AbortSignal
): Promise<Array<{ userId: string; name: string; role: string; restaurantName: string | null }>> {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.role) qs.set("role", params.role);
  const query = qs.toString();
  const res = await apiClient.get<{
    success: boolean;
    data: Array<{ userId: string; name: string; role: string; restaurantName: string | null }>;
  }>(`/api/chat/admin/directory${query ? `?${query}` : ""}`, signal);
  return res.data;
}

const conversationListCache = new Map<string, ChatConversationSummary[]>();
const threadMessagesCache = new Map<string, { conversation: ChatConversationSummary; messages: ChatMessageItem[] }>();

export function getCachedConversations(cacheKey: string): ChatConversationSummary[] | null {
  return conversationListCache.get(cacheKey) ?? null;
}

export function setCachedConversations(cacheKey: string, list: ChatConversationSummary[]): void {
  conversationListCache.set(cacheKey, list);
}

export function getCachedConversationMessages(
  conversationId: string
): { conversation: ChatConversationSummary; messages: ChatMessageItem[] } | null {
  return threadMessagesCache.get(conversationId) ?? null;
}

export function setCachedConversationMessages(
  conversationId: string,
  payload: { conversation: ChatConversationSummary; messages: ChatMessageItem[] }
): void {
  threadMessagesCache.set(conversationId, payload);
}

export function prefetchMyConversations(userId: string): void {
  const key = `${userId}:user`;
  void listMyConversations({})
    .then((res) => {
      conversationListCache.set(key, res.conversations);
    })
    .catch(() => undefined);
}
