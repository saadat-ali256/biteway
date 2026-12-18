import { apiClient } from "@/services/apiClient";
import type { ApiResponse, CustomerCart } from "@/types/api";

export const CUSTOMER_CART_UPDATED_EVENT = "biteway:customer-cart-updated";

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

export async function addCartItem(menuItemId: string, quantity = 1): Promise<CustomerCart> {
  const response = await apiClient.post<ApiResponse<CustomerCart>>("/api/customer/cart/items", { menuItemId, quantity });
  return publishCart(response.data);
}

export async function addCartItemFromRestaurant(
  menuItemId: string,
  quantity: number,
  restaurantId: string,
  restaurantName: string,
  confirmSwitch: (currentRestaurantName: string, nextRestaurantName: string) => Promise<boolean>
): Promise<CustomerCart | null> {
  const cart = await getCart();
  if (cart.items.length > 0 && cart.restaurant?.id !== restaurantId) {
    const currentRestaurantName = cart.restaurant?.name || "another restaurant";
    if (!await confirmSwitch(currentRestaurantName, restaurantName)) {
      return null;
    }
    await clearCart();
  }
  return addCartItem(menuItemId, quantity);
}

export async function updateCartItem(menuItemId: string, quantity: number): Promise<CustomerCart> {
  const response = await apiClient.patch<ApiResponse<CustomerCart>>(`/api/customer/cart/items/${encodeURIComponent(menuItemId)}`, { quantity });
  return publishCart(response.data);
}

export async function removeCartItem(menuItemId: string): Promise<CustomerCart> {
  const response = await apiClient.delete<ApiResponse<CustomerCart>>(`/api/customer/cart/items/${encodeURIComponent(menuItemId)}`);
  return publishCart(response.data);
}

export async function clearCart(): Promise<CustomerCart> {
  const response = await apiClient.delete<ApiResponse<CustomerCart>>("/api/customer/cart");
  return publishCart(response.data);
}
