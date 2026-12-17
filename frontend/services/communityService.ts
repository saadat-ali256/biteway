import { apiClient, ApiError, resolveApiUrl } from "@/services/apiClient";
import type {
  CommunityComment,
  CommunityHashtagItem,
  CommunityNotificationItem,
  CommunityPagination,
  CommunityPost,
  CommunityProfile,
  CommunityReportCategory,
  PublicCommunityConfig,
  UploadedCommunityImage
} from "@/types/community";

export const COMMUNITY_NOTIFICATION_RECEIVED_EVENT = "biteway:community-notification-received";
export const COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT = "biteway:community-notification-count-changed";

interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data: T;
  pagination?: CommunityPagination;
  unreadCount?: number;
  meta?: {
    maintenanceMode?: boolean;
    maintenanceMessage?: string;
  };
}

async function uploadMultipartWithProgress<T>(
  path: string,
  file: File,
  onProgress?: (percent: number) => void,
  extraFields?: Record<string, string>
): Promise<T> {
  const csrf = await apiClient.get<{ success: boolean; data?: { csrfToken?: string } }>("/api/auth/csrf");
  const csrfToken = csrf.data?.csrfToken;
  if (!csrfToken) {
    throw new ApiError("Unable to obtain security token for upload.");
  }

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", resolveApiUrl(path), true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("X-CSRF-Token", csrfToken);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      let parsed: any = null;
      try {
        parsed = JSON.parse(xhr.responseText);
      } catch {
        reject(new ApiError(`Upload failed (${xhr.status}).`, xhr.status));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed?.success) {
        if (onProgress) onProgress(100);
        resolve(parsed.data as T);
      } else {
        reject(new ApiError(parsed?.message || `Upload failed (${xhr.status}).`, xhr.status, parsed?.error?.code));
      }
    };

    xhr.onerror = () => reject(new ApiError("Network error while uploading image."));

    const formData = new FormData();
    formData.append("image", file);
    if (extraFields) {
      for (const [k, v] of Object.entries(extraFields)) {
        formData.append(k, v);
      }
    }
    xhr.send(formData);
  });
}

export async function getCommunityConfig(signal?: AbortSignal): Promise<PublicCommunityConfig> {
  const res = await apiClient.get<ApiEnvelope<PublicCommunityConfig>>("/api/community/config", signal);
  return res.data;
}

export async function getCommunityFeed(
  params: {
    tab?: "for-you" | "latest" | "following" | "trending" | "popular";
    page?: number;
    limit?: number;
    hashtag?: string;
    restaurantId?: string;
    search?: string;
    role?: string;
  } = {},
  signal?: AbortSignal
): Promise<{
  posts: CommunityPost[];
  pagination: CommunityPagination;
  maintenanceMode: boolean;
  maintenanceMessage: string;
}> {
  const qs = new URLSearchParams();
  if (params.tab) qs.set("tab", params.tab);
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.hashtag) qs.set("hashtag", params.hashtag);
  if (params.restaurantId) qs.set("restaurantId", params.restaurantId);
  if (params.search) qs.set("search", params.search);
  if (params.role) qs.set("role", params.role);

  const res = await apiClient.get<ApiEnvelope<CommunityPost[]>>(
    `/api/community/feed${qs.size ? `?${qs.toString()}` : ""}`,
    signal
  );
  return {
    posts: res.data,
    pagination: res.pagination!,
    maintenanceMode: Boolean(res.meta?.maintenanceMode),
    maintenanceMessage: res.meta?.maintenanceMessage ?? ""
  };
}

export async function getCommunityDiscovery(signal?: AbortSignal): Promise<{
  trendingHashtags: CommunityHashtagItem[];
  suggestedProfiles: CommunityProfile[];
  featuredRestaurantPosts: CommunityPost[];
  popularPosts: CommunityPost[];
}> {
  const res = await apiClient.get<ApiEnvelope<{
    trendingHashtags: CommunityHashtagItem[];
    suggestedProfiles: CommunityProfile[];
    featuredRestaurantPosts: CommunityPost[];
    popularPosts: CommunityPost[];
  }>>("/api/community/discovery", signal);
  return res.data;
}

