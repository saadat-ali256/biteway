import { apiClient } from "@/services/apiClient";
import { refreshCart } from "@/services/cartService";
import type { CustomerCart, OrderTimelineEvent } from "@/types/api";

export interface CustomerOrderInput {
  type: "DELIVERY" | "PICKUP";
  addressId?: string;
  paymentMethod: "COD" | "STRIPE";
  idempotencyKey: string;
  deliveryLocation?: { latitude: number; longitude: number };
  deliveryAddress?: {
    recipientName?: string;
    phone?: string;
    streetAddress: string;
    building?: string;
    apartment?: string;
    area?: string;
    city?: string;
    country?: string;
    postalCode?: string;
    deliveryInstructions?: string;
  };
  couponCode?: string;
  scheduledFor?: string;
  confirmUpdatedPrices?: boolean;
  expectedSubtotalCents?: number;
}

export interface CustomerOrder {
  id: string;
  orderReference: string;
  status: string;
  type: "DELIVERY" | "PICKUP";
  scheduledFor?: string | null;
  restaurantId: string;
  items: Array<{
    menuItemId: string | null;
    itemName: string;
    description: string | null;
    category: string | null;
    selectedOptions: Array<{
      groupId?: string | null;
      optionId?: string | null;
      categoryType?: string | null;
      name: string;
      value: string;
      additionalPrice: number;
    }>;
    basePriceCents?: number;
    customizationTotalCents?: number;
    unitTotalBeforeDiscountCents?: number;
    specialInstructions?: string;
    unitPrice: number;
    originalUnitPrice?: number;
    itemDiscountCents?: number;
    discountPercent?: number;
    quantity: number;
    lineTotal: number;
  }>;
  subtotal: number;
  deliveryFee: number;
  platformFeeCents?: number;
  taxCents?: number;
  discountCents?: number;
  couponCode?: string | null;
  offerSnapshots?: Array<{
    offerId: string;
    offerTitle: string;
    discountType: "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
    discountValue: number;
    restaurantId: string;
    originalSubtotalCents: number;
    discountCents: number;
    finalSubtotalCents: number;
    appliedAt: string;
    items: Array<{
      menuItemId: string;
      originalUnitPriceCents: number;
      originalLineTotalCents: number;
      discountCents: number;
      finalLineTotalCents: number;
    }>;
  }>;
  total: number;
  paymentMethod: "COD" | "STRIPE";
  paymentStatus: string;
  paymentCollectionStatus?: "OUTSTANDING" | "COLLECTED" | "UNVERIFIED" | "NOT_APPLICABLE";
  paymentCollectedAt?: string | null;
  cashReturnStatus?: "NOT_REQUIRED" | "RETURN_DUE" | "RETURNED" | "UNVERIFIED";
  cashReturnedAt?: string | null;
  canCancel?: boolean;
  cancellation?: {
    previousOrderStatus: string;
    actorRole: string;
    reason: string;
    occurredAt: string;
  } | null;
  deliveryAddressSnapshot: Record<string, string> | null;
  createdAt: string;
  updatedAt: string;
  restaurant?: { id: string; name: string; imageUrl: string | null } | null;
  delivery?: {
    status?: string;
    assignmentStatus?: string;
    hasAssignedRider?: boolean;
    pickedUpAt?: string | null;
    startedAt?: string | null;
    deliveredAt?: string | null;
    cancelledAt?: string | null;
    failureReason?: string | null;
    rider?: { name: string } | null;
  } | null;
  timeline?: OrderTimelineEvent[];
}

const TERMINAL_ORDER_STATUSES = new Set(["CANCELLED", "COMPLETED", "DELIVERED"]);
const TERMINAL_DELIVERY_STATUSES = new Set(["CANCELLED", "DELIVERED", "FAILED"]);

export function needsStripePayment(order: Pick<CustomerOrder, "paymentMethod" | "paymentStatus">): boolean {
  return order.paymentMethod === "STRIPE" && ["PENDING", "FAILED"].includes(order.paymentStatus);
}

/** Allows customers to follow active deliveries while they are still waiting for a rider. */
export function canShowOrderTracking(order: Pick<CustomerOrder, "type" | "status" | "delivery" | "paymentMethod" | "paymentStatus">): boolean {
  if (TERMINAL_ORDER_STATUSES.has(order.status)) return false;
  if (needsStripePayment(order)) return false;
  if (order.type === "PICKUP") return true;
  const delivery = order.delivery;
  if (!delivery) return false;
  return !TERMINAL_DELIVERY_STATUSES.has(delivery.status ?? "");
}

