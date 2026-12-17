export type AdminCustomerErrorCode = "VALIDATION_ERROR" | "NOT_FOUND" | "INVALID_STATUS_TRANSITION";

export class AdminCustomerError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: AdminCustomerErrorCode,
    message: string,
    public readonly fields?: string[]
  ) {
    super(message);
    this.name = "AdminCustomerError";
  }
}