export async function searchCommunity(q: string, signal?: AbortSignal): Promise<{
  users: CommunityProfile[];
  hashtags: CommunityHashtagItem[];
  posts: CommunityPost[];
}> {
  const res = await apiClient.get<ApiEnvelope<{
    users: CommunityProfile[];
    hashtags: CommunityHashtagItem[];
    posts: CommunityPost[];
  }>>(`/api/community/search?q=${encodeURIComponent(q)}`, signal);
  return res.data;
}

export async function getTagEligibleRestaurants(search = "", signal?: AbortSignal): Promise<Array<{ id: string; name: string; cuisineCategory: string | null; address: string }>> {
  const res = await apiClient.get<ApiEnvelope<Array<{ id: string; name: string; cuisineCategory: string | null; address: string }>>>(
    `/api/community/restaurants${search ? `?search=${encodeURIComponent(search)}` : ""}`,
    signal
  );
  return res.data;
}

export async function getMyCommunityProfile(signal?: AbortSignal): Promise<CommunityProfile> {
  const res = await apiClient.get<ApiEnvelope<CommunityProfile>>("/api/community/profile/me", signal);
  return res.data;
}

export async function checkUsernameAvailability(username: string): Promise<{ available: boolean; reason?: string }> {
  const res = await apiClient.get<ApiEnvelope<{ available: boolean; reason?: string }>>(
    `/api/community/profile/check-username?username=${encodeURIComponent(username)}`
  );
  return res.data;
}

export async function updateMyCommunityProfile(input: { displayName?: string; username?: string; bio?: string }): Promise<CommunityProfile> {
  const res = await apiClient.patch<ApiEnvelope<CommunityProfile>>("/api/community/profile/me", input);
  return res.data;
}

export async function uploadMyAvatar(file: File, onProgress?: (percent: number) => void): Promise<CommunityProfile> {
  return uploadMultipartWithProgress<CommunityProfile>("/api/community/profile/me/avatar", file, onProgress);
}

export async function uploadMyCover(file: File, onProgress?: (percent: number) => void): Promise<CommunityProfile> {
  return uploadMultipartWithProgress<CommunityProfile>("/api/community/profile/me/cover", file, onProgress);
}

export async function getPublicProfile(identifier: string, signal?: AbortSignal): Promise<CommunityProfile> {
  const res = await apiClient.get<ApiEnvelope<CommunityProfile>>(
    `/api/community/profiles/${encodeURIComponent(identifier)}`,
    signal
  );
  return res.data;
}

export async function getProfilePosts(
  identifier: string,
  page = 1,
  limit = 12,
  signal?: AbortSignal
): Promise<{ posts: CommunityPost[]; pagination: CommunityPagination }> {
  const res = await apiClient.get<ApiEnvelope<CommunityPost[]>>(
    `/api/community/profiles/${encodeURIComponent(identifier)}/posts?page=${page}&limit=${limit}`,
    signal
  );
  return { posts: res.data, pagination: res.pagination! };
}

export async function getMyLikedPosts(
  page = 1,
  limit = 12,
  signal?: AbortSignal
): Promise<{ posts: CommunityPost[]; pagination: CommunityPagination }> {
  const res = await apiClient.get<ApiEnvelope<CommunityPost[]>>(
    `/api/community/liked-posts?page=${page}&limit=${limit}`,
    signal
  );
  return { posts: res.data, pagination: res.pagination! };
}

export async function getMySavedPosts(
  page = 1,
  limit = 12,
  signal?: AbortSignal
): Promise<{ posts: CommunityPost[]; pagination: CommunityPagination }> {
  const res = await apiClient.get<ApiEnvelope<CommunityPost[]>>(
    `/api/community/saved-posts?page=${page}&limit=${limit}`,
    signal
  );
  return { posts: res.data, pagination: res.pagination! };
}

export async function uploadCommunityPostImage(
  file: File,
  onProgress?: (percent: number) => void
): Promise<UploadedCommunityImage> {
  return uploadMultipartWithProgress<UploadedCommunityImage>("/api/community/posts/upload-image", file, onProgress);
}

export async function createCommunityPost(input: {
  caption: string;
  hashtags: string[];
  imageIds: string[];
  taggedRestaurantId?: string | null;
}): Promise<CommunityPost> {
  const res = await apiClient.post<ApiEnvelope<CommunityPost>>("/api/community/posts", input);
  return res.data;
}

