import { apiClient } from "@/services/apiClient";

export const OPERATING_DAYS = [
  { key: "monday", label: "Monday", shortLabel: "Mon" },
  { key: "tuesday", label: "Tuesday", shortLabel: "Tue" },
  { key: "wednesday", label: "Wednesday", shortLabel: "Wed" },
  { key: "thursday", label: "Thursday", shortLabel: "Thu" },
  { key: "friday", label: "Friday", shortLabel: "Fri" },
  { key: "saturday", label: "Saturday", shortLabel: "Sat" },
  { key: "sunday", label: "Sunday", shortLabel: "Sun" }
] as const;

export type OperatingDayKey = typeof OPERATING_DAYS[number]["key"];
export type OperatingHours = Record<OperatingDayKey, { open: string; close: string; closed: boolean }>;

export interface RestaurantOwnerDashboard {
  account: { id: string; name: string; email: string; phone?: string; role: string; status: string; emailVerified: boolean };
  restaurant: {
    id: string;
    name: string;
    description?: string;
    address: string;
    contactPhone?: string;
    contactEmail?: string;
    cuisineCategory?: string;
    operatingHours?: string;
    operatingSchedule?: OperatingHours | null;
    isAvailable: boolean;
    deliveryCoverageKm?: number;
    deliveryArea?: string;
    defaultPrepMinutes?: number;
    location?: { latitude: number; longitude: number } | null;
    galleryImages?: Array<{ documentId: string; originalName: string; uploadedAt: string; url: string }>;
    logoUrl: string | null;
    coverImageUrl: string | null;
    status: "PENDING" | "APPROVED" | "ACTIVE" | "REJECTED" | "SUSPENDED";
    rejectionReason?: string;
    reviewHistory: Array<{ action: string; administratorId: string; at: string; reason?: string }>;
    documents: Record<string, { documentId: string; kind: string; originalName: string; mimeType: string; size: number; uploadedAt: string } | null>;
  };
}

export interface RestaurantImageUpload {
  fileName: string;
  mimeType: string;
  base64: string;
}

export interface RestaurantProfileInput {
  name: string;
  description: string;
  address: string;
  contactPhone: string;
  contactEmail: string;
  cuisineCategory: string;
  operatingSchedule?: OperatingHours;
  isAvailable: boolean;
  deliveryCoverageKm?: number;
  deliveryArea?: string;
  defaultPrepMinutes?: number;
  location?: { latitude: number; longitude: number };
  documents?: { logo?: RestaurantImageUpload; coverImage?: RestaurantImageUpload };
}

export interface RestaurantPayoutBalance {
  currency: "USD";
  grossEligibleSubtotalCents: number;
  refundedEligibleSubtotalCents: number;
  netEligibleSubtotalCents: number;
  earnedCommissionCents: number;
  reversedCommissionCents: number;
  netCommissionCents: number;
  grossPayableCents: number;
  onlinePayableCents?: number;
  codReconciledPayableCents?: number;
  codExcludedPickupCents?: number;
  codUnreconciledDeliveryCents?: number;
  settledCents: number;
  pendingCents: number;
  processingCents?: number;
  availableCents: number;
}

export interface RestaurantPayoutRequest {
  id: string;
  restaurantId: string;
  amountCents: number;
  currency: "USD";
  status: "PENDING" | "APPROVED" | "PROCESSING" | "PAID" | "REJECTED" | "FAILED";
  idempotencyKey: string;
  note: string;
  payoutAccountId?: string | null;
  payoutAccountSnapshot?: {
    methodType: string;
    accountType: string;
    accountHolderName: string;
    bankName: string;
    maskedAccountNumber: string;
  } | null;
  transferMode?: "MANUAL" | "PROVIDER";
  failureReason?: string | null;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  payoutReference: string | null;
  payoutMethod: string | null;
  paidAt: string | null;
  history: Array<{ status: string; actorId: string; actorRole: string; at: string; reason: string | null }>;
}

