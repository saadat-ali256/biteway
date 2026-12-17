import { apiClient, ApiError, resolveApiUrl } from "@/services/apiClient";
import type {
  CommunityAnnouncement,
  CommunityHashtagItem,
  CommunityPagination,
  CommunityPost,
  CommunityProfile,
  CommunityReportStatus
} from "@/types/community";

interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data: T;
  pagination?: CommunityPagination;
}

export interface AdminCommunityOverview {
  stats: {
    totalCommunityUsers: number;
    totalCustomers: number;
    totalRestaurantOwners: number;
    totalRiders: number;
    totalPublishedPosts: number;
    totalPosts: number;
    totalUploadedImages: number;
    totalActiveImages: number;
    totalComments: number;
    totalLikes: number;
    totalFollowers: number;
    totalFollowing: number;
    totalReports: number;
    pendingReports: number;
    suspendedUsers: number;
    restrictedUsers: number;
  };
  activity: {
    daily: { posts: number; comments: number; likes: number };
    weekly: { posts: number; comments: number; likes: number };
    monthly: { posts: number; comments: number; likes: number };
    chart: Array<{ date: string; posts: number; comments: number; likes: number }>;
  };
  recentPosts: CommunityPost[];
  recentUsers: CommunityProfile[];
  pendingReportsList: Array<{
    id: string;
    targetType: string;
    targetId: string;
    category: string;
    status: string;
    description: string;
    createdAt: string;
  }>;
  recentModerationActions: Array<{
    id: string;
    targetType: string;
    targetId: string;
    action: string;
    reason: string;
    createdAt: string;
  }>;
}

export interface AdminCommunitySettings {
  publicFeedVisible: boolean;
  maxImageSizeMb: number;
  maxImagesPerPost: number;
  allowedImageFormats: string[];
  maxCaptionLength: number;
  allowComments: boolean;
  postingPermissions: {
    customer: boolean;
    restaurantOwner: boolean;
    rider: boolean;
  };
  allowFollows: boolean;
  blockedHashtags: string[];
  maxHashtagsPerPost: number;
  blockedKeywords: string[];
  autoHideOnReportCount: number;
  rateLimits: {
    postsPerHour: number;
    commentsPerHour: number;
    likesPerMinute: number;
    reportsPerHour: number;
  };
  announcementBanner: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  updatedAt: string;
}

async function uploadAdminMultipart<T>(path: string, file: File, reason: string): Promise<T> {
  const csrf = await apiClient.get<{ success: boolean; data?: { csrfToken?: string } }>("/api/auth/csrf");
  const csrfToken = csrf.data?.csrfToken;
  if (!csrfToken) throw new ApiError("Missing security token.");
  const form = new FormData();
  form.append("image", file);
  form.append("reason", reason);
  const res = await fetch(resolveApiUrl(path), {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json", "X-CSRF-Token": csrfToken },
    body: form
  });
  const payload = await res.json();
  if (!res.ok || !payload?.success) {
    throw new ApiError(payload?.message || "Upload failed.", res.status);
  }
  return payload.data as T;
}

export async function getAdminCommunityOverview(signal?: AbortSignal): Promise<AdminCommunityOverview> {
  const res = await apiClient.get<ApiEnvelope<AdminCommunityOverview>>("/api/admin/community/overview", signal);
  return res.data;
}

export async function adminListProfiles(params: { search?: string; role?: string; status?: string; page?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.role) qs.set("role", params.role);
  if (params.status) qs.set("status", params.status);
  if (params.page) qs.set("page", String(params.page));
  const res = await apiClient.get<ApiEnvelope<CommunityProfile[]>>(`/api/admin/community/profiles${qs.size ? `?${qs.toString()}` : ""}`);
  return { profiles: res.data, pagination: res.pagination! };
}

export async function adminGetProfileDetail(profileId: string) {
  const res = await apiClient.get<ApiEnvelope<any>>(`/api/admin/community/profiles/${encodeURIComponent(profileId)}`);
  return res.data;
}

export async function adminUpdateProfile(profileId: string, body: { displayName?: string; username?: string; bio?: string; isSuggested?: boolean; reason?: string }) {
  const res = await apiClient.patch<ApiEnvelope<CommunityProfile>>(`/api/admin/community/profiles/${encodeURIComponent(profileId)}`, body);
  return res.data;
}

