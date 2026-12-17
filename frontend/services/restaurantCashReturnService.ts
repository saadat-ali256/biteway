import { apiClient } from "@/services/apiClient";
import type {
  AdminCashReturnDetails,
  AdminCashReturnList,
  AdminCashReturnRecord
} from "@/services/adminCashReturnService";

export type RestaurantCashReturnDetails = AdminCashReturnDetails;
export type RestaurantCashReturnList = AdminCashReturnList;
export type RestaurantCashReturnRecord = AdminCashReturnRecord;

export async function listRestaurantCashReturns(query: {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
}, signal?: AbortSignal): Promise<RestaurantCashReturnList> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.search) params.set("search", query.search);
  if (query.status) params.set("status", query.status);
  const response = await apiClient.get<{
    success: boolean;
    data: RestaurantCashReturnRecord[];
    pagination: RestaurantCashReturnList["pagination"];
    summary: RestaurantCashReturnList["summary"];
  }>(`/api/restaurant-owner/cash-returns?${params.toString()}`, signal);
  if (!response.success || !Array.isArray(response.data)) {
    throw new Error("Rider cash return records are unavailable.");
  }
  return { returns: response.data, pagination: response.pagination, summary: response.summary };
}

export async function getRestaurantCashReturn(
  returnId: string,
  signal?: AbortSignal
): Promise<RestaurantCashReturnDetails> {
  const response = await apiClient.get<{ success: boolean; data: RestaurantCashReturnDetails }>(
    `/api/restaurant-owner/cash-returns/${encodeURIComponent(returnId)}`,
    signal
  );
  if (!response.success) throw new Error("Rider cash return details are unavailable.");
  return response.data;
}

export async function confirmRestaurantCashReturn(returnId: string) {
  const response = await apiClient.post<{ success: boolean; data: RestaurantCashReturnRecord }>(
    `/api/restaurant-owner/cash-returns/${encodeURIComponent(returnId)}/confirm`,
    { confirmReceived: true }
  );
  if (!response.success) throw new Error("Unable to confirm cash receipt.");
  return response.data;
}

export async function rejectRestaurantCashReturn(returnId: string, reason: string) {
  const response = await apiClient.post<{ success: boolean; data: RestaurantCashReturnRecord }>(
    `/api/restaurant-owner/cash-returns/${encodeURIComponent(returnId)}/reject`,
    { reason }
  );
  if (!response.success) throw new Error("Unable to reject the cash submission.");
  return response.data;
}