export interface RestaurantPayoutData {
  restaurant: { id: string; name: string };
  balance: RestaurantPayoutBalance;
  requests: RestaurantPayoutRequest[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
}

export interface RestaurantSalesSummary {
  periodDays: 7 | 30;
  currency: "USD";
  today: {
    orderCount: number;
    pendingCount: number;
    preparingCount: number;
    readyCount: number;
    completedCount: number;
    salesCents: number;
  };
  totals: {
    orderSalesCents: number;
    codCollectedCents: number;
    cashReturnedCents: number;
    codOutstandingCents: number;
    orderCount: number;
    commission: {
      commissionRatePercent: number;
      grossEligibleSubtotalCents: number;
      refundedEligibleSubtotalCents: number;
      netEligibleSubtotalCents: number;
      earnedCommissionCents: number;
      reversedCommissionCents: number;
      payableCommissionCents: number;
    };
  };
  paymentBreakdown: Array<{
    method: "COD" | "STRIPE";
    orderCount: number;
    orderValueCents: number;
    outstandingCents: number;
  }>;
  orderTypeBreakdown: Array<{
    orderType: "DELIVERY" | "PICKUP";
    orderCount: number;
    orderValueCents: number;
  }>;
  salesByCategory: Array<{
    category: string;
    orderValueCents: number;
    unitsSold: number;
  }>;
  topProducts: Array<{
    name: string;
    orderValueCents: number;
    unitsSold: number;
  }>;
  recentOrders: Array<{
    id: string;
    status: string;
    type: "DELIVERY" | "PICKUP";
    paymentMethod: "COD" | "STRIPE";
    totalCents: number;
    createdAt: string;
  }>;
  refunds?: Array<{
    id: string;
    orderId: string;
    orderReference: string;
    amountCents: number;
    reason: string;
    status: string;
    reviewReason: string | null;
    createdAt: string;
  }>;
  series: Array<{ date: string; orderSalesCents: number; codCollectedCents: number; cashReturnedCents: number; orderCount: number }>;
}

export async function getRestaurantOwnerDashboard(signal?: AbortSignal): Promise<RestaurantOwnerDashboard> {
  const response = await apiClient.get<{ success: boolean; data: RestaurantOwnerDashboard }>("/api/restaurant-owner/dashboard", signal);
  if (!response.success) throw new Error("Unable to load restaurant owner dashboard.");
  return response.data;
}

export async function getAdminManagedRestaurantDashboard(restaurantId: string, signal?: AbortSignal): Promise<RestaurantOwnerDashboard> {
  const response = await apiClient.get<{ success: boolean; data: RestaurantOwnerDashboard }>(
    `/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management`,
    signal
  );
  if (!response.success) throw new Error("Unable to load the selected restaurant workspace.");
  return response.data;
}

export async function updateRestaurantOwnerProfile(input: Partial<RestaurantProfileInput>): Promise<RestaurantOwnerDashboard> {
  const response = await apiClient.patch<{ success: boolean; data: RestaurantOwnerDashboard }>("/api/restaurant-owner/profile", input);
  if (!response.success) throw new Error("Unable to update the restaurant profile.");
  return response.data;
}

export async function updateAdminManagedRestaurantProfile(
  restaurantId: string,
  input: Partial<RestaurantProfileInput>
): Promise<RestaurantOwnerDashboard> {
  const response = await apiClient.patch<{ success: boolean; data: RestaurantOwnerDashboard }>(
    `/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management/profile`,
    input
  );
  if (!response.success) throw new Error("Unable to update the selected restaurant profile.");
  return response.data;
}

export async function getRestaurantPayoutData(
  signal?: AbortSignal,
  query: { page?: number; limit?: number } = {}
): Promise<RestaurantPayoutData> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  const suffix = query.page !== undefined || query.limit !== undefined ? `?${params.toString()}` : "";
  const response = await apiClient.get<{ success: boolean; data: RestaurantPayoutData }>(`/api/restaurant-owner/payouts${suffix}`, signal);
  if (!response.success) throw new Error("Unable to load restaurant payout data.");
  return response.data;
}

