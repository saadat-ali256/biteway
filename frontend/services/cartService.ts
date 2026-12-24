import { apiClient } from "@/services/apiClient";
import type { ApiResponse, CartCustomizationSelectionInput, CustomerCart } from "@/types/api";

export const CUSTOMER_CART_UPDATED_EVENT = "biteway:customer-cart-updated";
export const CUSTOMER_CART_AUTO_CLEARED_EVENT = "biteway:customer-cart-auto-cleared";

export interface CartLocationSyncResult {
  cleared: boolean;
  outOfRadius?: boolean;
  reason: string | null;
  previousRestaurantName: string | null;
  cart: CustomerCart;
}

function publishCart(cart: CustomerCart): CustomerCart {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<CustomerCart>(CUSTOMER_CART_UPDATED_EVENT, { detail: cart }));
  }
  return cart;
}

export async function getCart(signal?: AbortSignal): Promise<CustomerCart> {
  const response = await apiClient.get<ApiResponse<CustomerCart>>("/api/customer/cart", signal);
  return response.data;
}

export async function refreshCart(signal?: AbortSignal): Promise<CustomerCart> {
  return publishCart(await getCart(signal));
}

export async function addCartItem(
  menuItemId: string,
  quantity = 1,
  options?: { selections?: CartCustomizationSelectionInput[]; specialInstructions?: string }
): Promise<CustomerCart> {
  const response = await apiClient.post<ApiResponse<CustomerCart>>("/api/customer/cart/items", {
    menuItemId,
    quantity,
    ...(options?.selections !== undefined ? { selections: options.selections } : {}),
    ...(options?.specialInstructions !== undefined ? { specialInstructions: options.specialInstructions } : {})
  });
  return publishCart(response.data);
}

export async function addCartItemFromRestaurant(
  menuItemId: string,
  quantity: number,
  restaurantId: string,
  restaurantName: string,
  confirmSwitch: (currentRestaurantName: string, nextRestaurantName: string) => Promise<boolean>,
  options?: { selections?: CartCustomizationSelectionInput[]; specialInstructions?: string }
): Promise<CustomerCart | null> {
  const cart = await getCart();
  if (cart.items.length > 0 && cart.restaurant?.id !== restaurantId) {
    const currentRestaurantName = cart.restaurant?.name || "another restaurant";
    if (!await confirmSwitch(currentRestaurantName, restaurantName)) {
      return null;
    }
    await clearCart();
  }
  return addCartItem(menuItemId, quantity, options);
}

export async function updateCartItem(
  itemKey: string,
  payload: number | { quantity?: number; selections?: CartCustomizationSelectionInput[]; specialInstructions?: string }
): Promise<CustomerCart> {
  const body = typeof payload === "number" ? { quantity: payload } : payload;
  const response = await apiClient.patch<ApiResponse<CustomerCart>>(`/api/customer/cart/items/${encodeURIComponent(itemKey)}`, body);
  return publishCart(response.data);
}

export async function confirmCartPrices(): Promise<CustomerCart> {
  const response = await apiClient.post<ApiResponse<CustomerCart>>("/api/customer/cart/confirm-prices", {});
  return publishCart(response.data);
}

export async function removeCartItem(itemKey: string): Promise<CustomerCart> {
  const response = await apiClient.delete<ApiResponse<CustomerCart>>(`/api/customer/cart/items/${encodeURIComponent(itemKey)}`);
  return publishCart(response.data);
}

export async function clearCart(): Promise<CustomerCart> {
  const response = await apiClient.delete<ApiResponse<CustomerCart>>("/api/customer/cart");
  return publishCart(response.data);
}

export async function syncCartWithLocation(
  latitude: number,
  longitude: number,
  options?: { dryRun?: boolean }
): Promise<CartLocationSyncResult> {
  const response = await apiClient.post<ApiResponse<CartLocationSyncResult>>("/api/customer/cart/sync-location", {
    latitude,
    longitude,
    ...(options?.dryRun ? { dryRun: true } : {})
  });
  if (!options?.dryRun || response.data.cleared) {
    publishCart(response.data.cart);
  }
  if (response.data.cleared && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(CUSTOMER_CART_AUTO_CLEARED_EVENT, {
        detail: {
          reason: response.data.reason,
          previousRestaurantName: response.data.previousRestaurantName
        }
      })
    );
  }
  return response.data;
}
