import { apiClient, ApiError } from "@/services/apiClient";
import type { PaginationMetadata } from "@/types/api";
import type {
  AdminRestaurant,
  AdminRestaurantDetail,
  AdminRestaurantStatus,
  AdminRestaurantSummary
} from "@/types/adminRestaurant";

export interface AdminRestaurantListResult {
  restaurants: AdminRestaurant[];
  pagination: PaginationMetadata;
  summary: AdminRestaurantSummary;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === "number" && value >= 0;
}

function isRestaurantStatus(value: unknown): value is AdminRestaurantStatus {
  return value === "PENDING" || value === "APPROVED" || value === "ACTIVE" || value === "REJECTED" || value === "SUSPENDED";
}

function isPagination(value: unknown): value is PaginationMetadata {
  return isRecord(value) &&
    isCount(value.page) &&
    isCount(value.limit) &&
    isCount(value.total) &&
    isCount(value.totalPages) &&
    typeof value.hasNextPage === "boolean" &&
    typeof value.hasPreviousPage === "boolean";
}

function isOwner(value: unknown): boolean {
  return value === null || isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.email === "string" &&
    (value.phone === undefined || typeof value.phone === "string");
}

function isRestaurant(value: unknown): value is AdminRestaurant {
  return isRecord(value) &&
    typeof value._id === "string" &&
    typeof value.name === "string" &&
    (value.description === undefined || value.description === null || typeof value.description === "string") &&
    typeof value.address === "string" &&
    (value.location === null || isRecord(value.location) &&
      typeof value.location.latitude === "number" &&
      typeof value.location.longitude === "number" &&
      value.location.latitude >= -90 && value.location.latitude <= 90 &&
      value.location.longitude >= -180 && value.location.longitude <= 180) &&
    isRestaurantStatus(value.status) &&
    typeof value.commissionRate === "number" &&
    typeof value.catalogPreviewEnabled === "boolean" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    isOwner(value.owner);
}

function isSummary(value: unknown): value is AdminRestaurantSummary {
  return isRecord(value) &&
    isCount(value.total) &&
    isCount(value.pending) &&
    isCount(value.approved) &&
    isCount(value.rejected) &&
    isCount(value.suspended);
}

function isDetail(value: unknown): value is AdminRestaurantDetail {
  if (!isRestaurant(value) || !isRecord(value) || !Array.isArray(value.reviewHistory)) return false;
  if (value.reviewHistory.some((entry) => !isRecord(entry) ||
    !["APPROVED", "REJECTED", "SUSPENDED", "REACTIVATED"].includes(String(entry.action)) ||
    typeof entry.administratorId !== "string" ||
    typeof entry.at !== "string" ||
    (entry.reason !== undefined && typeof entry.reason !== "string"))) return false;
  return ["approvedBy", "rejectedBy"].every((key) => value[key] === undefined || typeof value[key] === "string") &&
    ["approvedAt", "rejectedAt"].every((key) => value[key] === undefined || typeof value[key] === "string") &&
    (value.rejectionReason === undefined || typeof value.rejectionReason === "string");
}

function assertApiSuccess(response: unknown): asserts response is Record<string, unknown> {
  if (!isRecord(response) || response.success !== true) {
    throw new ApiError("The restaurant management API returned an unexpected response.");
  }
}

export async function listAdminRestaurants(
  input: { page: number; limit: number; search?: string; status?: AdminRestaurantStatus },
  signal?: AbortSignal
): Promise<AdminRestaurantListResult> {
  const query = new URLSearchParams({ page: String(input.page), limit: String(input.limit) });
  if (input.search) query.set("search", input.search);
  if (input.status) query.set("status", input.status);
  const response: unknown = await apiClient.get(`/api/admin/restaurants?${query}`, signal);
  assertApiSuccess(response);
  if (!Array.isArray(response.data) || !response.data.every(isRestaurant) ||
    !isPagination(response.pagination) || !isSummary(response.summary)) {
    throw new ApiError("The restaurant management API returned invalid list data.");
  }
  return { restaurants: response.data, pagination: response.pagination, summary: response.summary };
}

export async function getAdminRestaurant(id: string, signal?: AbortSignal): Promise<AdminRestaurantDetail> {
  const response: unknown = await apiClient.get(`/api/admin/restaurants/${encodeURIComponent(id)}`, signal);
  assertApiSuccess(response);
  if (!isDetail(response.data)) {
    throw new ApiError("The restaurant management API returned invalid restaurant details.");
  }
  return response.data;
}

export async function approveAdminRestaurant(id: string): Promise<AdminRestaurantDetail> {
  const response: unknown = await apiClient.post(`/api/admin/restaurants/${encodeURIComponent(id)}/approve`);
  assertApiSuccess(response);
  if (!isDetail(response.data)) {
    throw new ApiError("The restaurant management API returned invalid approval data.");
  }
  return response.data;
}

