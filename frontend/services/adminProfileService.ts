import { ApiError, apiClient } from "@/services/apiClient";
import type { AuthResponse, AuthUser } from "@/types/auth";

export async function updateMyAdminProfile(input: { name: string; phone: string }): Promise<AuthUser> {
  const response = await apiClient.patch<AuthResponse<{ user: AuthUser }>>("/api/auth/me/profile", input);
  if (!response || response.success !== true || !response.data?.user) {
    throw new ApiError("The profile API returned an unexpected response.");
  }
  return response.data.user;
}
