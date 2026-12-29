import { apiClient, resolveApiUrl } from "./apiClient";

export interface RestaurantMarketingSlotDto {
  id: string;
  restaurantId: string;
  restaurantName?: string;
  title: string;
  mediaType: "IMAGE" | "VIDEO";
  mediaUrl: string;
  durationWeeks: number;
  feeCents: number;
  status: "PENDING_PAYMENT" | "ACTIVE" | "PAUSED" | "ENDED";
  paymentStatus: "UNPAID" | "PAID";
  startsAt: string;
  endsAt: string | null;
  createdAt: string;
}

export interface OwnedMarketingOverview {
  slots: RestaurantMarketingSlotDto[];
  activeSlotCount: number;
  maxSlots: number;
  isFull: boolean;
  weeklyFeeCents: number;
}

async function unwrap<T>(promise: Promise<{ success: boolean; message?: string; data: T }>): Promise<T> {
  const response = await promise;
  if (!response.success) throw new Error(response.message || "Request failed.");
  return response.data;
}

export function listOwnedMarketing(): Promise<OwnedMarketingOverview> {
  return unwrap(apiClient.get<{ success: boolean; data: OwnedMarketingOverview }>("/api/restaurant-owner/marketing"));
}

export function getOwnedMarketingSlot(slotId: string): Promise<RestaurantMarketingSlotDto> {
  return unwrap(
    apiClient.get<{ success: boolean; data: RestaurantMarketingSlotDto }>(
      `/api/restaurant-owner/marketing/${encodeURIComponent(slotId)}`
    )
  );
}

export function payOwnedMarketingSlot(
  slotId: string,
  payload: { paymentIntentId: string; cardholderName?: string; last4?: string }
): Promise<RestaurantMarketingSlotDto> {
  return unwrap(
    apiClient.post<{ success: boolean; data: RestaurantMarketingSlotDto }>(
      `/api/restaurant-owner/marketing/${encodeURIComponent(slotId)}/pay`,
      payload
    )
  );
}

export function toggleOwnedMarketingSlot(slotId: string, active: boolean): Promise<RestaurantMarketingSlotDto> {
  return unwrap(
    apiClient.patch<{ success: boolean; data: RestaurantMarketingSlotDto }>(
      `/api/restaurant-owner/marketing/${encodeURIComponent(slotId)}`,
      { active }
    )
  );
}

export async function createOwnedMarketingSlot(input: {
  title: string;
  mediaType: "IMAGE" | "VIDEO";
  durationWeeks: number;
  file: File;
}): Promise<RestaurantMarketingSlotDto> {
  const csrfRes = await fetch(resolveApiUrl("/api/auth/csrf"), {
    credentials: "include",
    cache: "no-store"
  });
  const csrfData = (await csrfRes.json()) as { data?: { csrfToken?: string } };
  const csrfToken = csrfData.data?.csrfToken;
  if (!csrfToken) throw new Error("Unable to get security token.");

  const form = new FormData();
  form.append("title", input.title);
  form.append("mediaType", input.mediaType);
  form.append("durationWeeks", String(input.durationWeeks));
  form.append("file", input.file);

  const res = await fetch(resolveApiUrl("/api/restaurant-owner/marketing"), {
    method: "POST",
    credentials: "include",
    headers: {
      Accept: "application/json",
      "X-CSRF-Token": csrfToken
    },
    body: form
  });
  const json = (await res.json()) as { success?: boolean; message?: string; data?: RestaurantMarketingSlotDto };
  if (!res.ok || !json.success || !json.data) {
    throw new Error(json.message || "Unable to create marketing slot.");
  }
  return json.data;
}
