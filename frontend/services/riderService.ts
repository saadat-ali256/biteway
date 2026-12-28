import { apiClient } from "@/services/apiClient";
import type { OrderTimelineEvent } from "@/types/api";

export interface RiderDashboard {
  account: { id: string; name: string; email: string; phone?: string; role: "RIDER"; status: string; emailVerified: boolean };
  profile: {
    id: string;
    name: string;
    email: string;
    phone: string;
    address?: string;
    dateOfBirth?: string;
    status: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
    availabilityStatus: RiderAvailabilityStatus;
    availabilityUpdatedAt: string | null;
    lastOnlineAt: string | null;
    lastOfflineAt: string | null;
    cnicMasked?: string;
    licenseMasked?: string;
    licenseExpiryDate?: string;
    vehicleType?: string;
    vehicleMake?: string;
    vehicleModel?: string;
    vehicleMakeModel?: string;
    vehicleRegistrationMasked?: string;
    vehicleColor?: string;
    rejectionReason?: string;
    verificationNotes?: string;
    documents: Record<string, { documentId: string; kind: string; originalName: string; mimeType: string; size: number; uploadedAt: string } | null>;
    reviewHistory: Array<{ action: string; administratorId: string; at: string; reason?: string; notes?: string }>;
  };
}

export type RiderAvailabilityStatus = "OFFLINE" | "ONLINE" | "BUSY";
export type RiderManualAvailability = Exclude<RiderAvailabilityStatus, "BUSY">;

export interface RiderAvailability {
  availabilityStatus: RiderAvailabilityStatus;
  availabilityUpdatedAt: string | null;
  lastOnlineAt: string | null;
  lastOfflineAt: string | null;
  availabilityLocationSharingEnabled: boolean;
  locationSharingEnabled: boolean;
}

export interface DeliveryDestination {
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
}

export interface RiderPaymentSummary {
  paymentMethod: "COD" | "STRIPE";
  paymentStatus: string;
  payableAmount: number;
  currency: "USD";
  collectionStatus: "OUTSTANDING" | "COLLECTED" | "UNVERIFIED" | "NOT_APPLICABLE";
  collectedAt: string | null;
  instructions: string;
}

export interface RiderCashCollection {
  collectionEventId: string;
  orderId: string;
  orderReference: string;
  deliveryId: string | null;
  deliveryStatus: string | null;
  collectedAmount: number;
  pendingAmount: number;
  confirmedAmount: number;
  availableAmount: number;
  collectedAt: string;
}

export interface RiderCashReturn {
  id: string;
  riderId: string;
  riderUserId: string;
  riderName: string;
  riderEmail: string;
  amount: number;
  currency: "USD";
  status: "PENDING" | "CONFIRMED" | "REJECTED";
  note: string;
  submittedAt: string;
  confirmedAt: string | null;
  confirmedBy: string | null;
  rejectedAt: string | null;
  rejectedBy: string | null;
  rejectionReason: string | null;
  allocations: Array<{
    collectionEventId: string;
    orderId: string;
    deliveryId: string | null;
    orderReference: string;
    collectedAmount: number;
    amount: number;
    collectedAt: string;
  }>;
  history: Array<{ status: string; actorId: string; actorRole: string; at: string; reason: string | null }>;
}

export interface RiderCashLedger {
  summary: {
    currency: "USD";
    totalCollected: number;
    confirmedReturns: number;
    pendingReturns: number;
    available: number;
  };
  collections: RiderCashCollection[];
  returns: RiderCashReturn[];
}

export interface RiderAssignment {
  assignmentId: string | null;
  deliveryId: string;
  orderId: string;
  orderReference: string;
  deliveryStatus: string;
  assignmentStatus: string;
  assignmentAttemptCount: number;
  assignmentExpiresAt: string | null;
  restaurant: { id: string; name: string; pickupAddress: string; location?: { latitude: number; longitude: number } | null } | null;
  deliveryDestination: DeliveryDestination | null;
  acceptedAt?: string | null;
  pickedUpAt?: string | null;
  deliveredAt?: string | null;
  cancelledAt?: string | null;
  failureReason?: string | null;
  riderId?: string | null;
  orderStatus?: string | null;
  payment?: RiderPaymentSummary | null;
}

export interface RiderDeliveryRequest {
  deliveryId: string;
  orderId: string;
  orderReference: string;
  deliveryStatus: string;
  assignmentStatus: string;
  assignmentAttemptCount: number;
  restaurant: { id: string; name: string; pickupAddress: string; location?: { latitude: number; longitude: number } | null } | null;
  destinationArea: string | null;
  orderStatus: string | null;
  createdAt: string;
}

