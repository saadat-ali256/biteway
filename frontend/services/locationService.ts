import { apiClient } from "@/services/apiClient";

export interface GeocodedAddressResult {
  displayName: string;
  streetAddress: string;
  area: string;
  city: string;
  country: string;
  postalCode: string;
  latitude: number;
  longitude: number;
  source: "nominatim" | "fallback";
}

export interface ConfirmedCustomerLocation {
  latitude: number;
  longitude: number;
  displayAddress: string;
  streetAddress: string;
  houseNumber: string;
  apartment: string;
  area: string;
  city: string;
  country: string;
  postalCode: string;
  deliveryInstructions: string;
  confirmedAt: string;
  source: "gps" | "search" | "map_pin";
}

export async function searchAddressSuggestions(
  query: string,
  signal?: AbortSignal,
  limit = 6,
  bias?: { latitude: number; longitude: number } | null
): Promise<{ results: GeocodedAddressResult[]; unavailable: boolean }> {
  const clean = query.trim();
  if (clean.length < 2) {
    return { results: [], unavailable: false };
  }
  const qs = new URLSearchParams({ q: clean, limit: String(limit) });
  if (bias) {
    qs.set("latitude", String(bias.latitude));
    qs.set("longitude", String(bias.longitude));
  }
  const response = await apiClient.get<{
    success: boolean;
    data: { results: GeocodedAddressResult[]; unavailable: boolean };
  }>(`/api/locations/search?${qs.toString()}`, signal);
  return response.data;
}

export async function reverseGeocodeLocation(
  latitude: number,
  longitude: number,
  signal?: AbortSignal
): Promise<{ location: GeocodedAddressResult; unavailable: boolean }> {
  const qs = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude)
  });
  const response = await apiClient.get<{
    success: boolean;
    data: { location: GeocodedAddressResult; unavailable: boolean };
  }>(`/api/locations/reverse?${qs.toString()}`, signal);
  return response.data;
}

export interface DeliveryEligibilityResult {
  eligible: boolean;
  distanceKm: number | null;
  effectiveRadiusKm: number;
  matchedBranchId: string | null;
  matchedBranchName: string | null;
  reason: string | null;
}

export async function checkRestaurantDeliveryEligibility(
  restaurantId: string,
  latitude: number,
  longitude: number,
  signal?: AbortSignal
): Promise<DeliveryEligibilityResult> {
  const qs = new URLSearchParams({
    restaurantId,
    latitude: String(latitude),
    longitude: String(longitude)
  });
  const response = await apiClient.get<{
    success: boolean;
    data: DeliveryEligibilityResult;
  }>(`/api/locations/eligibility?${qs.toString()}`, signal);
  return response.data;
}

export function formatConfirmedLocationSummary(loc: ConfirmedCustomerLocation): string {
  const prefix = [loc.houseNumber, loc.streetAddress || loc.displayAddress].filter(Boolean).join(", ");
  const middle = [loc.apartment, loc.area, loc.city].filter(Boolean).join(", ");
  const full = [prefix, middle].filter(Boolean).join(" — ");
  return full || loc.displayAddress || `${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}`;
}

export async function getSavedCustomerLocation(signal?: AbortSignal): Promise<ConfirmedCustomerLocation | null> {
  const response = await apiClient.get<{
    success: boolean;
    data: { confirmedLocation: ConfirmedCustomerLocation | null };
  }>("/api/locations/customer", signal);
  return response.data?.confirmedLocation ?? null;
}

export async function saveCustomerLocation(
  location: ConfirmedCustomerLocation
): Promise<ConfirmedCustomerLocation | null> {
  const response = await apiClient.patch<{
    success: boolean;
    data: { confirmedLocation: ConfirmedCustomerLocation | null };
  }>("/api/locations/customer", location);
  return response.data?.confirmedLocation ?? null;
}
