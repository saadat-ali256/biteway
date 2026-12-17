export type AuthErrorCode =
  | "VALIDATION_ERROR"
  | "DUPLICATE_KEY"
  | "AUTHENTICATION_REQUIRED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INVALID_CREDENTIALS"
  | "EMAIL_NOT_VERIFIED"
  | "EMAIL_DELIVERY_UNAVAILABLE"
  | "OTP_INVALID"
  | "OTP_EXPIRED"
  | "RATE_LIMITED"
  | "CSRF_INVALID"
  | "AUTH_CONFIGURATION_ERROR";

export class AuthError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: AuthErrorCode,
    message: string,
    public readonly fields?: string[]
  ) {
    super(message);
    this.name = "AuthError";
  }
}
