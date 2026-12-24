import { apiClient } from "@/services/apiClient";

export interface AdminLocationBranchItem {
  id: string;
  name: string;
  address: string;
  isActive: boolean;
  deliveryRadiusKm: number;
  location: { latitude: number; longitude: number } | null;
  locationUpdatedAt: string | null;
  hasValidCoordinates: boolean;
}

export interface AdminLocationRestaurantItem {
  id: string;
  name: string;
  status: string;
  address: string;
  isAvailable: boolean;
  effectiveDeliveryRadiusKm: number;
  configuredDeliveryCoverageKm: number;
  location: { latitude: number; longitude: number } | null;
  locationUpdatedAt: string | null;
  branches: AdminLocationBranchItem[];
  issues: string[];
}

export interface AdminLocationRiderItem {
  id: string;
  name: string;
  accountStatus: string;
  availabilityStatus: string;
  vehicleType: string | null;
  vehicleMakeModel: string | null;
  gpsFreshness: "LIVE" | "STALE" | "UNAVAILABLE";
  accuracy: number | null;
  updatedAt: string | null;
  location: { latitude: number; longitude: number } | null;
  activeOrderId: string | null;
  activeDeliveryStatus: string | null;
}

export interface AdminLocationActiveOrderItem {
  orderId: string;
  deliveryId: string;
  orderReference: string;
  orderStatus: string | null;
  deliveryStatus: string;
  assignmentStatus: string;
  trackingStage: "STAGE_A_TO_RESTAURANT" | "STAGE_B_TO_CUSTOMER" | "AWAITING_ASSIGNMENT";
  gpsFreshness: "LIVE" | "STALE" | "UNAVAILABLE";
  restaurantName: string;
  pickupLocation: { latitude: number; longitude: number } | null;
  deliveryLocation: { latitude: number; longitude: number } | null;
  deliveryDistanceKm: number | null;
  deliveryRadiusKm: number | null;
  issues: string[];
}

export interface AdminLocationAuditEntry {
  id: string;
  restaurantId: string;
  restaurantName: string;
  branchId: string | null;
  branchName: string | null;
  action: string;
  actorRole: string;
  actorName: string;
  previousAddress: string | null;
  newAddress: string | null;
  previousLocation: { latitude: number; longitude: number } | null;
  newLocation: { latitude: number; longitude: number } | null;
  previousRadiusKm: number | null;
  newRadiusKm: number | null;
  source: string;
  at: string;
}

export interface AdminLocationMonitoringSnapshot {
  generatedAt: string;
  platformMaxDeliveryRadiusKm: number;
  restaurants: AdminLocationRestaurantItem[];
  riders: AdminLocationRiderItem[];
  activeOrders: AdminLocationActiveOrderItem[];
  auditLogs: AdminLocationAuditEntry[];
}

export interface AdminLocationEligibilityReport {
  restaurantId: string;
  restaurantName: string;
  status: string;
  isAvailable: boolean;
  customerPoint: { latitude: number; longitude: number };
  overallEligibility: {
    eligible: boolean;
    distanceKm: number | null;
    effectiveRadiusKm: number;
    source: "branch" | "restaurant" | "none";
    matchedBranchName: string | null;
    reason?: string;
  };
  mainLocationEvaluation: {
    location: { latitude: number; longitude: number } | null;
    effectiveRadiusKm: number;
    distanceKm: number | null;
    eligible: boolean;
  };
  branchEvaluations: Array<{
    branchId: string;
    name: string;
    isActive: boolean;
    location: { latitude: number; longitude: number } | null;
    effectiveRadiusKm: number;
    distanceKm: number | null;
    eligible: boolean;
  }>;
}

export async function getAdminLocationMonitoring(signal?: AbortSignal): Promise<AdminLocationMonitoringSnapshot> {
  const response = await apiClient.get<{ success: boolean; data: AdminLocationMonitoringSnapshot }>(
    "/api/admin/location-monitoring",
    signal
  );
  return response.data;
}

export async function inspectAdminLocationEligibility(
  restaurantId: string,
  latitude: number,
  longitude: number,
  signal?: AbortSignal
): Promise<AdminLocationEligibilityReport> {
  const qs = new URLSearchParams({
    restaurantId,
    latitude: String(latitude),
    longitude: String(longitude)
  });
  const response = await apiClient.get<{ success: boolean; data: AdminLocationEligibilityReport }>(
    `/api/admin/location-eligibility-check?${qs.toString()}`,
    signal
  );
  return response.data;
}
