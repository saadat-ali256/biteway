import { apiClient } from "@/services/apiClient";
import type { CustomizationCategoryType } from "@/types/api";

export interface OwnerCustomizationOption {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  isDefault: boolean;
  isAvailable: boolean;
  isActive: boolean;
  adminDisabled?: boolean;
  adminDisabledReason?: string | null;
  displayOrder: number;
}

export interface OwnerCustomizationGroup {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  categoryType: CustomizationCategoryType;
  selectionType: "SINGLE" | "MULTI";
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  displayOrder: number;
  isActive: boolean;
  adminDisabled: boolean;
  adminDisabledReason?: string | null;
  adminDisabledAt?: string | null;
  options: OwnerCustomizationOption[];
  attachedMenuItemIds: string[];
  attachedMenuItems: Array<{ id: string; name: string }>;
  pricingHistory?: Array<{
    actorRole: string;
    action: string;
    summary: string;
    priceChanges: Array<{ optionName: string; previousPriceCents: number | null; newPriceCents: number | null }>;
    at: string;
  }>;
  updatedAt?: string;
}

export interface OwnerCustomizationGroupInput {
  name: string;
  description?: string;
  categoryType: CustomizationCategoryType;
  selectionType: "SINGLE" | "MULTI";
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  displayOrder?: number;
  isActive: boolean;
  menuItemIds?: string[];
  options: Array<{
    id?: string;
    name: string;
    description?: string;
    priceCents: number;
    isDefault: boolean;
    isAvailable: boolean;
    isActive: boolean;
    displayOrder?: number;
  }>;
}

export interface OwnerMenuItem {
  id: string;
  name: string;
  description: string;
  category: string;
  price: number;
  isAvailable: boolean;
  ingredients?: string[];
  allergens?: string[];
  cuisineTags?: string[];
  dietaryTags?: string[];
  spiceLevel?: "NONE" | "MILD" | "MEDIUM" | "HOT";
  isDeal?: boolean;
  discountPercent?: number;
  addons?: Array<{ name: string; priceCents: number }>;
  customizationGroupIds?: string[];
  imageUrl: string | null;
  updatedAt: string;
}

export interface OwnerOrder {
  id: string;
  orderReference: string;
  status: string;
  type: "DELIVERY" | "PICKUP";
  items: Array<{
    menuItemId?: string | null;
    itemName: string;
    selectedOptions: Array<{ name: string; value: string; additionalPrice: number; categoryType?: string | null }>;
    basePriceCents?: number;
    customizationTotalCents?: number;
    unitTotalBeforeDiscountCents?: number;
    specialInstructions?: string;
    quantity: number;
    unitPrice: number;
    originalUnitPrice?: number;
    itemDiscountCents?: number;
    discountPercent?: number;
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
    discountCents: number;
    items: Array<{ menuItemId: string; originalLineTotalCents: number; discountCents: number; finalLineTotalCents: number }>;
  }>;
  total: number;
  paymentMethod: "COD" | "STRIPE";
  paymentStatus: string;
  collectionStatus: "OUTSTANDING" | "COLLECTED" | "UNVERIFIED" | "NOT_APPLICABLE";
  collectionType: "DELIVERY" | "PICKUP" | null;
  collectedAt: string | null;
  canCancel: boolean;
  cancellation: { previousOrderStatus: string; actorRole: string; reason: string; occurredAt: string } | null;
  stageTimes: Array<{ key: string; label: string; at: string | null; state: "COMPLETED" | "CURRENT" }>;
  deliveryInstructions?: string;
  estimatedPrepMinutes?: number | null;
  scheduledFor?: string | null;
  hasAssignedRider?: boolean;
  deliveryStatus?: string | null;
  branchName?: string | null;
  branchAddress?: string | null;
  createdAt: string;
}

export interface PickupCashCollection {
  paymentMethod: "COD";
  paymentStatus: "PAID";
  payableAmount: number;
  currency: "USD";
  collectionStatus: "COLLECTED";
  collectedAt: string;
}

