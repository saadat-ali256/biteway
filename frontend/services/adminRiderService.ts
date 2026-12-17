import { apiAssetUrl, apiClient, ApiError } from "@/services/apiClient";
import type { PaginationMetadata } from "@/types/api";
import type { RiderProfile, RiderReview, RiderStatus, RiderSummary } from "@/types/adminRider";

export async function listAdminRiders(input: { page: number; limit: number; search?: string; status?: RiderStatus; availability?: "OFFLINE" | "ONLINE" | "BUSY" }, signal?: AbortSignal) {
  const query = new URLSearchParams({ page: String(input.page), limit: String(input.limit) });
  if (input.search) query.set("search", input.search);
  if (input.status) query.set("status", input.status);
  if (input.availability) query.set("availability", input.availability);
  const response = await apiClient.get<any>(`/api/admin/riders/availability?${query}`, signal);
  if (!response?.success || !Array.isArray(response.data) || !response.pagination || !response.summary) {
    throw new ApiError("The rider management API returned invalid data.");
  }
  return { riders: response.data as RiderProfile[], pagination: response.pagination as PaginationMetadata, summary: response.summary as RiderSummary };
}

export async function getAdminRider(id: string, signal?: AbortSignal): Promise<RiderProfile> {
  const response = await apiClient.get<any>(`/api/admin/riders/${encodeURIComponent(id)}`, signal);
  if (!response?.success || !response.data) throw new ApiError("The rider management API returned invalid details.");
  return response.data as RiderProfile;
}

export async function getRiderHistory(id: string): Promise<RiderReview[]> {
  const response = await apiClient.get<any>(`/api/admin/riders/${encodeURIComponent(id)}/history`);
  if (!response?.success || !Array.isArray(response.data)) throw new ApiError("The rider history API returned invalid data.");
  return response.data as RiderReview[];
}

export async function approveAdminRider(id: string, notes?: string): Promise<RiderProfile> {
  const response = await apiClient.post<any>(`/api/admin/riders/${encodeURIComponent(id)}/approve`, notes ? { notes } : {});
  if (!response?.success || !response.data) throw new ApiError("The rider approval API returned invalid data.");
  return response.data as RiderProfile;
}

export async function rejectAdminRider(id: string, reason: string): Promise<RiderProfile> {
  const response = await apiClient.post<any>(`/api/admin/riders/${encodeURIComponent(id)}/reject`, { reason });
  if (!response?.success || !response.data) throw new ApiError("The rider rejection API returned invalid data.");
  return response.data as RiderProfile;
}

export async function suspendAdminRider(id: string, reason: string): Promise<RiderProfile> {
  const response = await apiClient.post<any>(`/api/admin/riders/${encodeURIComponent(id)}/suspend`, { reason });
  if (!response?.success || !response.data) throw new ApiError("The rider suspension API returned invalid data.");
  return response.data as RiderProfile;
}

export async function reactivateAdminRider(id: string, notes?: string): Promise<RiderProfile> {
  const response = await apiClient.post<any>(`/api/admin/riders/${encodeURIComponent(id)}/reactivate`, notes ? { notes } : {});
  if (!response?.success || !response.data) throw new ApiError("The rider reactivation API returned invalid data.");
  return response.data as RiderProfile;
}

export function riderDocumentUrl(riderId: string, documentId: string): string {
  return apiAssetUrl(`/api/admin/riders/${encodeURIComponent(riderId)}/documents/${encodeURIComponent(documentId)}`);
}
