import { apiClient, ApiError } from "@/services/apiClient";
import type { ApiResponse } from "@/types/api";
import type { AdminDashboardSummary } from "@/types/admin";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isSummary(value: unknown): value is AdminDashboardSummary {
  if (!isRecord(value)) return false;
  const numericFields = [
    "totalCustomers",
    "totalRestaurantOwners",
    "totalRiders",
    "totalRestaurants",
    "activeRestaurants",
    "pendingRestaurants",
    "totalOrders"
  ];
  return numericFields.every((field) => Number.isSafeInteger(value[field]) && (value[field] as number) >= 0) &&
    Array.isArray(value.recentActivity) &&
    value.recentActivity.every((item) => isRecord(item) &&
      typeof item.id === "string" &&
      item.type === "ORDER" &&
      typeof item.status === "string" &&
      (item.orderType === "DELIVERY" || item.orderType === "PICKUP") &&
      typeof item.createdAt === "string");
}

export async function getAdminDashboardSummary(signal?: AbortSignal): Promise<AdminDashboardSummary> {
  const response = await apiClient.get<ApiResponse<unknown>>("/api/admin/dashboard/summary", signal);
  if (!isRecord(response) || response.success !== true || !isSummary(response.data)) {
    throw new ApiError("The admin dashboard API returned an unexpected response.");
  }
  return response.data;
}
