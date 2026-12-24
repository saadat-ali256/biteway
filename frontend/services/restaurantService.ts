import { apiClient } from "@/services/apiClient";
import type { ApiResponse, PaginationMetadata, Restaurant, RestaurantDiscoveryResult, RestaurantMenu, RestaurantMenuItem } from "@/types/api";

export interface RestaurantDiscoveryOptions {
  page?: number;
  limit?: number;
  search?: string;
  cuisineCategory?: string;
  location?: string;
  latitude?: number;
  longitude?: number;
  sortBy?: "name" | "createdAt" | "distance";
  sortOrder?: "asc" | "desc";
}

export interface PublicHighlightReview {
  id: string;
  restaurantId: string;
  restaurantName: string;
  customerName: string;
  rating: number;
  comment: string;
  restaurantReply: string | null;
  createdAt: string;
}

export interface PublicHighlightsResult {
  recommendedRestaurants: Restaurant[];
  trendingDishes: Array<{ menu: RestaurantMenu; item: RestaurantMenuItem; orderedQty: number }>;
  recentReviews: PublicHighlightReview[];
}

function isRestaurant(value: unknown): value is Restaurant {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const restaurant = value as Record<string, unknown>;
  return typeof restaurant._id === "string" &&
    typeof restaurant.name === "string" &&
    typeof restaurant.address === "string" &&
    (restaurant.cuisineCategory === undefined || restaurant.cuisineCategory === null || typeof restaurant.cuisineCategory === "string") &&
    (restaurant.operatingHours === undefined || restaurant.operatingHours === null || typeof restaurant.operatingHours === "string") &&
    (restaurant.status === "PENDING" || restaurant.status === "APPROVED" || restaurant.status === "ACTIVE") &&
    typeof restaurant.isAvailable === "boolean" &&
    (restaurant.logoUrl === null || typeof restaurant.logoUrl === "string") &&
    (restaurant.coverImageUrl === null || typeof restaurant.coverImageUrl === "string") &&
    (restaurant.description === undefined ||
      restaurant.description === null ||
      typeof restaurant.description === "string");
}

function isPaginationMetadata(value: unknown): value is PaginationMetadata {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const pagination = value as Record<string, unknown>;
  return Number.isSafeInteger(pagination.page) &&
    Number.isSafeInteger(pagination.limit) &&
    Number.isSafeInteger(pagination.total) &&
    Number.isSafeInteger(pagination.totalPages) &&
    typeof pagination.hasNextPage === "boolean" &&
    typeof pagination.hasPreviousPage === "boolean";
}

export async function getRestaurantPage(
  options: RestaurantDiscoveryOptions = {},
  signal?: AbortSignal
): Promise<RestaurantDiscoveryResult> {
  const query = new URLSearchParams();
  if (options.page !== undefined) query.set("page", String(options.page));
  if (options.limit !== undefined) query.set("limit", String(options.limit));
  if (options.search) query.set("search", options.search);
  if (options.cuisineCategory) query.set("cuisineCategory", options.cuisineCategory);
  if (options.location) query.set("location", options.location);
  if (typeof options.latitude === "number" && typeof options.longitude === "number") {
    query.set("latitude", String(options.latitude));
    query.set("longitude", String(options.longitude));
  }
  if (options.sortBy) query.set("sortBy", options.sortBy);
  if (options.sortOrder) query.set("sortOrder", options.sortOrder);
  const queryString = query.toString();
  const suffix = queryString ? `?${queryString}` : "";
  const response = await apiClient.get<ApiResponse<unknown>>(`/api/restaurants${suffix}`, signal);
  const pagination = response?.pagination;

  if (typeof response !== "object" || response === null ||
    response.success !== true ||
    typeof response.message !== "string" ||
    !Array.isArray(response.data) ||
    !isPaginationMetadata(pagination)) {
    throw new Error("The restaurant API returned an unexpected response.");
  }

  if (!response.data.every(isRestaurant)) {
    throw new Error("The restaurant API returned invalid restaurant data.");
  }

  return { restaurants: response.data, pagination };
}

export async function getRestaurants(signal?: AbortSignal): Promise<Restaurant[]> {
  const result = await getRestaurantPage({}, signal);
  return result.restaurants;
}

export async function getRestaurantMenu(
  restaurantId: string,
  signalOrCoords?: AbortSignal | { latitude: number; longitude: number } | null,
  signalArg?: AbortSignal
): Promise<RestaurantMenu> {
  const isSignal = signalOrCoords instanceof AbortSignal;
  const coords = !isSignal && signalOrCoords ? signalOrCoords : null;
  const signal = isSignal ? signalOrCoords : signalArg;
  const qs = coords ? `?latitude=${encodeURIComponent(String(coords.latitude))}&longitude=${encodeURIComponent(String(coords.longitude))}` : "";
  const response = await apiClient.get<ApiResponse<RestaurantMenu>>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu${qs}`, signal);
  if (!response.success || !response.data || !Array.isArray(response.data.items)) {
    throw new Error("The restaurant menu API returned an unexpected response.");
  }
  return response.data;
}

export async function getRestaurantHighlights(
  signalOrCoords?: AbortSignal | { latitude: number; longitude: number } | null,
  signalArg?: AbortSignal
): Promise<PublicHighlightsResult> {
  const isSignal = signalOrCoords instanceof AbortSignal;
  const coords = !isSignal && signalOrCoords ? signalOrCoords : null;
  const signal = isSignal ? signalOrCoords : signalArg;
  const qs = coords ? `?latitude=${encodeURIComponent(String(coords.latitude))}&longitude=${encodeURIComponent(String(coords.longitude))}` : "";
  const response = await apiClient.get<ApiResponse<PublicHighlightsResult>>(`/api/restaurants/highlights${qs}`, signal);
  if (!response.success || !response.data) {
    throw new Error("The highlights API returned an unexpected response.");
  }
  return response.data;
}
