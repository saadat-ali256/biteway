import { apiClient } from "@/services/apiClient";

export interface SavedPaymentCard {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  isDefault: boolean;
}

export async function listSavedPaymentCards(signal?: AbortSignal): Promise<SavedPaymentCard[]> {
  const response = await apiClient.get<{ success: boolean; data: { cards: SavedPaymentCard[] } }>(
    "/api/customer/payment-methods",
    signal
  );
  if (!response.success || !Array.isArray(response.data.cards)) {
    throw new Error("Unable to load saved cards.");
  }
  return response.data.cards;
}

export async function createCardSetupIntent(): Promise<{ clientSecret: string; publishableKey: string }> {
  const response = await apiClient.post<{
    success: boolean;
    data: { clientSecret: string; publishableKey: string };
  }>("/api/customer/payment-methods/setup-intent", {});
  if (!response.success || !response.data.clientSecret || !response.data.publishableKey) {
    throw new Error("Secure card setup is unavailable.");
  }
  return response.data;
}

export async function completeCardSetup(setupIntentId: string): Promise<SavedPaymentCard> {
  const response = await apiClient.post<{ success: boolean; data: SavedPaymentCard }>(
    "/api/customer/payment-methods/setup-intent/complete",
    { setupIntentId }
  );
  if (!response.success) throw new Error("Unable to finish saving this card.");
  return response.data;
}

export async function setDefaultSavedCard(paymentMethodId: string): Promise<void> {
  const response = await apiClient.patch<{ success: boolean }>(
    `/api/customer/payment-methods/${encodeURIComponent(paymentMethodId)}/default`,
    {}
  );
  if (!response.success) throw new Error("Unable to update your default card.");
}

export async function removeSavedCard(paymentMethodId: string): Promise<void> {
  const response = await apiClient.delete<{ success: boolean }>(
    `/api/customer/payment-methods/${encodeURIComponent(paymentMethodId)}`
  );
  if (!response.success) throw new Error("Unable to remove this card.");
}