export async function getCommunityPost(postId: string, signal?: AbortSignal): Promise<CommunityPost> {
  const res = await apiClient.get<ApiEnvelope<CommunityPost>>(`/api/community/posts/${encodeURIComponent(postId)}`, signal);
  return res.data;
}

export async function updateCommunityPost(
  postId: string,
  input: {
    caption?: string;
    hashtags?: string[];
    taggedRestaurantId?: string | null;
    imageIds?: string[];
  }
): Promise<CommunityPost> {
  const res = await apiClient.patch<ApiEnvelope<CommunityPost>>(`/api/community/posts/${encodeURIComponent(postId)}`, input);
  return res.data;
}

export async function deleteCommunityPost(postId: string): Promise<void> {
  await apiClient.delete<ApiEnvelope<{ deleted: boolean }>>(`/api/community/posts/${encodeURIComponent(postId)}`);
}

export async function shareCommunityPost(postId: string): Promise<{ postId: string; sharesCount: number; sharePath: string }> {
  const res = await apiClient.post<ApiEnvelope<{ postId: string; sharesCount: number; sharePath: string }>>(
    `/api/community/posts/${encodeURIComponent(postId)}/share`,
    {}
  );
  return res.data;
}

export async function likePost(postId: string): Promise<{ postId: string; liked: boolean; likesCount: number }> {
  const res = await apiClient.post<ApiEnvelope<{ postId: string; liked: boolean; likesCount: number }>>(
    `/api/community/posts/${encodeURIComponent(postId)}/like`,
    {}
  );
  return res.data;
}

export async function unlikePost(postId: string): Promise<{ postId: string; liked: boolean; likesCount: number }> {
  const res = await apiClient.delete<ApiEnvelope<{ postId: string; liked: boolean; likesCount: number }>>(
    `/api/community/posts/${encodeURIComponent(postId)}/like`
  );
  return res.data;
}

export async function savePost(postId: string): Promise<{ postId: string; saved: boolean }> {
  const res = await apiClient.post<ApiEnvelope<{ postId: string; saved: boolean }>>(
    `/api/community/posts/${encodeURIComponent(postId)}/save`,
    {}
  );
  return res.data;
}

export async function unsavePost(postId: string): Promise<{ postId: string; saved: boolean }> {
  const res = await apiClient.delete<ApiEnvelope<{ postId: string; saved: boolean }>>(
    `/api/community/posts/${encodeURIComponent(postId)}/save`
  );
  return res.data;
}

export async function getPostLikes(postId: string, page = 1): Promise<{
  likes: Array<{
    likedAt: string;
    profile: { id: string; userId: string; displayName: string; username: string; avatarUrl: string | null; communityRole: string; roleBadge: string };
  }>;
  pagination: CommunityPagination;
}> {
  const res = await apiClient.get<ApiEnvelope<any[]>>(`/api/community/posts/${encodeURIComponent(postId)}/likes?page=${page}`);
  return { likes: res.data, pagination: res.pagination! };
}

export async function getPostComments(
  postId: string,
  page = 1,
  signal?: AbortSignal
): Promise<{ comments: CommunityComment[]; pagination: CommunityPagination }> {
  const res = await apiClient.get<ApiEnvelope<CommunityComment[]>>(
    `/api/community/posts/${encodeURIComponent(postId)}/comments?page=${page}`,
    signal
  );
  return { comments: res.data, pagination: res.pagination! };
}

export async function createPostComment(
  postId: string,
  content: string,
  parentCommentId?: string | null
): Promise<CommunityComment> {
  const res = await apiClient.post<ApiEnvelope<CommunityComment>>(
    `/api/community/posts/${encodeURIComponent(postId)}/comments`,
    { content, ...(parentCommentId ? { parentCommentId } : {}) }
  );
  return res.data;
}

export async function editComment(commentId: string, content: string): Promise<{ id: string; content: string; isEdited: boolean; editedAt: string }> {
  const res = await apiClient.patch<ApiEnvelope<{ id: string; content: string; isEdited: boolean; editedAt: string }>>(
    `/api/community/comments/${encodeURIComponent(commentId)}`,
    { content }
  );
  return res.data;
}

export async function deleteComment(commentId: string): Promise<void> {
  await apiClient.delete(`/api/community/comments/${encodeURIComponent(commentId)}`);
}

