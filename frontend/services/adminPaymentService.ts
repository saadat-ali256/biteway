import { apiClient } from "@/services/apiClient";

export interface AdminPaymentRecord {
  id: string;
  orderReference: string;
  restaurantId: string;
  restaurantName: string;
  restaurantStatus: string;
  subtotal: number;
  deliveryFee: number;
  payableAmount: number;
  paymentMethod: "COD" | "STRIPE";
  paymentStatus: string;
  cashReturnStatus: string;
  cashReturnedAmount: number | null;
  cashReturnedAt: string | null;
  collectionStatus: "OUTSTANDING" | "COLLECTED" | "UNVERIFIED" | "NOT_APPLICABLE";
  collectionType: "DELIVERY_COD" | "PICKUP_CASH" | "OUTSTANDING" | "UNVERIFIED" | null;
  collectedAmount: number | null;
  collectedAt: string | null;
  orderStatus: string;
  createdAt: string;
}

export interface AdminPaymentHistory {
  id: string;
  eventType: string;
  amount: number;
  currency: string;
  paymentMethod: "COD" | "STRIPE";
  previousStatus: string | null;
  newStatus: string;
  occurredAt: string;
  actorId: string;
  actorRole: string;
  restaurantId: string | null;
  providerReference: string | null;
}

export interface AdminPaymentDetails extends AdminPaymentRecord {
  history: AdminPaymentHistory[];
}

export interface AdminPaymentList {
  payments: AdminPaymentRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
  summary: {
    totalCodOutstanding: number;
    totalCodCollected: number;
    deliveryCodCollected: number;
    pickupCashCollected: number;
    paidOrders: number;
    unpaidOrders: number;
    unverifiedPaidCodCount: number;
    commission: {
      currency: "USD";
      grossEligibleSubtotalCents: number;
      refundedEligibleSubtotalCents: number;
      netEligibleSubtotalCents: number;
      earnedCommissionCents: number;
      reversedCommissionCents: number;
      payableCommissionCents: number;
      entryCount: number;
    };
  };
  restaurants: Array<{ id: string; name: string }>;
}

export interface AdminRestaurantPayoutRequest {
  id: string;
  restaurantId: string;
  restaurantName: string;
  ownerUserId: string;
  amountCents: number;
  currency: "USD";
  status: "PENDING" | "APPROVED" | "REJECTED";
  idempotencyKey: string;
  note: string;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  payoutReference: string | null;
  payoutMethod: "BANK_TRANSFER" | "CHECK" | "CASH" | "OTHER" | null;
  paidAt: string | null;
  history: Array<{ status: string; actorId: string; actorRole: string; at: string; reason: string | null }>;
  balance: {
    availableCents: number;
    settledCents: number;
    pendingCents: number;
    grossPayableCents: number;
  } | null;
}

export interface AdminRestaurantPayoutList {
  requests: AdminRestaurantPayoutRequest[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
}

export interface AdminRefundRequest {
  id: string;
  orderId: string;
  orderReference: string;
  customerId: string;
  restaurantId: string | null;
  amount: number;
  reason: string;
  status: string;
  reviewedAt: string | null;
  reviewReason: string | null;
  failureReason: string | null;
  createdAt: string;
}

export async function listAdminRestaurantPayoutRequests(
  page = 1,
  limit = 20,
  signal?: AbortSignal
): Promise<AdminRestaurantPayoutList> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  const response = await apiClient.get<{ success: boolean; data: AdminRestaurantPayoutList }>(
    `/api/admin/restaurant-payouts?${params.toString()}`,
    signal
  );
  if (!response.success) throw new Error("Payout requests are unavailable.");
  return response.data;
}

export async function approveAdminRestaurantPayout(input: {
  payoutId: string;
  payoutReference: string;
  payoutMethod: "BANK_TRANSFER" | "CHECK" | "CASH" | "OTHER";
  paidAt: string;
  reason: string;
}) {
  const response = await apiClient.post<{ success: boolean; data: unknown }>(
    `/api/admin/restaurant-payouts/${encodeURIComponent(input.payoutId)}/approve`,
    {
      confirmed: true,
      payoutReference: input.payoutReference,
      payoutMethod: input.payoutMethod,
      paidAt: input.paidAt,
      reason: input.reason
    }
  );
  if (!response.success) throw new Error("Unable to approve the payout request.");
  return response.data;
}

export async function rejectAdminRestaurantPayout(payoutId: string, reason: string) {
  const response = await apiClient.post<{ success: boolean; data: unknown }>(
    `/api/admin/restaurant-payouts/${encodeURIComponent(payoutId)}/reject`,
    { reason }
  );
  if (!response.success) throw new Error("Unable to reject the payout request.");
  return response.data;
}

export async function listAdminRefundRequests(signal?: AbortSignal): Promise<AdminRefundRequest[]> {
  const response = await apiClient.get<{ success: boolean; data: AdminRefundRequest[] }>("/api/admin/refund-requests", signal);
  if (!response.success || !Array.isArray(response.data)) throw new Error("Refund requests are unavailable.");
  return response.data;
}

export async function decideAdminRefundRequest(
  requestId: string,
  decision: "approve" | "reject",
  reason: string
): Promise<AdminRefundRequest> {
  const response = await apiClient.post<{ success: boolean; data: AdminRefundRequest }>(
    `/api/admin/refund-requests/${encodeURIComponent(requestId)}/${decision}`,
    { reason }
  );
  if (!response.success) throw new Error("Unable to update the refund request.");
  return response.data;
}

export async function listAdminPayments(query: {
  page?: number;
  limit?: number;
  search?: string;
  paymentMethod?: string;
  paymentStatus?: string;
  restaurantId?: string;
  collectionType?: string;
  fromDate?: string;
  toDate?: string;
}, signal?: AbortSignal): Promise<AdminPaymentList> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.search) params.set("search", query.search);
  if (query.paymentMethod) params.set("paymentMethod", query.paymentMethod);
  if (query.paymentStatus) params.set("paymentStatus", query.paymentStatus);
  if (query.restaurantId) params.set("restaurantId", query.restaurantId);
  if (query.collectionType) params.set("collectionType", query.collectionType);
  if (query.fromDate) params.set("fromDate", query.fromDate);
  if (query.toDate) params.set("toDate", query.toDate);
  const response = await apiClient.get<{
    success: boolean;
    data: AdminPaymentRecord[];
    pagination: AdminPaymentList["pagination"];
    summary: AdminPaymentList["summary"];
    restaurants: AdminPaymentList["restaurants"];
  }>(`/api/admin/payments?${params.toString()}`, signal);
  if (!response.success || !Array.isArray(response.data)) throw new Error("Payment records are unavailable.");
  return { payments: response.data, pagination: response.pagination, summary: response.summary, restaurants: response.restaurants };
}

export async function getAdminPaymentDetails(orderId: string, signal?: AbortSignal): Promise<AdminPaymentDetails> {
  const response = await apiClient.get<{ success: boolean; data: AdminPaymentDetails }>(`/api/admin/payments/${encodeURIComponent(orderId)}`, signal);
  if (!response.success) throw new Error("Payment details are unavailable.");
  return response.data;
}
