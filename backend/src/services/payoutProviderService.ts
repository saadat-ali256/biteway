export type SupportedProviderMethod = "BANK_IBAN" | "EASYPAISA" | "JAZZCASH";

export interface PayoutProviderCapability {
  methodType: SupportedProviderMethod;
  providerName: string;
  automatedTransferSupported: boolean;
  configured: boolean;
  mode: "PROVIDER" | "MANUAL";
  reason: string;
}

export function getPayoutProviderCapabilities(): Record<SupportedProviderMethod, PayoutProviderCapability> {
  const easypaisaConfigured = Boolean(process.env.EASYPAISA_DISBURSEMENT_API_KEY && process.env.EASYPAISA_MERCHANT_ID);
  const jazzcashConfigured = Boolean(process.env.JAZZCASH_DISBURSEMENT_API_KEY && process.env.JAZZCASH_MERCHANT_ID);
  const bankConfigured = Boolean(process.env.PAKISTAN_BANK_PAYOUT_API_KEY && process.env.PAKISTAN_BANK_PAYOUT_ENDPOINT);

  return {
    BANK_IBAN: {
      methodType: "BANK_IBAN",
      providerName: "Raast / IBFT Bank Transfer",
      automatedTransferSupported: bankConfigured,
      configured: bankConfigured,
      mode: bankConfigured ? "PROVIDER" : "MANUAL",
      reason: bankConfigured
        ? "Bank disbursement API credentials configured."
        : "No automated bank payout API credentials configured. Super Admin must execute a manual bank/IBAN transfer and record the bank transaction reference."
    },
    EASYPAISA: {
      methodType: "EASYPAISA",
      providerName: "Easypaisa Disbursement",
      automatedTransferSupported: easypaisaConfigured,
      configured: easypaisaConfigured,
      mode: easypaisaConfigured ? "PROVIDER" : "MANUAL",
      reason: easypaisaConfigured
        ? "Easypaisa disbursement credentials configured."
        : "No Easypaisa disbursement API credentials configured. Super Admin must transfer manually and enter the Easypaisa transaction ID."
    },
    JAZZCASH: {
      methodType: "JAZZCASH",
      providerName: "JazzCash Disbursement",
      automatedTransferSupported: jazzcashConfigured,
      configured: jazzcashConfigured,
      mode: jazzcashConfigured ? "PROVIDER" : "MANUAL",
      reason: jazzcashConfigured
        ? "JazzCash disbursement credentials configured."
        : "No JazzCash disbursement API credentials configured. Super Admin must transfer manually and enter the JazzCash transaction ID."
    }
  };
}
