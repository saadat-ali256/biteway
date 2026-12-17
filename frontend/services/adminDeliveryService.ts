import { apiClient } from "@/services/apiClient";

export interface AdminDelivery {
  id: string;
  orderId: string;
  orderReference: string;
  orderStatus: string | null;
  restaurant: { name: string; address: string } | null;
  deliveryStatus: string;
  assignmentStatus: string;
  assignmentAttemptCount: number;
  assignmentExpiresAt: string | null;
  acceptedAt?: string | null;
  pickedUpAt?: string | null;
  startedAt?: string | null;
  deliveredAt?: string | null;
  cancelledAt?: string | null;
  rider: {
    id: string;
    name: string;
    availabilityStatus: string;
    approvalStatus: string;
    accountStatus: string | null;
    emailVerified: boolean | null;
  } | null;
  failureReason: string | null;
  deliveryDestination: {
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
  attempts: Array<{
    id: string;
    attemptNumber: number;
    status: string;
    offeredAt: string;
    expiresAt: string;
    acceptedAt: string | null;
    rejectedAt: string | null;
    timeoutAt: string | null;
    assignmentSource: string;
  }>;
  history?: Array<{ previousStatus: string; newStatus: string; actorRole: string; at: string; failureReason?: string }>;
}

export async function getAdminDeliveries(signal?: AbortSignal): Promise<AdminDelivery[]> {
  const response = await apiClient.get<{ success: boolean; data: AdminDelivery[] }>("/api/admin/deliveries", signal);
  if (!response.success || !Array.isArray(response.data)) throw new Error("Delivery monitoring data is unavailable.");
  return response.data;
}

export async function initiateAdminDeliveryAssignment(deliveryId: string): Promise<void> {
  const response = await apiClient.post<{ success: boolean }>(
    `/api/admin/deliveries/${encodeURIComponent(deliveryId)}/initiate`,
    {}
  );
  if (!response.success) throw new Error("Unable to start rider assignment.");
}

export interface AdminLiveMapDelivery {
  deliveryId: string;
  orderId: string;
  orderReference: string;
  orderStatus: string | null;
  deliveryStatus: string;
  assignmentStatus: string;
  hasCustomerLocationConsent: boolean;
  deliveryLocation?: { latitude: number; longitude: number } | null;
  restaurant: {
    id: string;
    name: string;
    address: string;
    location: { latitude: number; longitude: number } | null;
  } | null;
  rider: {
    id: string;
    name: string;
    availabilityStatus: string;
    vehicleType?: string | null;
    vehicleMakeModel?: string | null;
  } | null;
  riderLocation: { latitude: number; longitude: number; updatedAt: string } | null;
}

export interface AdminLiveMapRider {
  id: string;
  name: string;
  availabilityStatus: string;
  vehicleType?: string | null;
  vehicleMakeModel?: string | null;
  location: { latitude: number; longitude: number; updatedAt: string } | null;
}

export interface AdminLiveMapData {
  activeDeliveries: AdminLiveMapDelivery[];
  activeRiders: AdminLiveMapRider[];
}

export async function getAdminLiveMap(signal?: AbortSignal): Promise<AdminLiveMapData> {
  const response = await apiClient.get<{ success: boolean; data: AdminLiveMapData }>("/api/admin/live-map", signal);
  if (!response.success) throw new Error("Operational live map is unavailable.");
  return response.data;
}