export interface CustomerOrderHistory {
  orders: CustomerOrder[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
}

export interface CustomerOrderSummary {
  counts: { total: number; active: number; completed: number; cancelled: number };
  recentOrders: CustomerOrder[];
}

export interface CustomerPaymentDetails {
  orderId: string;
  orderReference: string;
  paymentMethod: "COD" | "STRIPE";
  paymentStatus: string;
  payableAmount: number;
  currency: "USD";
  collectionStatus: "OUTSTANDING" | "COLLECTED" | "UNVERIFIED" | "NOT_APPLICABLE";
  cashReturnStatus: "NOT_REQUIRED" | "RETURN_DUE" | "RETURNED";
  cashReturnedAt: string | null;
  collectionType: "PICKUP" | "DELIVERY" | null;
  instructions: string;
  collectedAt: string | null;
  history: Array<{
    eventType: string;
    amount: number;
    currency: string;
    paymentMethod: "COD" | "STRIPE";
    previousStatus: string | null;
    newStatus: string;
    occurredAt: string;
  }>;
}

export interface OrderCancellation {
  id: string;
  orderId: string;
  orderReference: string;
  previousOrderStatus: string;
  newOrderStatus: "CANCELLED";
  actorId?: string;
  actorRole: string;
  reason: string;
  occurredAt: string;
  restaurantId?: string;
  deliveryId?: string | null;
  deliveryStatusAtCancellation?: string | null;
  assignmentStatusAtCancellation?: string | null;
  assignedRiderId?: string | null;
  paymentMethod?: "COD" | "STRIPE";
  paymentStatusAtCancellation?: string | null;
  confirmNotHandedOff?: boolean;
}

export interface CustomerRefundRequest {
  id: string;
  orderId: string;
  customerId: string;
  amount: number;
  reason: string;
  status: "PENDING" | "PROCESSING" | "SUCCEEDED" | "FAILED" | "REJECTED";
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  providerRefundId: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReorderResult {
  cart: CustomerCart;
  addedItems: Array<{ menuItemId: string; name: string; quantity: number }>;
  unavailableItems: Array<{ itemName: string; reason: "UNAVAILABLE" }>;
}

export async function createCustomerOrder(input: CustomerOrderInput): Promise<CustomerOrder> {
  const response = await apiClient.post<{ success: boolean; data: CustomerOrder }>("/api/orders", input);
  if (input.paymentMethod === "COD") {
    void refreshCart().catch(() => undefined);
  }
  return response.data;
}

export async function createStripeCheckout(orderId: string): Promise<{ orderId: string; status: string; url: string | null }> {
  const response = await apiClient.post<{
    success: boolean;
    data: { orderId: string; status: string; url: string | null };
  }>(`/api/orders/${encodeURIComponent(orderId)}/checkout`, {});
  return response.data;
}

export type StripePaymentIntentResult = {
  orderId: string;
  status: string;
  clientSecret: string | null;
  customerSessionClientSecret: string | null;
  amount: number;
  currency: string;
  publishableKey: string | null;
};

const pendingPaymentOrders = new Map<string, CustomerOrder>();
const inFlightPaymentIntents = new Map<string, { promise: Promise<StripePaymentIntentResult>; createdAt: number }>();
const INTENT_PREFETCH_TTL_MS = 45_000;

export function cachePendingPaymentOrder(order: CustomerOrder): void {
  pendingPaymentOrders.set(order.id, order);
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(`biteway:pending-order:${order.id}`, JSON.stringify(order));
    } catch {
      // Ignore storage quota errors.
    }
  }
}

