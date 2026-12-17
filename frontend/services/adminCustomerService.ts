import { apiClient, ApiError } from "@/services/apiClient";
import type {
  AdminCustomerDetails,
  AdminCustomerListResult,
  AdminCustomerOrdersResult,
  CustomerAccountStatus,
  CustomerStatusTransition
} from "@/types/adminCustomer";

type CustomerListQuery = {
  page: number;
  limit: number;
  search?: string;
  status?: CustomerAccountStatus;
  emailVerified?: boolean;
  fromDate?: string;
  toDate?: string;
  sortBy?: "createdAt" | "name" | "email";
  sortOrder?: "asc" | "desc";
};

export async function listAdminCustomers(query: CustomerListQuery, signal?: AbortSignal): Promise<AdminCustomerListResult> {
  const params = new URLSearchParams({ page: String(query.page), limit: String(query.limit) });
  if (query.search) params.set("search", query.search);
  if (query.status) params.set("status", query.status);
  if (query.emailVerified !== undefined) params.set("emailVerified", String(query.emailVerified));
  if (query.fromDate) params.set("fromDate", query.fromDate);
  if (query.toDate) params.set("toDate", query.toDate);
  if (query.sortBy) params.set("sortBy", query.sortBy);
  if (query.sortOrder) params.set("sortOrder", query.sortOrder);
  const response = await apiClient.get<{
    success: boolean;
    data: AdminCustomerListResult["customers"];
    pagination: AdminCustomerListResult["pagination"];
    summary: AdminCustomerListResult["summary"];
  }>(`/api/admin/customers?${params.toString()}`, signal);
  if (!response.success || !Array.isArray(response.data) || !response.pagination || !response.summary) {
    throw new ApiError("The customer management API returned invalid data.");
  }
  return { customers: response.data, pagination: response.pagination, summary: response.summary };
}

export async function getAdminCustomer(id: string, signal?: AbortSignal): Promise<AdminCustomerDetails> {
  const response = await apiClient.get<{ success: boolean; data: AdminCustomerDetails }>(`/api/admin/customers/${encodeURIComponent(id)}`, signal);
  if (!response.success || !response.data?.customer || !Array.isArray(response.data.addresses)) {
    throw new ApiError("The customer details API returned invalid data.");
  }
  return response.data;
}

export async function listAdminCustomerOrders(id: string, page = 1, limit = 10, signal?: AbortSignal): Promise<AdminCustomerOrdersResult> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  const response = await apiClient.get<{
    success: boolean;
    data: AdminCustomerOrdersResult["orders"];
    pagination: AdminCustomerOrdersResult["pagination"];
  }>(`/api/admin/customers/${encodeURIComponent(id)}/orders?${params}`, signal);
  if (!response.success || !Array.isArray(response.data) || !response.pagination) {
    throw new ApiError("The customer order API returned invalid data.");
  }
  return { orders: response.data, pagination: response.pagination };
}

export async function updateAdminCustomerStatus(id: string, status: CustomerStatusTransition, reason?: string) {
  const response = await apiClient.patch<{ success: boolean; data: AdminCustomerDetails["customer"] }>(
    `/api/admin/customers/${encodeURIComponent(id)}/status`,
    { status, ...(reason ? { reason } : {}) }
  );
  if (!response.success || !response.data) throw new ApiError("The customer status API returned invalid data.");
  return response.data;
}
