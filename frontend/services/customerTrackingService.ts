import { apiBaseUrl, apiClient } from "@/services/apiClient";
import type { OrderTimelineEvent } from "@/types/api";

export interface CustomerOrderTracking {
  orderId: string;
  orderReference: string;
  orderType: "DELIVERY" | "PICKUP";
  orderStatus: string;
  estimatedPrepMinutes?: number | null;
  deliveryStatus: string | null;
  assignmentStatus: string | null;
  restaurant: { name: string; address?: string | null; location?: { latitude: number; longitude: number } | null } | null;
  acceptedAt: string | null;
  pickedUpAt: string | null;
  startedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  failureReason: string | null;
  rider: {
    name: string;
    phone?: string | null;
    photoUrl?: string | null;
    vehicleType?: string | null;
    vehicleMakeModel?: string | null;
    vehicleColor?: string | null;
  } | null;
  riderLocation: { latitude: number; longitude: number; updatedAt: string } | null;
  deliveryLocation: { latitude: number; longitude: number } | null;
  deliveryAddress: {
    label?: string;
    recipientName?: string;
    phone?: string;
    country?: string;
    city?: string;
    area?: string;
    streetAddress?: string;
    building?: string;
    apartment?: string;
    postalCode?: string;
    deliveryInstructions?: string;
  } | null;
  history: Array<{ newStatus: string; at: string }>;
  timeline: OrderTimelineEvent[];
  cancellation: { actorRole: string; reason: string; occurredAt: string } | null;
  payment: {
    paymentMethod: "COD" | "STRIPE";
    paymentStatus: string;
    payableAmount: number;
    currency: "USD";
    collectionStatus: "OUTSTANDING" | "COLLECTED" | "UNVERIFIED" | "NOT_APPLICABLE";
    cashReturnStatus: "NOT_REQUIRED" | "RETURN_DUE" | "RETURNED";
    cashReturnedAt: string | null;
    instructions: string;
    collectedAt: string | null;
  };
}

export function resolveTrackingAssetUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedBase = apiBaseUrl.replace(/\/+$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

export async function fetchTrackingPhotoObjectUrl(
  path: string,
  signal?: AbortSignal
): Promise<string> {
  const url = resolveTrackingAssetUrl(path);
  if (!url) throw new Error("Rider photo URL is unavailable.");
  const response = await fetch(url, { credentials: "include", signal });
  if (!response.ok) throw new Error("Unable to load rider photo.");
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

export async function getCustomerOrderTracking(orderId: string, signal?: AbortSignal): Promise<CustomerOrderTracking> {
  const response = await apiClient.get<{ success: boolean; data: CustomerOrderTracking }>(`/api/orders/${encodeURIComponent(orderId)}/delivery`, signal);
  if (!response.success) throw new Error("Unable to load order tracking.");
  return response.data;
}

export async function removeCustomerDeliveryLocation(orderId: string): Promise<void> {
  const response = await apiClient.delete<{ success: boolean }>(`/api/orders/${encodeURIComponent(orderId)}/delivery-location`);
  if (!response.success) throw new Error("Unable to remove the shared delivery location.");
}
