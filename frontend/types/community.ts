export type CommunityRole = "CUSTOMER" | "RESTAURANT_OWNER" | "RIDER" | "SUPER_ADMIN";
export type CommunityProfileStatus = "ACTIVE" | "RESTRICTED" | "SUSPENDED" | "DELETED";
export type CommunityPostStatus = "PUBLISHED" | "HIDDEN" | "UNPUBLISHED" | "DELETED";
export type CommunityReportCategory = "SPAM" | "INAPPROPRIATE_CONTENT" | "HARASSMENT" | "FAKE_ACCOUNT" | "COPYRIGHT" | "OTHER";
export type CommunityReportStatus = "PENDING" | "UNDER_REVIEW" | "RESOLVED" | "REJECTED";

export interface CommunityLinkedRestaurant {
  id: string;
  name: string;
  cuisineCategory?: string | null;
  status?: string;
}

export interface CommunityProfile {
  id: string;
  userId: string;
  communityRole: CommunityRole;
  roleBadge: string;
  displayName: string;
  username: string;
  bio: string;
  avatarUrl: string | null;
  coverUrl: string | null;
  linkedRestaurant: CommunityLinkedRestaurant | null;
  status: CommunityProfileStatus;
  canPost: boolean;
  canComment: boolean;
  isSuggested: boolean;
  postsCount: number;
  followersCount: number;
  followingCount: number;
  likesReceivedCount: number;
  commentsReceivedCount: number;
  isFollowing: boolean;
  isBlocked?: boolean;
  isOwnProfile: boolean;
  suspensionReason?: string;
  createdAt: string;
}

export interface CommunityPostImage {
  imageId: string;
  url: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  order: number;
}

export interface CommunityPostAuthor {
  id: string;
  userId: string;
  communityRole: CommunityRole;
  roleBadge: string;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  linkedRestaurant: { id: string; name: string } | null;
}

export interface CommunityPost {
  id: string;
  author: CommunityPostAuthor;
  caption: string;
  hashtags: string[];
  mentions: string[];
  taggedRestaurant: { id: string; name: string; cuisineCategory: string | null } | null;
  images: CommunityPostImage[];
  status: CommunityPostStatus;
  isPinned: boolean;
  isFeatured: boolean;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  isLiked: boolean;
  isSaved?: boolean;
  isFollowingAuthor: boolean;
  isOwnPost: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CommunityComment {
  id: string;
  postId: string;
  parentCommentId: string | null;
  replyToCommentId: string | null;
  content: string;
  mentions: string[];
  isEdited: boolean;
  editedAt: string | null;
  repliesCount: number;
  createdAt: string;
  isOwnComment: boolean;
  author: {
    id: string;
    userId: string;
    displayName: string;
    username: string;
    avatarUrl: string | null;
    communityRole: CommunityRole;
    roleBadge: string;
  };
  replies?: CommunityComment[];
}

export interface CommunityHashtagItem {
  id: string;
  tag: string;
  postsCount: number;
  isFeatured?: boolean;
  isTrendingPinned?: boolean;
  status?: "ACTIVE" | "HIDDEN" | "REMOVED";
  mergedInto?: string | null;
  lastUsedAt?: string;
}

export interface CommunityNotificationItem {
  id: string;
  type: "LIKE" | "COMMENT" | "REPLY" | "FOLLOW" | "MENTION" | "MODERATION" | "ANNOUNCEMENT";
  title: string;
  message: string;
  postId: string | null;
  commentId: string | null;
  announcementId: string | null;
  link: string;
  isRead: boolean;
  readAt: string | null;
  deliveryStatus: "DELIVERED" | "FAILED";
  createdAt: string;
  actor: {
    id: string;
    displayName: string;
    username: string;
    avatarUrl: string | null;
    communityRole: CommunityRole;
  } | null;
}

export interface CommunityAnnouncement {
  id: string;
  title: string;
  message: string;
  targetRoles: string[];
  isVisible?: boolean;
  recipientCount?: number;
  deliveredCount?: number;
  failedCount?: number;
  createdAt: string;
}

export interface PublicCommunityConfig {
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
  maxHashtagsPerPost: number;
  announcementBanner: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  announcements: CommunityAnnouncement[];
}

export interface CommunityPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface UploadedCommunityImage {
  imageId: string;
  url: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  mimeType: string;
  sizeBytes: number;
  originalName: string;
}