export type MenuItemInput = {
  name: string;
  description: string;
  category: string;
  price: number;
  isAvailable: boolean;
  ingredients?: string[];
  allergens?: string[];
  cuisineTags?: string[];
  dietaryTags?: string[];
  spiceLevel?: "NONE" | "MILD" | "MEDIUM" | "HOT";
  isDeal?: boolean;
  discountPercent?: number;
  addons?: Array<{ name: string; priceCents: number }>;
  customizationGroupIds?: string[];
  image?: { fileName: string; mimeType: string; base64: string };
};

export async function getOwnedMenu() {
  const response = await apiClient.get<{ success: boolean; data: { restaurant: { id: string; name: string }; items: OwnerMenuItem[]; categories: string[] } }>("/api/restaurant-owner/menu");
  return response.data;
}

export async function getAdminRestaurantMenu(restaurantId: string, signal?: AbortSignal) {
  const response = await apiClient.get<{
    success: boolean;
    data: { restaurant: { id: string; name: string }; items: OwnerMenuItem[]; categories: string[] };
  }>(`/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management/menu`, signal);
  return response.data;
}

export async function createMenuCategory(category: string) {
  const response = await apiClient.post<{
    success: boolean;
    data: { categories: string[]; created: boolean };
  }>("/api/restaurant-owner/menu/categories", { category });
  if (!response.success || !Array.isArray(response.data?.categories) ||
      !response.data.categories.every((value) => typeof value === "string")) {
    throw new Error("The menu category API returned an unexpected response.");
  }
  return response.data;
}

export async function createAdminMenuCategory(restaurantId: string, category: string) {
  const response = await apiClient.post<{
    success: boolean;
    data: { categories: string[]; created: boolean };
  }>(`/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management/menu/categories`, { category });
  if (!response.success || !Array.isArray(response.data?.categories) ||
      !response.data.categories.every((value) => typeof value === "string")) {
    throw new Error("The restaurant menu category API returned an unexpected response.");
  }
  return response.data;
}

export async function createMenuItem(input: MenuItemInput) {
  const response = await apiClient.post<{ success: boolean; data: OwnerMenuItem }>("/api/restaurant-owner/menu", input);
  return response.data;
}

export async function createAdminMenuItem(restaurantId: string, input: MenuItemInput) {
  const response = await apiClient.post<{ success: boolean; data: OwnerMenuItem }>(
    `/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management/menu/items`,
    input
  );
  return response.data;
}

export async function updateMenuItem(id: string, input: Partial<MenuItemInput>) {
  const response = await apiClient.patch<{ success: boolean; data: OwnerMenuItem }>(`/api/restaurant-owner/menu/${encodeURIComponent(id)}`, input);
  return response.data;
}

export async function updateAdminMenuItem(restaurantId: string, id: string, input: Partial<MenuItemInput>) {
  const response = await apiClient.patch<{ success: boolean; data: OwnerMenuItem }>(
    `/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management/menu/items/${encodeURIComponent(id)}`,
    input
  );
  return response.data;
}

export async function deactivateMenuItem(id: string, permanent = false) {
  await apiClient.delete<{ success: boolean }>(`/api/restaurant-owner/menu/${encodeURIComponent(id)}${permanent ? "?permanent=true" : ""}`);
}

export async function bulkUpdateMenuItems(input: { itemIds: string[]; isAvailable?: boolean; discountPercent?: number }) {
  const response = await apiClient.post<{ success: boolean; data: { matchedCount: number; modifiedCount: number } }>(
    "/api/restaurant-owner/menu/bulk",
    input
  );
  return response.data;
}

export async function getOwnedOrders(signal?: AbortSignal): Promise<OwnerOrder[]> {
  const response = await apiClient.get<{ success: boolean; data: OwnerOrder[] }>("/api/restaurant-owner/orders", signal);
  return response.data;
}

export async function getAdminRestaurantOrders(restaurantId: string, signal?: AbortSignal): Promise<OwnerOrder[]> {
  const response = await apiClient.get<{ success: boolean; data: OwnerOrder[] }>(
    `/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management/orders`,
    signal
  );
  return response.data;
}

export async function updateOwnedOrderStatus(orderId: string, status: string, estimatedPrepMinutes?: number): Promise<OwnerOrder> {
  const response = await apiClient.patch<{ success: boolean; data: OwnerOrder }>(
    `/api/restaurant-owner/orders/${encodeURIComponent(orderId)}/status`,
    { status, ...(estimatedPrepMinutes ? { estimatedPrepMinutes } : {}) }
  );
  return response.data;
}

