export type RiderErrorCode = "VALIDATION_ERROR" | "NOT_FOUND" | "CONFLICT" | "INVALID_STATUS_TRANSITION" | "DOCUMENT_NOT_FOUND" | "ASSIGNMENT_EXPIRED" | "FORBIDDEN" | "CASH_LEDGER_BUSY" | "CASH_LEDGER_LOCK_EXPIRED" | "IDEMPOTENCY_CONFLICT" | "PAYMENT_PROVIDER_UNAVAILABLE" | "MAINTENANCE_MODE" | "CANCELLATION_CLEANUP_FAILED";

export class RiderError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: RiderErrorCode,
    message: string,
    public readonly fields?: string[]
  ) {
    super(message);
    this.name = "RiderError";
  }
}
