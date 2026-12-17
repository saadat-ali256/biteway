import { apiClient, ApiError } from "@/services/apiClient";
import type { AuthResponse, AuthUser } from "@/types/auth";

function assertAuthResponse<T>(value: AuthResponse<T>): T {
  if (typeof value !== "object" || value === null || value.success !== true || !("data" in value)) {
    throw new ApiError("The authentication API returned an unexpected response.");
  }
  return value.data;
}

export async function register(input: { name: string; email: string; phone?: string; password: string }): Promise<void> {
  const response = await apiClient.post<AuthResponse<{ email: string; emailVerified: false }>>("/api/auth/register", input);
  assertAuthResponse(response);
}

export async function registerRestaurantOwner(input: {
  name: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
  restaurantName: string;
  restaurantDescription?: string;
  restaurantAddress: string;
  contactPhone?: string;
  contactEmail?: string;
  cuisineCategory?: string;
  operatingHours?: string;
  documents?: Record<string, unknown>;
}): Promise<void> {
  const response = await apiClient.post<AuthResponse<{ email: string; emailVerified: false; status: "PENDING" }>>("/api/auth/restaurant-owner/register", input);
  assertAuthResponse(response);
}

export async function verifyEmail(input: { email: string; otp: string }): Promise<AuthUser> {
  const response = await apiClient.post<AuthResponse<{ user: AuthUser }>>("/api/auth/verify-email", input);
  return assertAuthResponse(response).user;
}

export async function verifyRestaurantOwnerEmail(input: { email: string; otp: string }): Promise<AuthUser> {
  const response = await apiClient.post<AuthResponse<{ user: AuthUser }>>("/api/auth/restaurant-owner/verify-email", input);
  return assertAuthResponse(response).user;
}

export async function registerRider(input: Record<string, unknown>): Promise<void> {
  const response = await apiClient.post<AuthResponse<{ email: string; emailVerified: false; status: "PENDING" }>>("/api/auth/rider/register", input);
  assertAuthResponse(response);
}

export async function verifyRiderEmail(input: { email: string; otp: string }): Promise<AuthUser> {
  const response = await apiClient.post<AuthResponse<{ user: AuthUser }>>("/api/auth/rider/verify-email", input);
  return assertAuthResponse(response).user;
}

export async function resendOtp(input: { email: string; purpose?: "verification" | "password-reset" }): Promise<void> {
  const response = await apiClient.post<AuthResponse<null>>("/api/auth/resend-otp", input);
  assertAuthResponse(response);
}

export async function login(input: {
  emailOrPhone?: string;
  email?: string;
  password: string;
  rememberMe?: boolean;
}): Promise<AuthUser> {
  const response = await apiClient.post<AuthResponse<{ user: AuthUser }>>("/api/auth/login", input);
  return assertAuthResponse(response).user;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const response = await apiClient.post<AuthResponse<null>>("/api/auth/forgot-password", { email });
  assertAuthResponse(response);
}

export async function resetPassword(input: { email: string; otp: string; password: string }): Promise<void> {
  const response = await apiClient.post<AuthResponse<null>>("/api/auth/reset-password", input);
  assertAuthResponse(response);
}

export async function getCurrentUser(signal?: AbortSignal): Promise<AuthUser | null> {
  try {
    const response = await apiClient.get<AuthResponse<{ user: AuthUser }>>("/api/auth/me", signal);
    return assertAuthResponse(response).user;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export async function getRbacContext(signal?: AbortSignal): Promise<{ role: "CUSTOMER" | "RESTAURANT" | "RIDER" | "SUPER_ADMIN"; permissions: string[] } | null> {
  try {
    const response = await apiClient.get<AuthResponse<{ role: "CUSTOMER" | "RESTAURANT" | "RIDER" | "SUPER_ADMIN"; permissions: string[] }>>("/api/auth/rbac", signal);
    return assertAuthResponse(response);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export async function logout(): Promise<void> {
  const response = await apiClient.post<AuthResponse<null>>("/api/auth/logout");
  assertAuthResponse(response);
}