export async function submitRestaurantPayoutRequest(input: {
  amountCents: number;
  payoutAccountId?: string;
  note?: string;
  requestId: string;
}): Promise<RestaurantPayoutRequest> {
  const response = await apiClient.post<{ success: boolean; data: RestaurantPayoutRequest }>("/api/restaurant-owner/payouts", input);
  if (!response.success) throw new Error("Unable to submit the payout request.");
  return response.data;
}

export async function getRestaurantSalesSummary(days: 7 | 30, signal?: AbortSignal): Promise<RestaurantSalesSummary> {
  const response = await apiClient.get<{ success: boolean; data: RestaurantSalesSummary }>(`/api/restaurant-owner/sales?days=${days}`, signal);
  if (!response.success) throw new Error("Unable to load restaurant sales.");
  return response.data;
}

export async function getAdminRestaurantSalesSummary(
  restaurantId: string,
  days: 7 | 30,
  signal?: AbortSignal
): Promise<RestaurantSalesSummary> {
  const response = await apiClient.get<{ success: boolean; data: RestaurantSalesSummary }>(
    `/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management/sales?days=${days}`,
    signal
  );
  if (!response.success) throw new Error("Unable to load sales for the selected restaurant.");
  return response.data;
}

export async function submitRestaurantApplication(input: Record<string, unknown>): Promise<RestaurantOwnerDashboard> {
  const response = await apiClient.post<{ success: boolean; data: RestaurantOwnerDashboard }>("/api/restaurant-owner/application", input);
  if (!response.success) throw new Error("Unable to submit the restaurant application.");
  return response.data;
}

export async function getRestaurantOwnerDocument(documentId: string): Promise<Blob> {
  return apiClient.getBlob(`/api/restaurant-owner/documents/${encodeURIComponent(documentId)}`);
}

export async function uploadRestaurantGalleryImage(image: RestaurantImageUpload): Promise<RestaurantOwnerDashboard> {
  const response = await apiClient.post<{ success: boolean; data: RestaurantOwnerDashboard }>("/api/restaurant-owner/gallery", { image });
  if (!response.success) throw new Error("Unable to upload gallery image.");
  return response.data;
}

export async function deleteRestaurantGalleryImage(documentId: string): Promise<RestaurantOwnerDashboard> {
  const response = await apiClient.delete<{ success: boolean; data: RestaurantOwnerDashboard }>(
    `/api/restaurant-owner/gallery/${encodeURIComponent(documentId)}`
  );
  if (!response.success) throw new Error("Unable to remove gallery image.");
  return response.data;
}

export async function downloadOwnerFinancialCsv(): Promise<void> {
  const blob = await apiClient.getBlob("/api/restaurant-owner/exports/financial.csv");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "biteway-restaurant-financials.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export interface RestaurantLiveMapOrder {
  orderId: string;
  orderReference: string;
  orderStatus: string;
  deliveryId: string | null;
  deliveryStatus: string | null;
  assignmentStatus: string | null;
  branchLocation?: { latitude: number; longitude: number } | null;
  deliveryLocation?: { latitude: number; longitude: number } | null;
  rider: {
    id: string;
    name: string;
    vehicleType?: string | null;
    vehicleMakeModel?: string | null;
    vehicleColor?: string | null;
  } | null;
  riderLocation: { latitude: number; longitude: number; updatedAt: string } | null;
  createdAt: string;
}

export interface RestaurantLiveMapData {
  restaurant: {
    id: string;
    name: string;
    address: string;
    location: { latitude: number; longitude: number } | null;
  };
  activeOrders: RestaurantLiveMapOrder[];
}

export async function getOwnedRestaurantLiveMap(signal?: AbortSignal): Promise<RestaurantLiveMapData> {
  const response = await apiClient.get<{ success: boolean; data: RestaurantLiveMapData }>(
    "/api/restaurant-owner/live-map",
    signal
  );
  if (!response.success) throw new Error("Unable to load restaurant live delivery map.");
  return response.data;
}
