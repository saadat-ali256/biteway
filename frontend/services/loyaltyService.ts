import { apiClient } from "./apiClient";

export interface LoyaltyTransaction {
  id: string;
  type: "EARN" | "REDEEM" | "ADJUST";
  points: number;
  balanceAfter: number;
  source: string;
  description: string;
  orderId: string | null;
  createdAt: string;
}

export interface LoyaltySummary {
  balance: number;
  lifetimeEarned: number;
  lifetimeRedeemed: number;
  transactions: LoyaltyTransaction[];
  marketing: {
    promotionalEmail: boolean;
    promotionalPush: boolean;
    abandonedCartEmail: boolean;
    consentVersion: string;
    consentUpdatedAt: string | null;
  };
}

async function unwrap<T>(promise: Promise<{ success: boolean; message?: string; data: T }>): Promise<T> {
  const response = await promise;
  if (!response.success) throw new Error(response.message || "Request failed.");
  return response.data;
}

export function getLoyaltySummary(): Promise<LoyaltySummary> {
  return unwrap(apiClient.get<{ success: boolean; data: LoyaltySummary }>("/api/customer/loyalty"));
}

export function redeemLoyaltyPoints(points: number, idempotencyKey: string): Promise<{ balance: number; redeemedPoints: number; creditCents: number; alreadyApplied: boolean }> {
  return unwrap(apiClient.post<{ success: boolean; data: { balance: number; redeemedPoints: number; creditCents: number; alreadyApplied: boolean } }>("/api/customer/loyalty/redeem", { points, idempotencyKey }));
}

export function getReferralDetails(): Promise<{ code: string; expiresAt: string; rewardedCount: number }> {
  return unwrap(apiClient.get<{ success: boolean; data: { code: string; expiresAt: string; rewardedCount: number } }>("/api/customer/loyalty/referral"));
}

export function applyReferralCode(code: string): Promise<{ applied: boolean; expiresAt: string }> {
  return unwrap(apiClient.post<{ success: boolean; data: { applied: boolean; expiresAt: string } }>("/api/customer/loyalty/referral/apply", { code }));
}

export function updateMarketingPreferences(input: {
  promotionalEmail: boolean;
  promotionalPush: boolean;
  abandonedCartEmail: boolean;
}): Promise<LoyaltySummary["marketing"]> {
  return unwrap(apiClient.patch<{ success: boolean; data: LoyaltySummary["marketing"] }>("/api/customer/loyalty/marketing", input));
}