export async function adminUploadProfileMedia(profileId: string, kind: "avatar" | "cover", file: File, reason: string) {
  return uploadAdminMultipart<CommunityProfile>(`/api/admin/community/profiles/${encodeURIComponent(profileId)}/${kind}`, file, reason);
}

export async function adminModerateProfile(profileId: string, action: string, reason: string) {
  const res = await apiClient.post<ApiEnvelope<CommunityProfile>>(`/api/admin/community/profiles/${encodeURIComponent(profileId)}/moderate`, { action, reason });
  return res.data;
}

export async function adminSoftDeleteProfile(profileId: string, reason: string) {
  return apiClient.post<ApiEnvelope<{ id: string; status: string }>>(`/api/admin/community/profiles/${encodeURIComponent(profileId)}/soft-delete`, { reason });
}

export async function adminPermanentDeleteProfile(profileId: string, confirmText: string, reason: string) {
  return apiClient.post<ApiEnvelope<{ deleted: boolean }>>(`/api/admin/community/profiles/${encodeURIComponent(profileId)}/permanent-delete`, { confirmText, reason });
}

export async function adminListPosts(params: { search?: string; role?: string; status?: string; dateFrom?: string; dateTo?: string; page?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.role) qs.set("role", params.role);
  if (params.status) qs.set("status", params.status);
  if (params.dateFrom) qs.set("dateFrom", params.dateFrom);
  if (params.dateTo) qs.set("dateTo", params.dateTo);
  if (params.page) qs.set("page", String(params.page));
  const res = await apiClient.get<ApiEnvelope<CommunityPost[]>>(`/api/admin/community/posts${qs.size ? `?${qs.toString()}` : ""}`);
  return { posts: res.data, pagination: res.pagination! };
}

export async function adminGetPostDetail(postId: string) {
  const res = await apiClient.get<ApiEnvelope<any>>(`/api/admin/community/posts/${encodeURIComponent(postId)}`);
  return res.data;
}

export async function adminUpdatePost(postId: string, body: Record<string, unknown>) {
  const res = await apiClient.patch<ApiEnvelope<CommunityPost>>(`/api/admin/community/posts/${encodeURIComponent(postId)}`, body);
  return res.data;
}

export async function adminPermanentDeletePost(postId: string, confirmText: string, reason: string) {
  return apiClient.post<ApiEnvelope<{ deleted: boolean }>>(`/api/admin/community/posts/${encodeURIComponent(postId)}/permanent-delete`, { confirmText, reason });
}

export async function adminListImages(params: { search?: string; status?: string; unusedOnly?: boolean; page?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.status) qs.set("status", params.status);
  if (params.unusedOnly) qs.set("unusedOnly", "true");
  if (params.page) qs.set("page", String(params.page));
  const res = await apiClient.get<ApiEnvelope<any[]>>(`/api/admin/community/images${qs.size ? `?${qs.toString()}` : ""}`);
  return { images: res.data, pagination: res.pagination! };
}

export async function adminRemoveImage(imageId: string, reason: string) {
  return apiClient.post<ApiEnvelope<any>>(`/api/admin/community/images/${encodeURIComponent(imageId)}/remove`, { reason });
}

export async function adminReplaceImage(imageId: string, file: File, reason: string) {
  return uploadAdminMultipart<any>(`/api/admin/community/images/${encodeURIComponent(imageId)}/replace`, file, reason);
}

export async function adminCleanupUnusedImages(reason: string) {
  const res = await apiClient.post<ApiEnvelope<{ deletedDbCount: number; deletedOrphanFiles: number }>>("/api/admin/community/images/cleanup-unused", { reason });
  return res.data;
}

export async function adminListComments(params: { search?: string; status?: string; page?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.status) qs.set("status", params.status);
  if (params.page) qs.set("page", String(params.page));
  const res = await apiClient.get<ApiEnvelope<any[]>>(`/api/admin/community/comments${qs.size ? `?${qs.toString()}` : ""}`);
  return { comments: res.data, pagination: res.pagination! };
}

export async function adminModerateComment(commentId: string, body: { action: string; content?: string; reason: string }) {
  const res = await apiClient.patch<ApiEnvelope<any>>(`/api/admin/community/comments/${encodeURIComponent(commentId)}`, body);
  return res.data;
}