export interface RiderDeliveryRequestRejection {
  deliveryId: string;
  rejected: true;
}

export interface RiderAssignmentRejection {
  assignmentId: string;
  assignmentStatus: "REJECTED";
}

export interface RiderAssignmentRelease {
  assignmentId: string;
  assignmentStatus: "RELEASED";
}

export interface RiderCurrentDelivery {
  deliveryId: string;
  orderId: string;
  orderReference: string;
  deliveryStatus: string;
  assignmentStatus: string;
  riderLocationSharingEnabled: boolean;
  acceptedAt: string | null;
  pickedUpAt: string | null;
  startedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  failureReason: string | null;
  proofOfDelivery?: {
    note: string;
    hasPhoto: boolean;
    photoUrl: string | null;
    recordedAt: string;
  } | null;
  restaurant: { id: string; name: string; pickupAddress: string; location?: { latitude: number; longitude: number } | null } | null;
  deliveryDestination: DeliveryDestination | null;
  destinationLocation?: { latitude: number; longitude: number } | null;
  orderStatus: string | null;
  orderCreatedAt?: string | null;
  items?: Array<{ name: string; quantity: number }>;
  payment: RiderPaymentSummary | null;
  timeline: OrderTimelineEvent[];
  history: Array<{ previousStatus: string; newStatus: string; actorRole: string; at: string; failureReason?: string }>;
}

export interface RiderDeliveryHistoryItem {
  deliveryId: string;
  orderId?: string;
  orderReference: string;
  orderStatus?: string;
  deliveryStatus: string;
  restaurantName: string | null;
  restaurant?: { name: string } | null;
  deliveryFeeCents?: number;
  paymentMethod?: string;
  failureReason?: string | null;
  proofOfDelivery?: { note: string; hasPhoto: boolean; recordedAt: string } | null;
  deliveredAt?: string | null;
  cancelledAt?: string | null;
  acceptedAt?: string | null;
  createdAt?: string;
}

export interface RiderEarningsSummary {
  period: "7d" | "30d" | "all";
  currency: "USD";
  today: {
    deliveredCount: number;
    deliveryFeesCents: number;
  };
  summary: {
    deliveredCount: number;
    failedCount: number;
    cancelledCount: number;
    deliveryFeesCents: number;
    averageFeeCents: number;
    totalOrderVolumeCents: number;
    codCollectedCents: number;
    cashReturnedConfirmedCents: number;
    cashPendingReturnsCents: number;
    cashAvailableToReturnCents: number;
  };
  recentDeliveries: Array<{
    deliveryId: string;
    orderReference: string;
    restaurantName: string;
    paymentMethod: string;
    deliveryFeeCents: number;
    orderTotalCents: number;
    deliveredAt: string;
  }>;
}

export async function getRiderDashboard(signal?: AbortSignal): Promise<RiderDashboard> {
  const response = await apiClient.get<{ success: boolean; data: RiderDashboard }>("/api/rider/dashboard", signal);
  if (!response.success) throw new Error("Unable to load rider dashboard.");
  return response.data;
}

export async function getRiderAvailability(signal?: AbortSignal): Promise<RiderAvailability> {
  const response = await apiClient.get<{ success: boolean; data: RiderAvailability }>("/api/rider/availability", signal);
  if (!response.success) throw new Error("Unable to load rider availability.");
  return response.data;
}

export async function updateRiderAvailability(availabilityStatus: RiderManualAvailability): Promise<RiderAvailability> {
  const response = await apiClient.patch<{ success: boolean; data: RiderAvailability }>("/api/rider/availability", { availabilityStatus });
  if (!response.success) throw new Error("Unable to update rider availability.");
  return response.data;
}

export async function setRiderAvailabilityLocationConsent(enabled: boolean): Promise<{ availabilityLocationSharingEnabled: boolean }> {
  const response = await apiClient.patch<{ success: boolean; data: { availabilityLocationSharingEnabled: boolean } }>("/api/rider/location-consent", { enabled });
  if (!response.success) throw new Error("Unable to update location sharing consent.");
  return response.data;
}

export const setRiderLocationConsent = setRiderAvailabilityLocationConsent;

export async function setRiderDeliveryLocationConsent(deliveryId: string, enabled: boolean): Promise<{ riderLocationSharingEnabled: boolean }> {
  const response = await apiClient.patch<{ success: boolean; data: { riderLocationSharingEnabled: boolean } }>(
    `/api/rider/deliveries/${encodeURIComponent(deliveryId)}/location-consent`,
    { enabled }
  );
  if (!response.success) throw new Error("Unable to update order location consent.");
  return response.data;
}