export async function followUser(targetId: string): Promise<{ following: boolean; followersCount: number }> {
  const res = await apiClient.post<ApiEnvelope<{ following: boolean; followersCount: number }>>(
    `/api/community/follows/${encodeURIComponent(targetId)}`,
    {}
  );
  return res.data;
}

export async function unfollowUser(targetId: string): Promise<{ following: boolean; followersCount: number }> {
  const res = await apiClient.delete<ApiEnvelope<{ following: boolean; followersCount: number }>>(
    `/api/community/follows/${encodeURIComponent(targetId)}`
  );
  return res.data;
}

export async function removeFollower(followerId: string): Promise<void> {
  await apiClient.delete(`/api/community/followers/${encodeURIComponent(followerId)}`);
}

export async function getFollowers(identifier: string, page = 1): Promise<{ users: CommunityProfile[]; pagination: CommunityPagination }> {
  const res = await apiClient.get<ApiEnvelope<CommunityProfile[]>>(
    `/api/community/profiles/${encodeURIComponent(identifier)}/followers?page=${page}`
  );
  return { users: res.data, pagination: res.pagination! };
}

export async function getFollowing(identifier: string, page = 1): Promise<{ users: CommunityProfile[]; pagination: CommunityPagination }> {
  const res = await apiClient.get<ApiEnvelope<CommunityProfile[]>>(
    `/api/community/profiles/${encodeURIComponent(identifier)}/following?page=${page}`
  );
  return { users: res.data, pagination: res.pagination! };
}

export async function blockUser(targetId: string): Promise<{ blocked: boolean; targetUserId: string }> {
  const res = await apiClient.post<ApiEnvelope<{ blocked: boolean; targetUserId: string }>>(
    `/api/community/blocks/${encodeURIComponent(targetId)}`,
    {}
  );
  return res.data;
}

export async function unblockUser(targetId: string): Promise<{ blocked: boolean; targetUserId: string }> {
  const res = await apiClient.delete<ApiEnvelope<{ blocked: boolean; targetUserId: string }>>(
    `/api/community/blocks/${encodeURIComponent(targetId)}`
  );
  return res.data;
}

export async function getBlockedUsers(page = 1, signal?: AbortSignal): Promise<{ users: CommunityProfile[]; pagination: CommunityPagination }> {
  const res = await apiClient.get<ApiEnvelope<CommunityProfile[]>>(
    `/api/community/blocks?page=${page}`,
    signal
  );
  return { users: res.data, pagination: res.pagination! };
}

export async function submitReport(input: {
  targetType: "POST" | "COMMENT" | "PROFILE";
  targetId: string;
  category: CommunityReportCategory;
  description?: string;
}): Promise<void> {
  await apiClient.post("/api/community/reports", input);
}

export async function getCommunityNotifications(
  params: { page?: number; limit?: number; unreadOnly?: boolean } = {},
  signal?: AbortSignal
): Promise<{ notifications: CommunityNotificationItem[]; unreadCount: number; pagination: CommunityPagination }> {
  const qs = new URLSearchParams();
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.unreadOnly) qs.set("unreadOnly", "true");
  const res = await apiClient.get<ApiEnvelope<CommunityNotificationItem[]>>(
    `/api/community/notifications${qs.size ? `?${qs.toString()}` : ""}`,
    signal
  );
  return {
    notifications: res.data,
    unreadCount: res.unreadCount ?? 0,
    pagination: res.pagination!
  };
}

export async function getUnreadCommunityNotificationCount(signal?: AbortSignal): Promise<number> {
  const res = await apiClient.get<ApiEnvelope<{ unreadCount: number }>>("/api/community/notifications/unread-count", signal);
  return res.data.unreadCount;
}

export async function markCommunityNotificationRead(notificationId: string): Promise<{ unreadCount: number }> {
  const res = await apiClient.patch<ApiEnvelope<CommunityNotificationItem>>(
    `/api/community/notifications/${encodeURIComponent(notificationId)}/read`,
    {}
  );
  window.dispatchEvent(new Event(COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT));
  return { unreadCount: res.unreadCount ?? 0 };
}

export async function markAllCommunityNotificationsRead(): Promise<{ unreadCount: number }> {
  const res = await apiClient.post<ApiEnvelope<{ unreadCount: number }>>("/api/community/notifications/read-all", {});
  window.dispatchEvent(new Event(COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT));
  return { unreadCount: res.data.unreadCount };
}