export async function adminGetEngagement(page = 1) {
  const res = await apiClient.get<ApiEnvelope<any>>(`/api/admin/community/engagement?page=${page}`);
  return res.data;
}

export async function adminRemoveFollow(followId: string, reason: string) {
  return apiClient.delete(`/api/admin/community/follows/${encodeURIComponent(followId)}`);
}

export async function adminListReports(params: { category?: string; status?: string; page?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.category) qs.set("category", params.category);
  if (params.status) qs.set("status", params.status);
  if (params.page) qs.set("page", String(params.page));
  const res = await apiClient.get<ApiEnvelope<any[]>>(`/api/admin/community/reports${qs.size ? `?${qs.toString()}` : ""}`);
  return { reports: res.data, pagination: res.pagination! };
}

export async function adminGetReportDetail(reportId: string) {
  const res = await apiClient.get<ApiEnvelope<any>>(`/api/admin/community/reports/${encodeURIComponent(reportId)}`);
  return res.data;
}

export async function adminProcessReport(reportId: string, body: { status: CommunityReportStatus; action?: string; decisionNote?: string; reason?: string }) {
  const res = await apiClient.post<ApiEnvelope<any>>(`/api/admin/community/reports/${encodeURIComponent(reportId)}/process`, body);
  return res.data;
}

export async function adminListHashtags(params: { search?: string; status?: string; page?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.status) qs.set("status", params.status);
  if (params.page) qs.set("page", String(params.page));
  const res = await apiClient.get<ApiEnvelope<CommunityHashtagItem[]>>(`/api/admin/community/hashtags${qs.size ? `?${qs.toString()}` : ""}`);
  return { hashtags: res.data, pagination: res.pagination! };
}

export async function adminUpdateHashtag(hashtagId: string, body: Record<string, unknown>) {
  const res = await apiClient.patch<ApiEnvelope<CommunityHashtagItem>>(`/api/admin/community/hashtags/${encodeURIComponent(hashtagId)}`, body);
  return res.data;
}

export async function adminGetCommunitySettings(): Promise<AdminCommunitySettings> {
  const res = await apiClient.get<ApiEnvelope<AdminCommunitySettings>>("/api/admin/community/settings");
  return res.data;
}

export async function adminUpdateCommunitySettings(body: Partial<AdminCommunitySettings> & { reason?: string }): Promise<AdminCommunitySettings> {
  const res = await apiClient.patch<ApiEnvelope<AdminCommunitySettings>>("/api/admin/community/settings", body);
  return res.data;
}

export async function adminGetNotificationActivity(): Promise<{
  summary: { totalSent: number; totalDelivered: number; totalFailed: number; totalRead: number };
  failedRecords: any[];
  announcements: CommunityAnnouncement[];
}> {
  const res = await apiClient.get<ApiEnvelope<any>>("/api/admin/community/notifications");
  return res.data;
}

export async function adminSendAnnouncement(body: { title: string; message: string; targetRoles: string[]; isVisible?: boolean }) {
  const res = await apiClient.post<ApiEnvelope<CommunityAnnouncement>>("/api/admin/community/announcements", body);
  return res.data;
}

export async function adminToggleAnnouncement(announcementId: string, isVisible: boolean) {
  const res = await apiClient.patch<ApiEnvelope<{ id: string; isVisible: boolean }>>(
    `/api/admin/community/announcements/${encodeURIComponent(announcementId)}`,
    { isVisible }
  );
  return res.data;
}

export async function adminListAuditLogs(params: { action?: string; targetType?: string; page?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.action) qs.set("action", params.action);
  if (params.targetType) qs.set("targetType", params.targetType);
  if (params.page) qs.set("page", String(params.page));
  const res = await apiClient.get<ApiEnvelope<any[]>>(`/api/admin/community/audit-logs${qs.size ? `?${qs.toString()}` : ""}`);
  return { logs: res.data, pagination: res.pagination! };
}

export async function adminListModerationHistory(page = 1) {
  const res = await apiClient.get<ApiEnvelope<any[]>>(`/api/admin/community/moderation-history?page=${page}`);
  return { records: res.data, pagination: res.pagination! };
}

export async function adminGetRecoveryItems() {
  const res = await apiClient.get<ApiEnvelope<{
    deletedProfiles: CommunityProfile[];
    deletedPosts: CommunityPost[];
    deletedComments: any[];
  }>>("/api/admin/community/recovery");
  return res.data;
}
