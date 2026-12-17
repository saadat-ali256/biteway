export type CommunityErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "FORBIDDEN"
  | "RATE_LIMITED"
  | "MAINTENANCE_MODE"
  | "STORAGE_UNAVAILABLE";

export class CommunityError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: CommunityErrorCode,
    message: string,
    public readonly fields?: string[]
  ) {
    super(message);
    this.name = "CommunityError";
  }
}
