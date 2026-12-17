export type AdminRestaurantErrorCode = "VALIDATION_ERROR" | "NOT_FOUND" | "INVALID_STATUS_TRANSITION";

export class AdminRestaurantError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: AdminRestaurantErrorCode,
    message: string,
    public readonly fields?: string[]
  ) {
    super(message);
    this.name = "AdminRestaurantError";
  }
}
