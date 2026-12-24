import { apiClient } from "@/services/apiClient";
import type { OrderTimelineEvent } from "@/types/api";

export interface AdminOrderCancellation {
  id: string;
  orderId: string;
  orderReference: string;
  previousOrderStatus: string;
  newOrderStatus: "CANCELLED";
  actorId: string;
  actorRole: string;
  reason: string;
  occurredAt: string;
  restaurantId: string;
  deliveryId: string | null;
  deliveryStatusAtCancellation: string | null;
  assignmentStatusAtCancellation: string | null;
  assignedRiderId: string | null;
  paymentMethod: "COD" | "STRIPE";
  paymentStatusAtCancellation: string | null;
  cashReturnStatusAtCancellation: "NOT_APPLICABLE" | "NOT_REQUIRED" | "RETURN_DUE" | "UNVERIFIED";
  confirmNotHandedOff: boolean;
}

export interface AdminOrderRecord {
  id: string;
  orderReference: string;
  restaurantId: string;
  restaurantName: string;
  status: string;
  type: "DELIVERY" | "PICKUP";
  itemCount: number;
  total: number;
  discountCents?: number;
  couponCode?: string | null;
  paymentMethod: "COD" | "STRIPE";
  paymentStatus: string;
  collectionStatus: string;
  cashReturnStatus: "NOT_REQUIRED" | "RETURN_DUE" | "RETURNED";
  returnedAmount: number | null;
  returnedAt: string | null;
  deliveryStatus: string | null;
  assignmentStatus: string | null;
  pickedUpAt: string | null;
  cancellation: AdminOrderCancellation | null;
  canCancel: boolean;
  requiresNotHandedOffConfirmation: boolean;
  createdAt: string;
}

export interface AdminOrderDetails extends AdminOrderRecord {
  customerId: string;
  items: Array<{
    menuItemId: string | null;
    itemName: string;
    selectedOptions?: Array<{ name: string; value: string; additionalPrice: number }>;
    basePriceCents?: number;
    customizationTotalCents?: number;
    unitTotalBeforeDiscountCents?: number;
    specialInstructions?: string;
    quantity: number;
    unitPrice: number;
    originalUnitPrice?: number;
    itemDiscountCents?: number | null;
    itemDiscountCentsRecorded?: boolean;
    discountPercent?: number;
    lineTotal: number;
  }>;
  subtotal: number;
  deliveryFee?: number;
  platformFeeCents?: number;
  taxCents?: number;
  discountCents: number;
  couponCode: string | null;
  offerSnapshots: Array<{
    offerId: string;
    offerTitle: string;
    discountType: "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
    discountValue: number;
    discountCents: number;
    items: Array<{ menuItemId: string; originalLineTotalCents: number; discountCents: number; finalLineTotalCents: number }>;
  }>;
  timeline: OrderTimelineEvent[];
  delivery: {
    deliveryStatus: string;
    assignmentStatus: string;
    pickedUpAt: string | null;
    startedAt: string | null;
    deliveredAt: string | null;
    cancelledAt: string | null;
    failureReason: string | null;
  } | null;
  payment: {
    payableAmount: number;
    paymentStatus: string;
    paymentMethod: "COD" | "STRIPE";
    collectionStatus: string;
    cashReturnStatus: string;
    cashReturnedAmount: number | null;
    cashReturnedAt: string | null;
    history: Array<{
      id: string;
      eventType: string;
      amount: number;
      currency: string;
      previousStatus: string | null;
      newStatus: string;
      occurredAt: string;
      actorId: string;
      actorRole: string;
      restaurantId: string | null;
      reason: string | null;
    }>;
  };
}

export interface AdminOrderRefund {
  id: string;
  orderId: string;
  amount: number;
  status: string;
  providerRefundId: string | null;
  failureReason: string | null;
}

export interface AdminOrderList {
  orders: AdminOrderRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
}

export async function listAdminOrders(query: { page?: number; limit?: number; search?: string; status?: string }, signal?: AbortSignal): Promise<AdminOrderList> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.search) params.set("search", query.search);
  if (query.status) params.set("status", query.status);
  const response = await apiClient.get<{ success: boolean; orders: AdminOrderRecord[]; pagination: AdminOrderList["pagination"] }>(
    `/api/admin/orders?${params.toString()}`,
    signal
  );
  if (!response.success || !Array.isArray(response.orders)) throw new Error("Order records are unavailable.");
  return { orders: response.orders, pagination: response.pagination };
}

export async function getAdminOrder(orderId: string, signal?: AbortSignal): Promise<AdminOrderDetails> {
  const response = await apiClient.get<{ success: boolean; data: AdminOrderDetails }>(`/api/admin/orders/${encodeURIComponent(orderId)}`, signal);
  if (!response.success) throw new Error("Order details are unavailable.");
  return response.data;
}

export async function cancelAdminOrder(orderId: string, reason: string, confirmNotHandedOff: boolean) {
  const response = await apiClient.post<{ success: boolean; data: AdminOrderCancellation }>(
    `/api/admin/orders/${encodeURIComponent(orderId)}/cancel`,
    { reason, ...(confirmNotHandedOff ? { confirmNotHandedOff: true } : {}) }
  );
  if (!response.success) throw new Error("Unable to cancel this order.");
  return response.data;
}

export async function issueAdminOrderRefund(orderId: string, amount: number, reason: string): Promise<AdminOrderRefund> {
  const response = await apiClient.post<{ success: boolean; data: AdminOrderRefund }>(
    `/api/admin/orders/${encodeURIComponent(orderId)}/refund`,
    { amount, reason }
  );
  if (!response.success) throw new Error("Unable to issue this order refund.");
  return response.data;
}

export async function confirmAdminCashReturn(orderId: string, returnedAmount: number, reason: string) {
  const response = await apiClient.post<{ success: boolean; data: {
    paymentStatus: "REFUNDED";
    cashReturnStatus: "RETURNED";
    returnedAmount: number;
    returnedAt: string;
  } }>(`/api/admin/payments/${encodeURIComponent(orderId)}/cash-return`, {
    returnedAmount,
    reason,
    confirmReturned: true
  });
  if (!response.success) throw new Error("Unable to record the cash return.");
  return response.data;
}