export async function rejectAdminRestaurant(id: string, reason: string): Promise<AdminRestaurantDetail> {
  const response: unknown = await apiClient.post(`/api/admin/restaurants/${encodeURIComponent(id)}/reject`, { reason });
  assertApiSuccess(response);
  if (!isDetail(response.data)) {
    throw new ApiError("The restaurant management API returned invalid rejection data.");
  }
  return response.data;
}

export async function updateAdminRestaurantLocation(
  id: string,
  location: { latitude: number; longitude: number } | null
): Promise<AdminRestaurantDetail> {
  const response: unknown = await apiClient.patch(`/api/admin/restaurants/${encodeURIComponent(id)}/location`, location ?? { latitude: null, longitude: null });
  assertApiSuccess(response);
  if (!isDetail(response.data)) throw new ApiError("The restaurant management API returned invalid location data.");
  return response.data;
}

export async function updateAdminCatalogPreview(id: string, enabled: boolean): Promise<AdminRestaurantDetail> {
  const response: unknown = await apiClient.patch(`/api/admin/restaurants/${encodeURIComponent(id)}/catalog-preview`, { enabled });
  assertApiSuccess(response);
  if (!isDetail(response.data)) throw new ApiError("The restaurant management API returned invalid catalog preview data.");
  return response.data;
}

export async function suspendAdminRestaurant(id: string, reason: string): Promise<AdminRestaurantDetail> {
  const response: unknown = await apiClient.post(`/api/admin/restaurants/${encodeURIComponent(id)}/suspend`, { reason });
  assertApiSuccess(response);
  if (!isDetail(response.data)) throw new ApiError("The restaurant management API returned invalid suspension data.");
  return response.data;
}

export async function reactivateAdminRestaurant(id: string, reason?: string): Promise<AdminRestaurantDetail> {
  const response: unknown = await apiClient.post(`/api/admin/restaurants/${encodeURIComponent(id)}/reactivate`, reason ? { reason } : {});
  assertApiSuccess(response);
  if (!isDetail(response.data)) throw new ApiError("The restaurant management API returned invalid reactivation data.");
  return response.data;
}

export interface AdminCustomizationGroupOverview {
  id: string;
  restaurantId: string;
  restaurantName: string;
  restaurantStatus: string;
  name: string;
  description: string;
  categoryType: string;
  selectionType: "SINGLE" | "MULTI";
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  displayOrder: number;
  isActive: boolean;
  adminDisabled: boolean;
  adminDisabledReason?: string | null;
  options: Array<{
    id: string;
    name: string;
    description: string;
    priceCents: number;
    isDefault: boolean;
    isAvailable: boolean;
    isActive: boolean;
    adminDisabled: boolean;
    adminDisabledReason?: string | null;
  }>;
  attachedProducts: Array<{ id: string; name: string; category: string | null; price: number }>;
  pricingHistory?: Array<{
    actorRole: string;
    action: string;
    summary: string;
    priceChanges: Array<{ optionName: string; previousPriceCents: number | null; newPriceCents: number | null }>;
    at: string;
  }>;
  updatedAt?: string;
}

export interface AdminCustomizationAuditLog {
  id: string;
  action: string;
  entityId: string;
  administratorId: string;
  reason: string;
  metadata: Record<string, unknown>;
  at: string;
}

export async function listAdminCustomizations(
  params: { search?: string; restaurantId?: string; status?: "ALL" | "ACTIVE" | "DISABLED" | "ADMIN_DISABLED" } = {},
  signal?: AbortSignal
): Promise<{ groups: AdminCustomizationGroupOverview[]; auditLogs: AdminCustomizationAuditLog[] }> {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.restaurantId) qs.set("restaurantId", params.restaurantId);
  if (params.status) qs.set("status", params.status);
  const response: unknown = await apiClient.get(`/api/admin/customizations?${qs.toString()}`, signal);
  assertApiSuccess(response);
  return response.data as { groups: AdminCustomizationGroupOverview[]; auditLogs: AdminCustomizationAuditLog[] };
}

export async function setAdminCustomizationGroupDisabled(
  groupId: string,
  disabled: boolean,
  reason: string
): Promise<{ id: string; adminDisabled: boolean; isActive: boolean; adminDisabledReason: string | null }> {
  const response: unknown = await apiClient.patch(`/api/admin/customizations/${encodeURIComponent(groupId)}/status`, { disabled, reason });
  assertApiSuccess(response);
  return response.data as { id: string; adminDisabled: boolean; isActive: boolean; adminDisabledReason: string | null };
}

export async function setAdminCustomizationOptionDisabled(
  groupId: string,
  optionId: string,
  disabled: boolean,
  reason: string
): Promise<{ id: string; adminDisabled: boolean; isActive: boolean }> {
  const response: unknown = await apiClient.patch(
    `/api/admin/customizations/${encodeURIComponent(groupId)}/options/${encodeURIComponent(optionId)}/status`,
    { disabled, reason }
  );
  assertApiSuccess(response);
  return response.data as { id: string; adminDisabled: boolean; isActive: boolean };
}