export interface RiderGpsPayload {
  latitude: number;
  longitude: number;
  accuracy?: number;
  heading?: number;
  speed?: number;
  recordedAt?: string;
}

export async function updateRiderLocation(location: RiderGpsPayload): Promise<void> {
  const response = await apiClient.post<{ success: boolean }>("/api/rider/location", location);
  if (!response.success) throw new Error("Unable to update rider location.");
}

export async function updateRiderAvailabilityLocation(location: RiderGpsPayload): Promise<void> {
  const response = await apiClient.post<{ success: boolean }>("/api/rider/availability/location", location);
  if (!response.success) throw new Error("Unable to update rider availability location.");
}

export async function updateRiderDeliveryLocation(deliveryId: string, location: RiderGpsPayload): Promise<void> {
  const response = await apiClient.post<{ success: boolean }>(
    `/api/rider/deliveries/${encodeURIComponent(deliveryId)}/location`,
    location
  );
  if (!response.success) throw new Error("Unable to update delivery location.");
}

export async function getCurrentAssignment(signal?: AbortSignal): Promise<RiderAssignment | null> {
  const response = await apiClient.get<{ success: boolean; data: RiderAssignment | null }>("/api/rider/assignments/current", signal);
  if (!response.success) throw new Error("Unable to load the current assignment.");
  return response.data;
}

export async function getOpenDeliveryRequests(signal?: AbortSignal): Promise<RiderDeliveryRequest[]> {
  const response = await apiClient.get<{ success: boolean; data: RiderDeliveryRequest[] }>("/api/rider/assignments/requests", signal);
  if (!response.success) throw new Error("Unable to load available delivery requests.");
  return response.data;
}

export async function claimRiderDeliveryRequest(deliveryId: string, location?: RiderGpsPayload): Promise<RiderAssignment> {
  const response = await apiClient.post<{ success: boolean; data: RiderAssignment }>(
    `/api/rider/deliveries/${encodeURIComponent(deliveryId)}/claim`,
    location ? { location } : {}
  );
  if (!response.success) throw new Error("Unable to accept this delivery request.");
  return response.data;
}

export async function rejectRiderDeliveryRequest(deliveryId: string): Promise<RiderDeliveryRequestRejection> {
  const response = await apiClient.post<{ success: boolean; data: RiderDeliveryRequestRejection }>(
    `/api/rider/deliveries/${encodeURIComponent(deliveryId)}/reject`,
    {}
  );
  if (!response.success) throw new Error("Unable to reject this delivery request.");
  return response.data;
}

export async function getCurrentDelivery(signal?: AbortSignal): Promise<RiderCurrentDelivery | null> {
  const response = await apiClient.get<{ success: boolean; data: RiderCurrentDelivery | null }>("/api/rider/deliveries/current", signal);
  if (!response.success) throw new Error("Unable to load the current delivery.");
  return response.data;
}

export async function pickupDelivery(deliveryId: string): Promise<RiderCurrentDelivery> {
  const response = await apiClient.post<{ success: boolean; data: RiderCurrentDelivery }>(`/api/rider/deliveries/${encodeURIComponent(deliveryId)}/pickup`, {});
  if (!response.success) throw new Error("Unable to mark the order picked up.");
  return response.data;
}

export async function startDelivery(deliveryId: string): Promise<RiderCurrentDelivery> {
  const response = await apiClient.post<{ success: boolean; data: RiderCurrentDelivery }>(`/api/rider/deliveries/${encodeURIComponent(deliveryId)}/start`, {});
  if (!response.success) throw new Error("Unable to start the delivery.");
  return response.data;
}

export async function completeDelivery(
  deliveryId: string,
  proof?: { note?: string; photo?: { fileName: string; mimeType: string; base64: string } }
): Promise<RiderCurrentDelivery> {
  const payload: Record<string, unknown> = {};
  if (proof?.note?.trim()) payload.note = proof.note.trim();
  if (proof?.photo) payload.photo = proof.photo;
  const response = await apiClient.post<{ success: boolean; data: RiderCurrentDelivery }>(
    `/api/rider/deliveries/${encodeURIComponent(deliveryId)}/complete`,
    payload
  );
  if (!response.success) throw new Error("Unable to complete the delivery.");
  return response.data;
}

