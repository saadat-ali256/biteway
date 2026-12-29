import { apiBaseUrl, apiClient } from "./apiClient";
import type { RestaurantMenu, RestaurantMenuItem } from "@/types/api";

export interface PublicMenuCatalogResult {
  items: Array<{ restaurant: RestaurantMenu["restaurant"] & { _id?: string }; item: RestaurantMenuItem }>;
  categories: string[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface PlatformConfig {
  deliveryFeeCents: number;
  platformFeePercent: number;
  orderingEnabled: boolean;
  maintenanceMessage: string;
  stripeEnabled?: boolean;
}

export interface CouponValidationResult {
  couponId: string;
  code: string;
  title?: string;
  description: string;
  discountType: "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
  discountValue: number;
  discountCents: number;
}

export interface PublicProductDeal {
  offerId: string;
  title: string;
  discountType: "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
  discountValue: number;
  originalPriceCents: number;
  discountCents: number;
  finalPriceCents: number;
  expiresAt: string | null;
  productId: string;
  productName: string;
  productDescription: string;
  category: string | null;
  restaurantId: string;
  restaurantName: string;
  restaurantAddress: string;
  imageUrl: string | null;
}

export interface OwnedProductDeal {
  id: string;
  code: string;
  title: string;
  description: string;
  discountType: "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
  discountValue: number;
  productIds: string[];
  categories: string[];
  startsAt: string;
  expiresAt: string | null;
  reviewStatus: "PENDING" | "APPROVED" | "REJECTED";
  reviewReason: string;
  isActive: boolean;
  usedCount: number;
}

export interface AdminCoupon {
  id: string;
  code: string;
  title?: string;
  description: string;
  discountType: "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
  discountValue: number;
  minOrderCents: number;
  maxDiscountCents: number | null;
  restaurantId: string | null;
  productIds?: string[];
  categories?: string[];
  startsAt?: string;
  expiresAt: string | null;
  usageLimit: number | null;
  perCustomerUsageLimit?: number | null;
  usedCount: number;
  isActive: boolean;
  isProductDeal?: boolean;
  reviewStatus?: "PENDING" | "APPROVED" | "REJECTED";
  reviewReason?: string;
  createdAt: string;
}

export interface CustomerReview {
  id: string;
  orderId?: string;
  orderReference: string;
  restaurantId: string;
  menuItemId?: string | null;
  restaurantName?: string;
  customerName?: string;
  rating: number;
  comment: string;
  restaurantReply: string | null;
  repliedAt: string | null;
  status: "VISIBLE" | "HIDDEN";
  createdAt: string;
}

export interface RestaurantReviewsResult {
  averageRating: number | null;
  reviewCount: number;
  reviews: CustomerReview[];
}

export interface RestaurantStaffMember {
  id: string;
  restaurantId: string;
  name: string;
  email: string;
  phone: string;
  staffRole: "MANAGER" | "KITCHEN" | "CASHIER";
  isActive: boolean;
  createdAt: string;
}

export interface PromotionalDeal {
  id: string;
  restaurantId: string;
  restaurantName?: string;
  imageUrl?: string | null;
  title: string;
  description: string;
  badgeText: string;
  discountPercent: number;
  durationWeeks?: number;
  budgetCents: number;
  status: "PENDING_PAYMENT" | "ACTIVE" | "PAUSED" | "ENDED";
  paymentStatus: "UNPAID" | "PAID";
  impressions: number;
  clicks: number;
  ctrPercent: number;
  startsAt: string;
  endsAt: string | null;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  ticketReference?: string;
  userId: string;
  userName?: string;
  userRole: string;
  orderId: string | null;
  orderReference: string | null;
  subject: string;
  category: "ORDER" | "PAYMENT" | "REFUND" | "DELIVERY" | "GENERAL";
  status: "OPEN" | "ESCALATED" | "RESOLVED";
  messages: Array<{ senderRole: "USER" | "AI_ASSISTANT" | "ADMIN"; content: string; at: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUserRecord {
  id: string;
  name: string;
  email: string;
  role: "SUPER_ADMIN" | "ADMIN";
  status: "ACTIVE" | "SUSPENDED";
  permissions: string[];
  createdAt: string;
}

async function unwrap<T>(promise: Promise<{ success: boolean; message?: string; data: T }>): Promise<T> {
  const response = await promise;
  if (!response || !response.success) {
    throw new Error(response?.message || "Request failed.");
  }
  return response.data;
}

export function searchPublicMenu(
  params: { search?: string; category?: string; sort?: string; page?: number; limit?: number; latitude?: number; longitude?: number },
  signal?: AbortSignal
): Promise<PublicMenuCatalogResult> {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.category) qs.set("category", params.category);
  if (params.sort) qs.set("sort", params.sort);
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  if (typeof params.latitude === "number" && typeof params.longitude === "number") {
    qs.set("latitude", String(params.latitude));
    qs.set("longitude", String(params.longitude));
  }
  return unwrap(apiClient.get<{ success: boolean; data: PublicMenuCatalogResult }>(`/api/restaurants/menu-items?${qs.toString()}`, signal));
}

export function getPlatformConfig(signal?: AbortSignal): Promise<PlatformConfig> {
  return unwrap(apiClient.get<{ success: boolean; data: PlatformConfig }>("/api/site-settings/platform-config", signal));
}

export function updatePlatformConfig(input: PlatformConfig): Promise<PlatformConfig> {
  return unwrap(apiClient.patch<{ success: boolean; data: PlatformConfig }>("/api/admin/platform-config", input));
}

export function validateCoupon(code: string): Promise<CouponValidationResult> {
  return unwrap(apiClient.post<{ success: boolean; data: CouponValidationResult }>("/api/orders/validate-coupon", { code }));
}

export function getRestaurantReviews(restaurantId: string, signal?: AbortSignal): Promise<RestaurantReviewsResult> {
  return unwrap(apiClient.get<{ success: boolean; data: RestaurantReviewsResult }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/reviews`, signal));
}

export function submitRestaurantReview(restaurantId: string, rating: number, comment: string): Promise<CustomerReview> {
  return unwrap(apiClient.post<{ success: boolean; data: CustomerReview }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/reviews`, { rating, comment }));
}

export function getOrderReview(orderId: string, signal?: AbortSignal): Promise<CustomerReview | null> {
  return unwrap(apiClient.get<{ success: boolean; data: CustomerReview | null }>(`/api/orders/${encodeURIComponent(orderId)}/review`, signal));
}

export function submitOrderReview(orderId: string, rating: number, comment: string): Promise<CustomerReview> {
  return unwrap(apiClient.post<{ success: boolean; data: CustomerReview }>(`/api/orders/${encodeURIComponent(orderId)}/review`, { rating, comment }));
}

export function listOwnedReviews(): Promise<CustomerReview[]> {
  return unwrap(apiClient.get<{ success: boolean; data: CustomerReview[] }>("/api/restaurant-owner/reviews"));
}

export function replyToReview(reviewId: string, reply: string): Promise<CustomerReview> {
  return unwrap(apiClient.post<{ success: boolean; data: CustomerReview }>(`/api/restaurant-owner/reviews/${encodeURIComponent(reviewId)}/reply`, { reply }));
}

export function listOwnedStaff(): Promise<RestaurantStaffMember[]> {
  return unwrap(apiClient.get<{ success: boolean; data: RestaurantStaffMember[] }>("/api/restaurant-owner/staff"));
}

export function addOwnedStaff(input: { name: string; email: string; phone?: string; staffRole: "MANAGER" | "KITCHEN" | "CASHIER" }): Promise<RestaurantStaffMember> {
  return unwrap(apiClient.post<{ success: boolean; data: RestaurantStaffMember }>("/api/restaurant-owner/staff", input));
}

export function updateOwnedStaff(staffId: string, input: { staffRole?: "MANAGER" | "KITCHEN" | "CASHIER"; isActive?: boolean }): Promise<RestaurantStaffMember> {
  return unwrap(apiClient.patch<{ success: boolean; data: RestaurantStaffMember }>(`/api/restaurant-owner/staff/${encodeURIComponent(staffId)}`, input));
}

export async function removeOwnedStaff(staffId: string): Promise<void> {
  await unwrap(apiClient.delete<{ success: boolean; data: null }>(`/api/restaurant-owner/staff/${encodeURIComponent(staffId)}`));
}

export function getPublicDeals(
  signalOrCoords?: AbortSignal | { latitude: number; longitude: number } | null,
  signalArg?: AbortSignal
): Promise<PromotionalDeal[]> {
  const isSignal = signalOrCoords instanceof AbortSignal;
  const coords = !isSignal && signalOrCoords ? signalOrCoords : null;
  const signal = isSignal ? signalOrCoords : signalArg;
  const qs = coords ? `?latitude=${encodeURIComponent(String(coords.latitude))}&longitude=${encodeURIComponent(String(coords.longitude))}` : "";
  return unwrap(apiClient.get<{ success: boolean; data: PromotionalDeal[] }>(`/api/site-settings/deals${qs}`, signal));
}

export function getPublicProductDeals(
  signalOrCoords?: AbortSignal | { latitude: number; longitude: number } | null,
  signalArg?: AbortSignal
): Promise<PublicProductDeal[]> {
  const isSignal = signalOrCoords instanceof AbortSignal;
  const coords = !isSignal && signalOrCoords ? signalOrCoords : null;
  const signal = isSignal ? signalOrCoords : signalArg;
  const qs = coords ? `?latitude=${encodeURIComponent(String(coords.latitude))}&longitude=${encodeURIComponent(String(coords.longitude))}` : "";
  return unwrap(apiClient.get<{ success: boolean; data: PublicProductDeal[] }>(`/api/site-settings/product-deals${qs}`, signal));
}

export async function trackDeal(dealId: string, type: "impression" | "click"): Promise<void> {
  await unwrap(apiClient.post<{ success: boolean; data: null }>(`/api/site-settings/deals/${encodeURIComponent(dealId)}/track`, { type }));
}

export function listOwnedDeals(): Promise<PromotionalDeal[]> {
  return unwrap(apiClient.get<{ success: boolean; data: PromotionalDeal[] }>("/api/restaurant-owner/deals"));
}

export function createOwnedDeal(input: { title: string; description: string; badgeText: string; discountPercent: number; durationWeeks: number; budgetCents?: number }): Promise<PromotionalDeal> {
  return unwrap(apiClient.post<{ success: boolean; data: PromotionalDeal }>("/api/restaurant-owner/deals", input));
}

export function getOwnedDeal(dealId: string): Promise<PromotionalDeal> {
  return unwrap(apiClient.get<{ success: boolean; data: PromotionalDeal }>(`/api/restaurant-owner/deals/${encodeURIComponent(dealId)}`));
}

export function payOwnedDeal(dealId: string, payload: { cardholderName: string; last4: string; paymentIntentId?: string }): Promise<PromotionalDeal> {
  return unwrap(apiClient.post<{ success: boolean; data: PromotionalDeal }>(`/api/restaurant-owner/deals/${encodeURIComponent(dealId)}/pay`, payload));
}

export function startDealCheckout(dealId: string): Promise<{ dealId: string; status: string; url: string | null }> {
  return unwrap(apiClient.post<{ success: boolean; data: { dealId: string; status: string; url: string | null } }>(`/api/restaurant-owner/deals/${encodeURIComponent(dealId)}/checkout`));
}

export function toggleOwnedDeal(dealId: string, active: boolean): Promise<PromotionalDeal> {
  return unwrap(apiClient.patch<{ success: boolean; data: PromotionalDeal }>(`/api/restaurant-owner/deals/${encodeURIComponent(dealId)}`, { active }));
}

export function listOwnedCoupons(): Promise<AdminCoupon[]> {
  return unwrap(apiClient.get<{ success: boolean; data: AdminCoupon[] }>("/api/restaurant-owner/coupons"));
}

export function createOwnedCoupon(input: Record<string, unknown>): Promise<AdminCoupon> {
  return unwrap(apiClient.post<{ success: boolean; data: AdminCoupon }>("/api/restaurant-owner/coupons", input));
}

export function createOwnedProductDeal(input: Record<string, unknown>): Promise<OwnedProductDeal> {
  return unwrap(apiClient.post<{ success: boolean; data: OwnedProductDeal }>("/api/restaurant-owner/product-deals", input));
}

export function toggleOwnedCoupon(couponId: string, isActive: boolean): Promise<{ id: string; code: string; isActive: boolean }> {
  return unwrap(apiClient.patch<{ success: boolean; data: { id: string; code: string; isActive: boolean } }>(
    `/api/restaurant-owner/coupons/${encodeURIComponent(couponId)}`,
    { isActive }
  ));
}

export function listSupportTickets(): Promise<SupportTicket[]> {
  return unwrap(apiClient.get<{ success: boolean; data: SupportTicket[] }>("/api/support/tickets"));
}

export function createSupportTicket(input: { subject: string; category: string; orderId?: string; message: string }): Promise<SupportTicket> {
  return unwrap(apiClient.post<{ success: boolean; data: SupportTicket }>("/api/support/tickets", input));
}

export function sendSupportMessage(ticketId: string, content: string): Promise<SupportTicket> {
  return unwrap(apiClient.post<{ success: boolean; data: SupportTicket }>(`/api/support/tickets/${encodeURIComponent(ticketId)}/messages`, { content }));
}

export function escalateSupportTicket(ticketId: string): Promise<SupportTicket> {
  return unwrap(apiClient.post<{ success: boolean; data: SupportTicket }>(`/api/support/tickets/${encodeURIComponent(ticketId)}/escalate`));
}

export function listAdminCoupons(): Promise<AdminCoupon[]> {
  return unwrap(apiClient.get<{ success: boolean; data: AdminCoupon[] }>("/api/admin/coupons"));
}

export function createAdminCoupon(input: Record<string, unknown>): Promise<AdminCoupon> {
  return unwrap(apiClient.post<{ success: boolean; data: AdminCoupon }>("/api/admin/coupons", input));
}

export function toggleAdminCoupon(couponId: string, isActive: boolean): Promise<{ id: string; code: string; isActive: boolean }> {
  return unwrap(apiClient.patch<{ success: boolean; data: { id: string; code: string; isActive: boolean } }>(`/api/admin/coupons/${encodeURIComponent(couponId)}`, { isActive }));
}

export function updateAdminCoupon(couponId: string, input: Record<string, unknown>): Promise<AdminCoupon> {
  return unwrap(apiClient.patch<{ success: boolean; data: AdminCoupon }>(`/api/admin/coupons/${encodeURIComponent(couponId)}`, input));
}

export function reviewAdminProductDeal(couponId: string, reviewStatus: "APPROVED" | "REJECTED", reviewReason = ""): Promise<AdminCoupon> {
  return unwrap(apiClient.patch<{ success: boolean; data: AdminCoupon }>(`/api/admin/coupons/${encodeURIComponent(couponId)}/review`, { reviewStatus, reviewReason }));
}

export function deleteAdminCoupon(couponId: string): Promise<{ id: string; deleted: boolean }> {
  return unwrap(apiClient.delete<{ success: boolean; data: { id: string; deleted: boolean } }>(`/api/admin/coupons/${encodeURIComponent(couponId)}`));
}

export interface OfferPerformanceReport {
  total: number;
  active: number;
  scheduled: number;
  expired: number;
  totalOfferUsage: number;
  totalDiscountCents: number;
  ordersUsingOffers: number;
  salesGeneratedCents: number;
  offerPerformance: Array<{ offerId: string; offerTitle: string; usageCount: number; discountCents: number; salesCents: number }>;
  productPerformance: Array<{ menuItemId: string; usageCount: number; discountCents: number }>;
  restaurantPerformance: Array<{ restaurantId: string; usageCount: number; discountCents: number }>;
  customerUsage: Array<{ customerId: string; usageCount: number; discountCents: number }>;
}

export function getAdminOfferPerformance(params: { from?: string; to?: string; restaurantId?: string; offerId?: string; productId?: string } = {}): Promise<OfferPerformanceReport> {
  const query = new URLSearchParams();
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  if (params.restaurantId) query.set("restaurantId", params.restaurantId);
  if (params.offerId) query.set("offerId", params.offerId);
  if (params.productId) query.set("productId", params.productId);
  const suffix = query.size ? `?${query.toString()}` : "";
  return unwrap(apiClient.get<{ success: boolean; data: OfferPerformanceReport }>(`/api/admin/offers/performance${suffix}`));
}

export function listAdminDeals(): Promise<PromotionalDeal[]> {
  return unwrap(apiClient.get<{ success: boolean; data: PromotionalDeal[] }>("/api/admin/deals"));
}

export function updateAdminDeal(dealId: string, input: { status?: string; paymentStatus?: string }): Promise<PromotionalDeal> {
  return unwrap(apiClient.patch<{ success: boolean; data: PromotionalDeal }>(`/api/admin/deals/${encodeURIComponent(dealId)}`, input));
}

export function listAdminReviews(): Promise<CustomerReview[]> {
  return unwrap(apiClient.get<{ success: boolean; data: CustomerReview[] }>("/api/admin/reviews"));
}

export function updateAdminReviewStatus(reviewId: string, status: "VISIBLE" | "HIDDEN"): Promise<CustomerReview> {
  return unwrap(apiClient.patch<{ success: boolean; data: CustomerReview }>(`/api/admin/reviews/${encodeURIComponent(reviewId)}/status`, { status }));
}

export function listAdminSupportTickets(): Promise<SupportTicket[]> {
  return unwrap(apiClient.get<{ success: boolean; data: SupportTicket[] }>("/api/admin/support/tickets"));
}

export function replyAdminSupportTicket(ticketId: string, content: string, resolve: boolean): Promise<SupportTicket> {
  return unwrap(apiClient.post<{ success: boolean; data: SupportTicket }>(`/api/admin/support/tickets/${encodeURIComponent(ticketId)}/reply`, { content, resolve }));
}

export function listAdminUsers(): Promise<AdminUserRecord[]> {
  return unwrap(apiClient.get<{ success: boolean; data: AdminUserRecord[] }>("/api/admin/users"));
}

export function createAdminUser(input: { name: string; email: string; password: string; permissions: string[] }): Promise<AdminUserRecord> {
  return unwrap(apiClient.post<{ success: boolean; data: AdminUserRecord }>("/api/admin/users", input));
}

export function updateAdminUser(userId: string, input: { status?: "ACTIVE" | "SUSPENDED"; permissions?: string[] }): Promise<AdminUserRecord> {
  return unwrap(apiClient.patch<{ success: boolean; data: AdminUserRecord }>(`/api/admin/users/${encodeURIComponent(userId)}`, input));
}

export function adminExportUrl(kind: "orders" | "payments" | "commissions"): string {
  return `${apiBaseUrl}/api/admin/exports/${kind}.csv`;
}

export async function downloadAdminExportCsv(kind: "orders" | "payments" | "commissions"): Promise<void> {
  const response = await fetch(adminExportUrl(kind), { credentials: "include" });
  if (!response.ok) {
    throw new Error(`Unable to export ${kind} CSV (HTTP ${response.status}).`);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `biteway-${kind}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

export interface PlatformFeatureFlags {
  globalSearchEnabled: boolean;
  aiSearchEnabled: boolean;
  aiImageSearchEnabled: boolean;
  aiFoodAssistantEnabled: boolean;
  aiOwnerAssistantEnabled: boolean;
  aiRiderAssistantEnabled: boolean;
  liveChatEnabled: boolean;
  rewardsEnabled: boolean;
}

export interface AiRuntimeConfig {
  enabled: boolean;
  dailyRequestLimitPerUser: number;
  hourlyRequestLimitPerUser: number;
  cacheTtlSeconds: number;
  requestTimeoutMs: number;
}

export interface PublicPlatformFeatures {
  features: PlatformFeatureFlags;
  ai: {
    enabled: boolean;
    configured: boolean;
    provider: string;
    model: string;
  };
}

export interface AdminInfrastructureOverview {
  featureFlags: PlatformFeatureFlags;
  aiRuntimeConfig: AiRuntimeConfig;
  envStatus: {
    provider: string;
    model: string;
    envEnabled: boolean;
    apiKeyConfigured: boolean;
  };
  usage24h: {
    total: number;
    success: number;
    cached: number;
    fallback: number;
    error: number;
    rateLimited: number;
    promptTokens?: number;
    outputTokens?: number;
  };
  recentIssues: Array<{
    id: string;
    feature: string;
    model: string;
    status: string;
    errorCode: string | null;
    latencyMs: number;
    createdAt: string;
  }>;
  recentRequests?: Array<{
    id: string;
    feature: string;
    model: string;
    status: string;
    cached: boolean;
    latencyMs: number;
    promptTokens: number;
    outputTokens: number;
    errorCode: string | null;
    createdAt: string;
  }>;
}

export interface PlatformAnnouncement {
  enabled: boolean;
  text: string;
  linkUrl: string;
  tone: "INFO" | "PROMO" | "WARNING";
}

export interface AdminAuditLogEntry {
  id: string;
  administratorId: string;
  administratorName: string;
  administratorEmail: string;
  administratorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  reason: string;
  at: string;
}

export interface AdminSecurityOverview {
  securityAlerts: {
    alerts: Array<{ id: string; severity: "HIGH" | "MEDIUM" | "INFO"; title: string; count: number; href: string }>;
    counters: {
      suspendedUsers: number;
      suspendedRestaurants: number;
      suspendedRiders: number;
      pendingChatReports: number;
      pendingCommunityReports: number;
      escalatedTickets: number;
      failedDeliveries24h: number;
      aiRateLimited24h: number;
      aiErrors24h: number;
    };
  };
  auditLogs: AdminAuditLogEntry[];
}

export function getPublicAnnouncement(signal?: AbortSignal): Promise<PlatformAnnouncement> {
  return unwrap(apiClient.get<{ success: boolean; data: PlatformAnnouncement }>("/api/site-settings/announcement", signal));
}

export function updateAdminAnnouncement(input: PlatformAnnouncement): Promise<PlatformAnnouncement> {
  return unwrap(apiClient.patch<{ success: boolean; data: PlatformAnnouncement }>("/api/admin/site/announcement", input));
}

export function getAdminAuditAndSecurity(
  params?: { entityType?: string; action?: string; limit?: number },
  signal?: AbortSignal
): Promise<AdminSecurityOverview> {
  const qs = new URLSearchParams();
  if (params?.entityType && params.entityType !== "ALL") qs.set("entityType", params.entityType);
  if (params?.action && params.action !== "ALL") qs.set("action", params.action);
  if (params?.limit) qs.set("limit", String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return unwrap(apiClient.get<{ success: boolean; data: AdminSecurityOverview }>(`/api/admin/audit-logs${suffix}`, signal));
}

let featuresCache: { data: PublicPlatformFeatures; expiresAt: number } | null = null;
let featuresInFlight: Promise<PublicPlatformFeatures> | null = null;

export function getPublicPlatformFeatures(signal?: AbortSignal): Promise<PublicPlatformFeatures> {
  const now = Date.now();
  if (featuresCache && featuresCache.expiresAt > now) {
    return Promise.resolve(featuresCache.data);
  }
  if (!featuresInFlight) {
    featuresInFlight = unwrap(
      apiClient.get<{ success: boolean; data: PublicPlatformFeatures }>("/api/site-settings/features", signal)
    )
      .then((res) => {
        featuresCache = { data: res, expiresAt: Date.now() + 30_000 };
        return res;
      })
      .finally(() => {
        featuresInFlight = null;
      });
  }
  return featuresInFlight;
}

export function getAdminInfrastructure(signal?: AbortSignal): Promise<AdminInfrastructureOverview> {
  return unwrap(apiClient.get<{ success: boolean; data: AdminInfrastructureOverview }>("/api/admin/infrastructure", signal));
}

export function updateAdminInfrastructure(input: {
  featureFlags?: Partial<PlatformFeatureFlags>;
  aiRuntimeConfig?: Partial<AiRuntimeConfig>;
}): Promise<{ featureFlags: PlatformFeatureFlags; aiRuntimeConfig: AiRuntimeConfig }> {
  return unwrap(
    apiClient.patch<{ success: boolean; data: { featureFlags: PlatformFeatureFlags; aiRuntimeConfig: AiRuntimeConfig } }>(
      "/api/admin/infrastructure",
      input
    )
  );
}
