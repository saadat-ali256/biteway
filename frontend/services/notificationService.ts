import { apiClient } from "@/services/apiClient";

export const NOTIFICATION_RECEIVED_EVENT = "biteway:notification-received";
export const NOTIFICATION_READ_STATE_CHANGED_EVENT = "biteway:notification-read-state-changed";
export const NOTIFICATION_SOCKET_CONNECTED_EVENT = "biteway:notification-socket-connected";
export const NOTIFICATION_SOCKET_DISCONNECTED_EVENT = "biteway:notification-socket-disconnected";
export const RIDER_CUSTOMER_LOCATION_CLEARED_EVENT = "biteway:rider-customer-location-cleared";

export type NotificationType =
  | "ORDER_PLACED"
  | "ORDER_STATUS"
  | "ORDER_CANCELLED"
  | "RIDER_ASSIGNMENT"
  | "DELIVERY_STATUS"
  | "PAYMENT_CONFIRMED"
  | "PAYMENT_FAILED"
  | "CASH_RETURN_CONFIRMED"
  | "RESTAURANT_REVIEW"
  | "RIDER_REVIEW"
  | "OPERATIONAL_ALERT";

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  relatedEntityType: "ORDER" | "DELIVERY" | "RESTAURANT" | "RIDER" | "PAYMENT" | "SYSTEM";
  relatedEntityId: string | null;
  relatedOrderId: string | null;
  link: string;
  metadata: Record<string, string | number | boolean | null>;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPage {
  notifications: AppNotification[];
  unreadCount: number;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
}

export function rememberNotificationEvent(recentIds: Set<string>, notificationId: string): boolean {
  if (recentIds.has(notificationId)) return false;
  recentIds.add(notificationId);
  if (recentIds.size > 250) {
    const oldestId = recentIds.values().next();
    if (!oldestId.done) recentIds.delete(oldestId.value);
  }
  return true;
}

export async function listNotifications(query: { page?: number; limit?: number; read?: boolean } = {}, signal?: AbortSignal): Promise<NotificationPage> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.read !== undefined) params.set("read", String(query.read));
  const response = await apiClient.get<{
    success: boolean;
    data: AppNotification[];
    unreadCount: number;
    pagination: NotificationPage["pagination"];
  }>(`/api/notifications${params.size ? `?${params.toString()}` : ""}`, signal);
  if (!response.success || !Array.isArray(response.data)) throw new Error("Notifications are unavailable.");
  return {
    notifications: response.data,
    unreadCount: response.unreadCount,
    pagination: response.pagination
  };
}

export async function markNotificationRead(notificationId: string) {
  const response = await apiClient.patch<{ success: boolean; data: AppNotification; unreadCount: number }>(
    `/api/notifications/${encodeURIComponent(notificationId)}/read`,
    {}
  );
  if (!response.success) throw new Error("Unable to mark the notification as read.");
  return response;
}

export async function markAllNotificationsRead() {
  const response = await apiClient.post<{ success: boolean; data: { markedCount: number; unreadCount: number; readAt: string } }>(
    "/api/notifications/read-all",
    {}
  );
  if (!response.success) throw new Error("Unable to mark notifications as read.");
  return response.data;
}
