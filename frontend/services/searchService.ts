import { apiClient } from "@/services/apiClient";
import type { PaginationMetadata, Restaurant, RestaurantMenuItem } from "@/types/api";

async function unwrap<T>(request: Promise<{ data: T }>): Promise<T> {
  const response = await request;
  return response.data;
}

export type GlobalSearchScope =
  | "all"
  | "restaurants"
  | "dishes"
  | "categories"
  | "ingredients"
  | "posts"
  | "profiles"
  | "hashtags"
  | "offers";

export type GlobalSearchSort =
  | "relevance"
  | "rating"
  | "price-low"
  | "price-high"
  | "newest"
  | "popular";

export interface GlobalSearchRestaurant extends Restaurant {
  averageRating: number | null;
  reviewCount: number;
}

export interface GlobalSearchDishItem extends RestaurantMenuItem {
  stockQuantity?: number | null;
  ingredients?: string[];
  cuisineTags?: string[];
  dietaryTags?: string[];
  spiceLevel?: "MILD" | "MEDIUM" | "HOT" | null;
}

export interface GlobalSearchDishResult {
  restaurant: {
    id: string;
    name: string;
    description: string | null;
    address: string;
    cuisineCategory: string | null;
    operatingHours: string | null;
    status: "APPROVED" | "ACTIVE";
    isAvailable: boolean;
    averageRating: number | null;
    reviewCount: number;
    logoUrl: string | null;
    coverImageUrl: string | null;
  };
  item: GlobalSearchDishItem;
}

export interface GlobalSearchCategoryResult {
  id: string;
  name: string;
  kind: "CUISINE" | "CATEGORY";
  restaurantCount: number;
  dishCount: number;
}

export interface GlobalSearchIngredientResult {
  id: string;
  name: string;
  kind: "INGREDIENT" | "DIETARY";
  dishCount: number;
  sampleDishes: string[];
}

export interface GlobalSearchPostResult {
  id: string;
  caption: string;
  hashtags: string[];
  taggedRestaurantId: string | null;
  taggedRestaurantName: string | null;
  images: Array<{ url: string; thumbnailUrl: string }>;
  likesCount: number;
  commentsCount: number;
  createdAt: string;
  author: {
    displayName: string;
    username: string;
    communityRole: string;
    avatarUrl: string | null;
  } | null;
}

export interface GlobalSearchProfileResult {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  communityRole: string;
  avatarUrl: string | null;
  followersCount: number;
  postsCount: number;
  linkedRestaurantId: string | null;
}

export interface GlobalSearchHashtagResult {
  id: string;
  tag: string;
  postsCount: number;
  isFeatured: boolean;
  isTrendingPinned: boolean;
}

export interface GlobalSearchOfferResult {
  id: string;
  source: "DEAL" | "HOMEPAGE_PROMOTION";
  title: string;
  description: string;
  badgeText: string;
  discountPercent: number;
  restaurantId: string | null;
  restaurantName: string | null;
  linkUrl: string;
}

export interface GlobalSearchResponse {
  query: string;
  scope: GlobalSearchScope;
  sort: GlobalSearchSort;
  detectedLanguage: "english" | "roman_urdu" | "urdu";
  didYouMean: string | null;
  appliedHints: {
    aiEnhanced: boolean;
    maxPriceCents: number | null;
    spicePreference: "MILD" | "MEDIUM" | "HOT" | null;
    typoMatches: string[];
    wantsCheapest: boolean;
  };
  counts: {
    restaurants: number;
    dishes: number;
    categories: number;
    ingredients: number;
    posts: number;
    profiles: number;
    hashtags: number;
    offers: number;
    total: number;
  };
  pagination: PaginationMetadata;
  results: {
    restaurants: GlobalSearchRestaurant[];
    dishes: GlobalSearchDishResult[];
    categories: GlobalSearchCategoryResult[];
    ingredients: GlobalSearchIngredientResult[];
    posts: GlobalSearchPostResult[];
    profiles: GlobalSearchProfileResult[];
    hashtags: GlobalSearchHashtagResult[];
    offers: GlobalSearchOfferResult[];
  };
}