export async function updateAdminRestaurantOrderStatus(restaurantId: string, orderId: string, status: string): Promise<OwnerOrder> {
  const response = await apiClient.patch<{ success: boolean; data: OwnerOrder }>(
    `/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management/orders/${encodeURIComponent(orderId)}/status`,
    { status }
  );
  return response.data;
}

export async function cancelAdminRestaurantOrder(orderId: string, reason: string, confirmNotHandedOff: boolean) {
  const response = await apiClient.post<{ success: boolean; data: unknown }>(
    `/api/admin/orders/${encodeURIComponent(orderId)}/cancel`,
    { reason, confirmNotHandedOff }
  );
  if (!response.success) throw new Error("Unable to cancel this restaurant order.");
  return response.data;
}

export async function confirmPickupCashCollection(orderId: string, collectedAmount: number): Promise<PickupCashCollection> {
  const response = await apiClient.post<{ success: boolean; data: PickupCashCollection }>(
    `/api/restaurant-owner/orders/${encodeURIComponent(orderId)}/pickup-payment`,
    { collectedAmount }
  );
  if (!response.success) throw new Error("Unable to record pickup cash collection.");
  return response.data;
}

export async function cancelOwnedOrder(orderId: string, reason: string) {
  const response = await apiClient.post<{ success: boolean; data: {
    id: string;
    orderId: string;
    orderReference: string;
    previousOrderStatus: string;
    newOrderStatus: "CANCELLED";
    actorRole: string;
    reason: string;
    occurredAt: string;
  } }>(`/api/restaurant-owner/orders/${encodeURIComponent(orderId)}/cancel`, { reason });
  if (!response.success) throw new Error("Unable to cancel this order.");
  return response.data;
}

export async function getOwnedCustomizationGroups(): Promise<{ groups: OwnerCustomizationGroup[] }> {
  const response = await apiClient.get<{ success: boolean; data: { groups: OwnerCustomizationGroup[] } }>("/api/restaurant-owner/customizations");
  return response.data;
}

export async function getAdminManagedCustomizationGroups(restaurantId: string): Promise<{ groups: OwnerCustomizationGroup[] }> {
  const response = await apiClient.get<{ success: boolean; data: { groups: OwnerCustomizationGroup[] } }>(
    `/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management/customizations`
  );
  return response.data;
}

export async function createOwnedCustomizationGroup(input: OwnerCustomizationGroupInput): Promise<OwnerCustomizationGroup> {
  const response = await apiClient.post<{ success: boolean; data: OwnerCustomizationGroup }>("/api/restaurant-owner/customizations", input);
  return response.data;
}

export async function createAdminManagedCustomizationGroup(restaurantId: string, input: OwnerCustomizationGroupInput): Promise<OwnerCustomizationGroup> {
  const response = await apiClient.post<{ success: boolean; data: OwnerCustomizationGroup }>(
    `/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management/customizations`,
    input
  );
  return response.data;
}

export async function updateOwnedCustomizationGroup(groupId: string, input: Partial<OwnerCustomizationGroupInput>): Promise<OwnerCustomizationGroup> {
  const response = await apiClient.patch<{ success: boolean; data: OwnerCustomizationGroup }>(
    `/api/restaurant-owner/customizations/${encodeURIComponent(groupId)}`,
    input
  );
  return response.data;
}

export async function updateAdminManagedCustomizationGroup(restaurantId: string, groupId: string, input: Partial<OwnerCustomizationGroupInput>): Promise<OwnerCustomizationGroup> {
  const response = await apiClient.patch<{ success: boolean; data: OwnerCustomizationGroup }>(
    `/api/admin/restaurants/${encodeURIComponent(restaurantId)}/management/customizations/${encodeURIComponent(groupId)}`,
    input
  );
  return response.data;
}

export async function deleteOwnedCustomizationGroup(groupId: string): Promise<{ id: string; deleted: boolean }> {
  const response = await apiClient.delete<{ success: boolean; data: { id: string; deleted: boolean } }>(
    `/api/restaurant-owner/customizations/${encodeURIComponent(groupId)}`
  );
  return response.data;
}
