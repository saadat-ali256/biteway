import { apiClient } from "@/services/apiClient";

export type AdminCashReturnStatus = "PENDING" | "CONFIRMED" | "REJECTED";

export interface AdminCashReturnRecord {
  id: string;
  riderId: string;
  riderUserId: string;
  riderName: string;
  riderEmail: string;
  rider?: {
    id: string;
    userId: string;
    name: string;
    email: string;
    phone: string | null;
    accountStatus: string;
    profileStatus: string;
    availabilityStatus: string;
  };
  amount: number;
  currency: "USD";
  status: AdminCashReturnStatus;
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
    orderStatus?: string;
    deliveryStatus?: string;
    restaurantName?: string;
    restaurantStatus?: string;
  }>;
  history: Array<{ status: string; actorId: string; actorRole: string; at: string; reason: string | null }>;
}

export interface AdminCashReturnDetails extends AdminCashReturnRecord {
  rider: {
    id: string;
    userId: string;
    name: string;
    email: string;
    phone: string | null;
    accountStatus: string;
    profileStatus: string;
    availabilityStatus: string;
  };
  ledger: {
    currency: "USD";
    totalCollected: number;
    confirmedReturns: number;
    pendingReturns: number;
    available: number;
  };
}

export interface AdminCashReturnList {
  returns: AdminCashReturnRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
  summary: Record<string, { count: number; amount: number }>;
}

export async function listAdminCashReturns(query: {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
}, signal?: AbortSignal): Promise<AdminCashReturnList> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.search) params.set("search", query.search);
  if (query.status) params.set("status", query.status);
  const response = await apiClient.get<{
    success: boolean;
    data: AdminCashReturnRecord[];
    pagination: AdminCashReturnList["pagination"];
    summary: AdminCashReturnList["summary"];
  }>(`/api/admin/cash-returns?${params.toString()}`, signal);
  if (!response.success || !Array.isArray(response.data)) throw new Error("Rider cash return records are unavailable.");
  return { returns: response.data, pagination: response.pagination, summary: response.summary };
}

export async function getAdminCashReturn(returnId: string, signal?: AbortSignal): Promise<AdminCashReturnDetails> {
  const response = await apiClient.get<{ success: boolean; data: AdminCashReturnDetails }>(
    `/api/admin/cash-returns/${encodeURIComponent(returnId)}`,
    signal
  );
  if (!response.success) throw new Error("Rider cash return details are unavailable.");
  return response.data;
}

export async function confirmAdminCashReturn(returnId: string) {
  const response = await apiClient.post<{ success: boolean; data: AdminCashReturnRecord }>(
    `/api/admin/cash-returns/${encodeURIComponent(returnId)}/confirm`,
    { confirmReceived: true }
  );
  if (!response.success) throw new Error("Unable to confirm cash receipt.");
  return response.data;
}

export async function rejectAdminCashReturn(returnId: string, reason: string) {
  const response = await apiClient.post<{ success: boolean; data: AdminCashReturnRecord }>(
    `/api/admin/cash-returns/${encodeURIComponent(returnId)}/reject`,
    { reason }
  );
  if (!response.success) throw new Error("Unable to reject the cash submission.");
  return response.data;
}