export function getCachedPendingPaymentOrder(orderId: string): CustomerOrder | null {
  const inMem = pendingPaymentOrders.get(orderId);
  if (inMem) return inMem;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`biteway:pending-order:${orderId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CustomerOrder;
    if (parsed?.id === orderId) {
      pendingPaymentOrders.set(orderId, parsed);
      return parsed;
    }
  } catch {
    // Ignore malformed storage.
  }
  return null;
}

export function clearCachedPendingPaymentOrder(orderId: string): void {
  pendingPaymentOrders.delete(orderId);
  inFlightPaymentIntents.delete(orderId);
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(`biteway:pending-order:${orderId}`);
    } catch {
      // Ignore storage errors.
    }
  }
}

export function createStripePaymentIntent(orderId: string, forceFresh = false): Promise<StripePaymentIntentResult> {
  const now = Date.now();
  const cached = !forceFresh ? inFlightPaymentIntents.get(orderId) : undefined;
  if (cached && now - cached.createdAt < INTENT_PREFETCH_TTL_MS) {
    return cached.promise;
  }
  const promise = apiClient
    .post<{ success: boolean; data: StripePaymentIntentResult }>(
      `/api/orders/${encodeURIComponent(orderId)}/payment-intent`,
      {}
    )
    .then((response) => response.data)
    .catch((err) => {
      inFlightPaymentIntents.delete(orderId);
      throw err;
    });
  inFlightPaymentIntents.set(orderId, { promise, createdAt: now });
  return promise;
}

export async function confirmStripeOrderPayment(orderId: string): Promise<{
  orderId: string;
  orderReference: string;
  status: string;
  paymentStatus: string;
  confirmed: boolean;
}> {
  const response = await apiClient.post<{
    success: boolean;
    data: {
      orderId: string;
      orderReference: string;
      status: string;
      paymentStatus: string;
      confirmed: boolean;
    };
  }>(`/api/orders/${encodeURIComponent(orderId)}/payment-confirm`, {});
  if (response.data.confirmed || response.data.paymentStatus === "PAID") {
    clearCachedPendingPaymentOrder(orderId);
    void refreshCart().catch(() => undefined);
  }
  return response.data;
}

export async function getCustomerOrder(orderId: string, signal?: AbortSignal): Promise<CustomerOrder> {
  const response = await apiClient.get<{ success: boolean; data: CustomerOrder }>(`/api/orders/${encodeURIComponent(orderId)}`, signal);
  return response.data;
}

export async function getCustomerPaymentDetails(orderId: string, signal?: AbortSignal): Promise<CustomerPaymentDetails> {
  const response = await apiClient.get<{ success: boolean; data: CustomerPaymentDetails }>(`/api/orders/${encodeURIComponent(orderId)}/payment`, signal);
  return response.data;
}

export async function cancelCustomerOrder(orderId: string, reason: string): Promise<OrderCancellation> {
  const response = await apiClient.post<{ success: boolean; data: OrderCancellation }>(
    `/api/orders/${encodeURIComponent(orderId)}/cancel`,
    { reason }
  );
  if (!response.success) throw new Error("Unable to cancel this order.");
  return response.data;
}

export async function getCustomerCancellationHistory(orderId: string, signal?: AbortSignal): Promise<OrderCancellation | null> {
  const response = await apiClient.get<{ success: boolean; data: OrderCancellation | null }>(
    `/api/orders/${encodeURIComponent(orderId)}/cancellation`,
    signal
  );
  return response.data;
}

export async function listCustomerRefundRequests(orderId: string, signal?: AbortSignal): Promise<CustomerRefundRequest[]> {
  const response = await apiClient.get<{ success: boolean; data: CustomerRefundRequest[] }>(
    `/api/orders/${encodeURIComponent(orderId)}/refunds`,
    signal
  );
  return response.data;
}

export async function listCustomerOrders(query: { page?: number; limit?: number; status?: string; type?: string } = {}, signal?: AbortSignal): Promise<CustomerOrderHistory> {
  const parameters = new URLSearchParams();
  if (query.page !== undefined) parameters.set("page", String(query.page));
  if (query.limit !== undefined) parameters.set("limit", String(query.limit));
  if (query.status) parameters.set("status", query.status);
  if (query.type) parameters.set("type", query.type);
  const suffix = parameters.size ? `?${parameters.toString()}` : "";
  const response = await apiClient.get<{
    success: boolean;
    data: CustomerOrder[];
    pagination: CustomerOrderHistory["pagination"];
  }>(`/api/orders${suffix}`, signal);
  return { orders: response.data, pagination: response.pagination };
}

export async function getCustomerOrderSummary(signal?: AbortSignal): Promise<CustomerOrderSummary> {
  const response = await apiClient.get<{ success: boolean; data: CustomerOrderSummary }>("/api/orders/summary", signal);
  return response.data;
}

export async function reorderCustomerOrder(orderId: string): Promise<ReorderResult> {
  const response = await apiClient.post<{ success: boolean; data: ReorderResult }>(`/api/orders/${encodeURIComponent(orderId)}/reorder`, {});
  return response.data;
}
