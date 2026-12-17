import { apiClient } from "./apiClient";

export interface FavoriteRestaurantSummary {
  id: string;
  name: string;
  cuisineType: string;
  logoImageUrl: string | null;
  averageRating: number;
  reviewCount: number;
  deliveryArea: string | null;
  defaultPrepMinutes: number | null;
}

export interface FavoriteMenuItemSummary {
  id: string;
  restaurantId: string;
  restaurantName: string;
  name: string;
  priceCents: number;
  discountPercent: number;
  imageUrl: string | null;
  category: string;
}

export interface RecentlyViewedSummary {
  itemType: "RESTAURANT" | "MENU_ITEM";
  id: string;
  restaurantId?: string;
  name: string;
  subtitle: string;
  priceCents?: number;
  imageUrl: string | null;
  viewedAt: string;
}

export interface RecommendedDishSummary {
  id: string;
  restaurantId: string;
  restaurantName: string;
  name: string;
  priceCents: number;
  discountPercent: number;
  imageUrl: string | null;
  dietaryTags: string[];
  cuisineTags: string[];
}

export interface CustomerPreferencesDashboard {
  favoriteRestaurantIds: string[];
  favoriteMenuItemIds: string[];
  favoriteRestaurants: FavoriteRestaurantSummary[];
  favoriteMenuItems: FavoriteMenuItemSummary[];
  recentlyViewed: RecentlyViewedSummary[];
  dietaryPreferences: string[];
  preferredCuisines: string[];
  preferredMaxBudgetCents: number | null;
  privacySettings: {
    trackRecentlyViewed: boolean;
    allowPersonalizedRecommendations: boolean;
  };
  recommendedDishes: RecommendedDishSummary[];
}

async function unwrap<T>(promise: Promise<{ success: boolean; message?: string; data: T }>): Promise<T> {
  const response = await promise;
  if (!response.success) throw new Error(response.message || "Request failed.");
  return response.data;
}

export function getCustomerPreferencesDashboard(): Promise<CustomerPreferencesDashboard> {
  return unwrap(apiClient.get<{ success: boolean; data: CustomerPreferencesDashboard }>("/api/customer/dashboard"));
}

export function updateCustomerPreferences(payload: {
  dietaryPreferences?: string[];
  preferredCuisines?: string[];
  preferredMaxBudgetCents?: number | null;
  privacySettings?: {
    trackRecentlyViewed?: boolean;
    allowPersonalizedRecommendations?: boolean;
  };
}): Promise<CustomerPreferencesDashboard> {
  return unwrap(apiClient.patch<{ success: boolean; data: CustomerPreferencesDashboard }>("/api/customer/dashboard/preferences", payload));
}

export function toggleFavoriteRestaurant(restaurantId: string): Promise<{ restaurantId: string; isFavorite: boolean; favoriteRestaurantIds: string[] }> {
  return unwrap(
    apiClient.post<{ success: boolean; data: { restaurantId: string; isFavorite: boolean; favoriteRestaurantIds: string[] } }>(
      `/api/customer/dashboard/favorites/restaurants/${encodeURIComponent(restaurantId)}`,
      {}
    )
  );
}

export function toggleFavoriteMenuItem(menuItemId: string): Promise<{ menuItemId: string; isFavorite: boolean; favoriteMenuItemIds: string[] }> {
  return unwrap(
    apiClient.post<{ success: boolean; data: { menuItemId: string; isFavorite: boolean; favoriteMenuItemIds: string[] } }>(
      `/api/customer/dashboard/favorites/menu-items/${encodeURIComponent(menuItemId)}`,
      {}
    )
  );
}

export function recordRecentlyViewed(itemType: "RESTAURANT" | "MENU_ITEM", itemId: string): Promise<{ recorded: boolean }> {
  return unwrap(
    apiClient.post<{ success: boolean; data: { recorded: boolean } }>("/api/customer/dashboard/recently-viewed", {
      itemType,
      itemId
    })
  );
}

export function clearRecentlyViewed(): Promise<{ cleared: boolean }> {
  return unwrap(apiClient.delete<{ success: boolean; data: { cleared: boolean } }>("/api/customer/dashboard/recently-viewed"));
}
