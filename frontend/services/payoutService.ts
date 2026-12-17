import { apiClient } from "@/services/apiClient";

export type PayoutMethodType = "BANK_IBAN" | "EASYPAISA" | "JAZZCASH";
export type PayoutAccountType = "SAVINGS" | "CURRENT" | "MOBILE_WALLET";
export type PayoutLifecycleStatus = "PENDING" | "APPROVED" | "PROCESSING" | "PAID" | "REJECTED" | "FAILED";

export interface PayoutAccountRecord {
  id: string;
  ownerRole: "RESTAURANT_OWNER" | "RIDER";
  methodType: PayoutMethodType;
  accountType: PayoutAccountType;
  accountHolderName: string;
  bankName: string;
  maskedAccountNumber: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PayoutAccountSnapshot {
  methodType: PayoutMethodType;
  accountType: PayoutAccountType;
  accountHolderName: string;
  bankName: string;
  maskedAccountNumber: string;
}

export interface RiderWalletData {
  rider: { id: string; name: string; email: string };
  wallet: {
    currency: "USD";
    deliveredCount: number;
    totalEarningsCents: number;
    availableBalanceCents: number;
    pendingBalanceCents: number;
    processingCashoutsCents: number;
    totalPaidCents: number;
    codSummary: {
      totalCollectedCents: number;
      confirmedReturnsCents: number;
      pendingReturnsCents: number;
      unreconciledCodHeldCents: number;
    };
    minCashoutCents: number;
    maxCashoutCents: number;
  };
  requests: Array<{
    id: string;
    recipientType: "RIDER";
    amountCents: number;
    currency: "USD";
    status: PayoutLifecycleStatus;
    note: string;
    payoutAccountId: string | null;
    payoutAccountSnapshot: PayoutAccountSnapshot | null;
    transferMode: "MANUAL" | "PROVIDER";
    payoutMethod: string | null;
    payoutReference: string | null;
    failureReason: string | null;
    reviewReason: string | null;
    requestedAt: string;
    approvedAt: string | null;
    processingAt: string | null;
    paidAt: string | null;
  }>;
  ledgerEntries: Array<{
    id: string;
    entryType: string;
    paymentChannel: string;
    amountCents: number;
    description: string;
    referenceId: string | null;
    occurredAt: string;
  }>;
  pagination: { page: number; limit: number; total: number; totalPages: number; hasNextPage: boolean; hasPreviousPage: boolean };
}

export interface AdminUnifiedPayoutItem {
  id: string;
  recipientType: "RESTAURANT" | "RIDER";
  recipientId: string;
  recipientName: string;
  recipientEmail: string;
  recipientPhone: string | null;
  recipientAccountStatus: string;
  recipientProfileStatus: string;
  recipientAvailabilityStatus: string | null;
  amountCents: number;
  currency: "USD";
  status: PayoutLifecycleStatus;
  note: string;
  payoutAccountSnapshot: PayoutAccountSnapshot | null;
  transferMode: "MANUAL" | "PROVIDER";
  payoutMethod: string | null;
  payoutReference: string | null;
  reviewReason: string | null;
  failureReason: string | null;
  requestedAt: string;
  approvedAt: string | null;
  processingAt: string | null;
  paidAt: string | null;
  reviewedAt: string | null;
  availableBalanceCents: number;
  history: Array<{ status: string; actorRole: string; at: string; reason: string | null }>;
}

export interface AdminUnifiedPayoutResponse {
  providerCapabilities: Record<
    PayoutMethodType,
    { methodType: PayoutMethodType; providerName: string; automatedTransferSupported: boolean; configured: boolean; mode: "PROVIDER" | "MANUAL"; reason: string }
  >;
  requests: AdminUnifiedPayoutItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number; hasNextPage: boolean; hasPreviousPage: boolean };
}

function accountBasePath(scope: "restaurant" | "rider"): string {
  return scope === "restaurant" ? "/api/restaurant-owner/payout-accounts" : "/api/rider/payout-accounts";
}

export async function listPayoutAccounts(scope: "restaurant" | "rider", signal?: AbortSignal): Promise<PayoutAccountRecord[]> {
  const res = await apiClient.get<{ success: boolean; data: PayoutAccountRecord[] }>(accountBasePath(scope), signal);
  return res.data;
}

export async function createPayoutAccount(
  scope: "restaurant" | "rider",
  input: {
    methodType: PayoutMethodType;
    accountType?: PayoutAccountType;
    accountHolderName: string;
    bankName?: string;
    accountNumber: string;
    isDefault?: boolean;
  }
): Promise<PayoutAccountRecord> {
  const res = await apiClient.post<{ success: boolean; data: PayoutAccountRecord }>(accountBasePath(scope), input);
  return res.data;
}

export async function updatePayoutAccount(
  scope: "restaurant" | "rider",
  accountId: string,
  input: Record<string, unknown>
): Promise<PayoutAccountRecord> {
  const res = await apiClient.patch<{ success: boolean; data: PayoutAccountRecord }>(`${accountBasePath(scope)}/${encodeURIComponent(accountId)}`, input);
  return res.data;
}

export async function setDefaultPayoutAccount(scope: "restaurant" | "rider", accountId: string): Promise<PayoutAccountRecord> {
  const res = await apiClient.post<{ success: boolean; data: PayoutAccountRecord }>(`${accountBasePath(scope)}/${encodeURIComponent(accountId)}/default`, {});
  return res.data;
}

export async function deletePayoutAccount(scope: "restaurant" | "rider", accountId: string): Promise<void> {
  await apiClient.delete(`${accountBasePath(scope)}/${encodeURIComponent(accountId)}`);
}

export async function getRiderWallet(page = 1, signal?: AbortSignal): Promise<RiderWalletData> {
  const res = await apiClient.get<{ success: boolean; data: RiderWalletData }>(`/api/rider/wallet?page=${page}&limit=15`, signal);
  return res.data;
}

export async function submitRiderCashout(input: {
  amountCents: number;
  payoutAccountId: string;
  note?: string;
  requestId: string;
}) {
  const res = await apiClient.post<{ success: boolean; data: RiderWalletData["requests"][number] }>("/api/rider/payouts", input);
  return res.data;
}

export async function listAdminAllPayouts(
  query: { recipientType?: string; status?: string; page?: number; limit?: number },
  signal?: AbortSignal
): Promise<AdminUnifiedPayoutResponse> {
  const params = new URLSearchParams();
  if (query.recipientType) params.set("recipientType", query.recipientType);
  if (query.status) params.set("status", query.status);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const res = await apiClient.get<{ success: boolean; data: AdminUnifiedPayoutResponse }>(`/api/admin/payouts?${params.toString()}`, signal);
  return res.data;
}

export async function updateAdminPayoutLifecycle(
  recipientType: "RESTAURANT" | "RIDER",
  payoutId: string,
  body: { action: "APPROVE" | "PROCESS" | "MARK_PAID" | "REJECT" | "MARK_FAILED"; transactionReference?: string; reason?: string }
) {
  const res = await apiClient.post<{ success: boolean; data: unknown }>(
    `/api/admin/payouts/${recipientType}/${encodeURIComponent(payoutId)}/status`,
    body
  );
  return res.data;
}