export interface SearchSuggestionItem {
  label: string;
  type: string;
  query: string;
  subtitle?: string;
  href: string;
}

export interface SearchSuggestionsResponse {
  query: string;
  didYouMean: string | null;
  suggestions: SearchSuggestionItem[];
  recent: Array<{ query: string; searchedAt: string }>;
  trending: Array<{ label: string; query: string; count?: number }>;
}

export interface GlobalSearchQueryParams {
  q?: string;
  type?: GlobalSearchScope;
  sort?: GlobalSearchSort;
  cuisine?: string;
  category?: string;
  dietary?: string;
  restaurantId?: string;
  minPriceCents?: number;
  maxPriceCents?: number;
  minRating?: number;
  availableOnly?: boolean;
  ai?: boolean;
  latitude?: number;
  longitude?: number;
  page?: number;
  limit?: number;
}

const LOCAL_RECENT_KEY = "biteway_recent_searches_v1";

export function readLocalRecentSearches(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === "string" && x.trim().length >= 2).slice(0, 8);
  } catch {
    return [];
  }
}

export function saveLocalRecentSearch(query: string): void {
  if (typeof window === "undefined") return;
  const clean = query.trim().slice(0, 100);
  if (clean.length < 2) return;
  try {
    const existing = readLocalRecentSearches().filter((item) => item.toLowerCase() !== clean.toLowerCase());
    window.localStorage.setItem(LOCAL_RECENT_KEY, JSON.stringify([clean, ...existing].slice(0, 8)));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearLocalRecentSearches(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LOCAL_RECENT_KEY);
  } catch {
    // Ignore
  }
}

export function searchGlobal(params: GlobalSearchQueryParams, signal?: AbortSignal): Promise<GlobalSearchResponse> {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.type && params.type !== "all") qs.set("type", params.type);
  if (params.sort && params.sort !== "relevance") qs.set("sort", params.sort);
  if (params.cuisine) qs.set("cuisine", params.cuisine);
  if (params.category) qs.set("category", params.category);
  if (params.dietary) qs.set("dietary", params.dietary);
  if (params.restaurantId) qs.set("restaurantId", params.restaurantId);
  if (params.minPriceCents !== undefined) qs.set("minPriceCents", String(params.minPriceCents));
  if (params.maxPriceCents !== undefined) qs.set("maxPriceCents", String(params.maxPriceCents));
  if (params.minRating !== undefined && params.minRating > 0) qs.set("minRating", String(params.minRating));
  if (params.availableOnly) qs.set("availableOnly", "true");
  if (params.ai === false) qs.set("ai", "false");
  if (typeof params.latitude === "number" && typeof params.longitude === "number") {
    qs.set("latitude", String(params.latitude));
    qs.set("longitude", String(params.longitude));
  }
  if (params.page && params.page > 1) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));

  const query = qs.toString();
  return unwrap(apiClient.get<{ success: boolean; data: GlobalSearchResponse }>(`/api/search${query ? `?${query}` : ""}`, signal));
}

export function getSearchSuggestions(
  q: string,
  signalOrCoords?: AbortSignal | { latitude: number; longitude: number } | null,
  signalArg?: AbortSignal
): Promise<SearchSuggestionsResponse> {
  const isSignal = signalOrCoords instanceof AbortSignal;
  const coords = !isSignal && signalOrCoords ? signalOrCoords : null;
  const signal = isSignal ? signalOrCoords : signalArg;
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (coords) {
    params.set("latitude", String(coords.latitude));
    params.set("longitude", String(coords.longitude));
  }
  const qs = params.toString() ? `?${params.toString()}` : "";
  return unwrap(
    apiClient.get<{ success: boolean; data: SearchSuggestionsResponse }>(`/api/search/suggestions${qs}`, signal)
  );
}

export function clearRecentSearches(): Promise<{ cleared: boolean }> {
  return unwrap(apiClient.delete<{ success: boolean; data: { cleared: boolean } }>("/api/search/recent"));
}