export async function confirmCodCollection(deliveryId: string, collectedAmount: number): Promise<RiderPaymentSummary> {
  const response = await apiClient.post<{ success: boolean; data: RiderPaymentSummary }>(
    `/api/rider/deliveries/${encodeURIComponent(deliveryId)}/cod-collection`,
    { collectedAmount }
  );
  if (!response.success) throw new Error("Unable to record cash collection.");
  return response.data;
}

export async function getRiderCashLedger(signal?: AbortSignal): Promise<RiderCashLedger> {
  const response = await apiClient.get<{ success: boolean; data: RiderCashLedger }>("/api/rider/cash-ledger", signal);
  if (!response.success) throw new Error("Unable to load the rider cash ledger.");
  return response.data;
}

export async function submitRiderCashReturn(input: {
  amount: number;
  requestId: string;
  note?: string;
}): Promise<{ submission: RiderCashReturn; ledger: RiderCashLedger }> {
  const response = await apiClient.post<{
    success: boolean;
    data: { submission: RiderCashReturn; ledger: RiderCashLedger };
  }>("/api/rider/cash-returns", input);
  if (!response.success) throw new Error("Unable to submit the cash return.");
  return response.data;
}

export async function failDelivery(deliveryId: string, reason: string): Promise<RiderCurrentDelivery> {
  const response = await apiClient.post<{ success: boolean; data: RiderCurrentDelivery }>(`/api/rider/deliveries/${encodeURIComponent(deliveryId)}/fail`, { reason });
  if (!response.success) throw new Error("Unable to report delivery failure.");
  return response.data;
}

export async function acceptRiderAssignment(assignmentId: string, location?: RiderGpsPayload): Promise<RiderAssignment> {
  const response = await apiClient.post<{ success: boolean; data: RiderAssignment }>(
    `/api/rider/assignments/${encodeURIComponent(assignmentId)}/accept`,
    location ? { location } : {}
  );
  if (!response.success) throw new Error("Unable to accept this assignment.");
  return response.data;
}

export async function rejectRiderAssignment(assignmentId: string, reason?: string): Promise<RiderAssignmentRejection> {
  const response = await apiClient.post<{ success: boolean; data: RiderAssignmentRejection }>(`/api/rider/assignments/${encodeURIComponent(assignmentId)}/reject`, reason ? { reason } : {});
  if (!response.success) throw new Error("Unable to reject this assignment.");
  return response.data;
}

export async function releaseRiderAssignment(assignmentId: string): Promise<RiderAssignmentRelease> {
  const response = await apiClient.post<{ success: boolean; data: RiderAssignmentRelease }>(
    `/api/rider/assignments/${encodeURIComponent(assignmentId)}/release`,
    {}
  );
  if (!response.success) throw new Error("Unable to cancel this delivery request.");
  return response.data;
}

export async function resubmitRiderApplication(input: Record<string, unknown>): Promise<RiderDashboard> {
  const response = await apiClient.post<{ success: boolean; data: RiderDashboard }>("/api/rider/application", input);
  if (!response.success) throw new Error("Unable to resubmit rider application.");
  return response.data;
}

export async function getRiderDocument(documentId: string): Promise<Blob> {
  return apiClient.getBlob(`/api/rider/documents/${encodeURIComponent(documentId)}`);
}

export async function updateRiderProfile(input: {
  phone?: string;
  address?: string;
  vehicleType?: string;
  vehicleMake?: string;
  vehicleModel?: string;
  vehicleColor?: string;
}): Promise<RiderDashboard> {
  const response = await apiClient.patch<{ success: boolean; data: RiderDashboard }>("/api/rider/profile", input);
  if (!response.success) throw new Error("Unable to update rider profile.");
  return response.data;
}

export async function getRiderDeliveries(signal?: AbortSignal): Promise<RiderDeliveryHistoryItem[]> {
  const response = await apiClient.get<{ success: boolean; data: { deliveries: RiderDeliveryHistoryItem[] } }>("/api/rider/deliveries", signal);
  if (!response.success) throw new Error("Unable to load delivery history.");
  return Array.isArray(response.data?.deliveries) ? response.data.deliveries : [];
}

export async function getRiderEarnings(period: "7d" | "30d" | "all" = "30d", signal?: AbortSignal): Promise<RiderEarningsSummary> {
  const response = await apiClient.get<{ success: boolean; data: RiderEarningsSummary }>(
    `/api/rider/earnings?period=${encodeURIComponent(period)}`,
    signal
  );
  if (!response.success) throw new Error("Unable to load rider earnings.");
  return response.data;
}

export async function downloadRiderFinancialCsv(): Promise<void> {
  const blob = await apiClient.getBlob("/api/rider/exports/financial.csv");
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = "biteway-rider-financials.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
