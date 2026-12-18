import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { CommunityError } from "../utils/communityErrors";
import { CommunityImage } from "../models/CommunityImage";
import { getCommunityMediaStorage, mimeTypeFromStorageKey } from "../utils/communityMediaStorage";
import { getPublicCommunityConfig } from "../services/communitySettingsService";
import {
  checkUsernameAvailability,
  getMyCommunityProfile,
  getPublicProfile,
  listSuggestedProfiles,
  listTagEligibleRestaurants,
  updateMyCommunityProfile,
  updateMyProfileMedia
} from "../services/communityProfileService";
import {
  createCommunityPost,
  deleteOwnCommunityPost,
  getCommunityFeed,
  getPublicPostById,
  listMyLikedPosts,
  listMySavedPosts,
  listProfilePosts,
  recordPostShare,
  updateOwnCommunityPost,
  uploadCommunityPostImage
} from "../services/communityPostService";
import {
  blockCommunityUser,
  createCommentOrReply,
  deleteOwnComment,
  editOwnComment,
  followCommunityUser,
  getCommunityDiscovery,
  likeCommunityPost,
  listBlockedUsers,
  listFollowConnections,
  listPostComments,
  listPostLikes,
  removeOwnFollower,
  saveCommunityPost,
  searchCommunity,
  submitCommunityReport,
  unblockCommunityUser,
  unfollowCommunityUser,
  unlikeCommunityPost,
  unsaveCommunityPost
} from "../services/communityInteractionService";
import {
  getMyUnreadCommunityNotificationCount,
  listMyCommunityNotifications,
  listVisibleAnnouncements,
  markAllCommunityNotificationsRead,
  markCommunityNotificationRead
} from "../services/communityNotificationService";

function getOptionalUserId(req: Request): string | null {
  const auth = req as AuthenticatedRequest;
  return auth.authenticatedUserId ? auth.authenticatedUserId.toString() : null;
}

function requireUserId(req: Request): string {
  const userId = getOptionalUserId(req);
  if (!userId) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Sign in to continue.");
  }
  return userId;
}

export function extractUploadedImage(req: Request): { buffer: Buffer; mimetype?: string; originalname: string } {
  const multerReq = req as Request & { file?: { buffer: Buffer; mimetype: string; originalname: string } };
  if (multerReq.file && Buffer.isBuffer(multerReq.file.buffer)) {
    return {
      buffer: multerReq.file.buffer,
      mimetype: multerReq.file.mimetype,
      originalname: multerReq.file.originalname || "upload.jpg"
    };
  }
  const body = req.body as Record<string, unknown> | undefined;
  if (body && typeof body.base64 === "string" && body.base64.length > 0) {
    const cleanBase64 = body.base64.replace(/^data:image\/[a-z0-9+.-]+;base64,/i, "");
    return {
      buffer: Buffer.from(cleanBase64, "base64"),
      mimetype: typeof body.mimeType === "string" ? body.mimeType : undefined,
      originalname: typeof body.fileName === "string" ? body.fileName : "upload.jpg"
    };
  }
  throw new CommunityError(400, "VALIDATION_ERROR", "Image file is required.", ["image"]);
}

export async function getCommunityConfig(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const [config, announcements] = await Promise.all([
      getPublicCommunityConfig(),
      listVisibleAnnouncements(5)
    ]);
    res.json({ success: true, message: "Community configuration retrieved.", data: { ...config, announcements } });
  } catch (error) { next(error); }
}

export async function getCommunityFeedController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const viewerUserId = getOptionalUserId(req);
    const data = await getCommunityFeed({
      tab: typeof req.query.tab === "string" ? req.query.tab : undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 12,
      hashtag: typeof req.query.hashtag === "string" ? req.query.hashtag : undefined,
      restaurantId: typeof req.query.restaurantId === "string" ? req.query.restaurantId : undefined,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      role: typeof req.query.role === "string" ? req.query.role : undefined,
      viewerUserId
    });
    res.json({ success: true, message: "Community feed retrieved.", data: data.posts, pagination: data.pagination, meta: { maintenanceMode: data.maintenanceMode, maintenanceMessage: data.maintenanceMessage } });
  } catch (error) { next(error); }
}

export async function getDiscoveryController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getCommunityDiscovery(getOptionalUserId(req));
    res.json({ success: true, message: "Community discovery retrieved.", data });
  } catch (error) { next(error); }
}

export async function searchCommunityController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const data = await searchCommunity(q, getOptionalUserId(req));
    res.json({ success: true, message: "Search results retrieved.", data });
  } catch (error) { next(error); }
}

export async function getSuggestedProfilesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const limit = Number(req.query.limit) || 6;
    const data = await listSuggestedProfiles(getOptionalUserId(req), limit);
    res.json({ success: true, message: "Suggested profiles retrieved.", data });
  } catch (error) { next(error); }
}

export async function getTagRestaurantsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const search = typeof req.query.search === "string" ? req.query.search : "";
    const data = await listTagEligibleRestaurants(search);
    res.json({ success: true, message: "Approved restaurants retrieved.", data });
  } catch (error) { next(error); }
}

export async function getMyProfileController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getMyCommunityProfile(requireUserId(req));
    res.json({ success: true, message: "Community profile retrieved.", data });
  } catch (error) { next(error); }
}

export async function checkUsernameController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const username = typeof req.query.username === "string" ? req.query.username : "";
    const data = await checkUsernameAvailability(username, getOptionalUserId(req));
    res.json({ success: true, message: "Username checked.", data });
  } catch (error) { next(error); }
}

export async function updateMyProfileController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateMyCommunityProfile(requireUserId(req), req.body ?? {});
    res.json({ success: true, message: "Profile updated successfully.", data });
  } catch (error) { next(error); }
}

export async function updateMyAvatarController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateMyProfileMedia(requireUserId(req), "AVATAR", extractUploadedImage(req));
    res.json({ success: true, message: "Profile picture updated.", data });
  } catch (error) { next(error); }
}

export async function updateMyCoverController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateMyProfileMedia(requireUserId(req), "COVER", extractUploadedImage(req));
    res.json({ success: true, message: "Cover image updated.", data });
  } catch (error) { next(error); }
}

export async function getPublicProfileController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getPublicProfile(req.params.identifier, getOptionalUserId(req));
    res.json({ success: true, message: "Community profile retrieved.", data });
  } catch (error) { next(error); }
}

export async function getProfilePostsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listProfilePosts(
      req.params.identifier,
      getOptionalUserId(req),
      Number(req.query.page) || 1,
      Number(req.query.limit) || 12
    );
    res.json({ success: true, message: "Profile posts retrieved.", data: data.posts, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function getMyLikedPostsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listMyLikedPosts(
      requireUserId(req),
      Number(req.query.page) || 1,
      Number(req.query.limit) || 12
    );
    res.json({ success: true, message: "Liked posts retrieved.", data: data.posts, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function getMySavedPostsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listMySavedPosts(
      requireUserId(req),
      Number(req.query.page) || 1,
      Number(req.query.limit) || 12
    );
    res.json({ success: true, message: "Saved posts retrieved.", data: data.posts, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function uploadPostImageController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await uploadCommunityPostImage(requireUserId(req), extractUploadedImage(req));
    res.status(201).json({ success: true, message: "Image uploaded.", data });
  } catch (error) { next(error); }
}

export async function createPostController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await createCommunityPost(requireUserId(req), req.body ?? {});
    res.status(201).json({ success: true, message: "Post published.", data });
  } catch (error) { next(error); }
}

export async function getPostByIdController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getPublicPostById(req.params.postId, getOptionalUserId(req));
    res.json({ success: true, message: "Post retrieved.", data });
  } catch (error) { next(error); }
}

export async function updateOwnPostController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateOwnCommunityPost(requireUserId(req), req.params.postId, req.body ?? {});
    res.json({ success: true, message: "Post updated.", data });
  } catch (error) { next(error); }
}

export async function deleteOwnPostController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await deleteOwnCommunityPost(requireUserId(req), req.params.postId);
    res.json({ success: true, message: "Post deleted.", data });
  } catch (error) { next(error); }
}

export async function sharePostController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await recordPostShare(req.params.postId);
    res.json({ success: true, message: "Share recorded.", data });
  } catch (error) { next(error); }
}

export async function likePostController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await likeCommunityPost(requireUserId(req), req.params.postId);
    res.json({ success: true, message: "Post liked.", data });
  } catch (error) { next(error); }
}

export async function unlikePostController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await unlikeCommunityPost(requireUserId(req), req.params.postId);
    res.json({ success: true, message: "Post unliked.", data });
  } catch (error) { next(error); }
}

export async function savePostController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await saveCommunityPost(requireUserId(req), req.params.postId);
    res.json({ success: true, message: "Post saved.", data });
  } catch (error) { next(error); }
}

export async function unsavePostController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await unsaveCommunityPost(requireUserId(req), req.params.postId);
    res.json({ success: true, message: "Post removed from saved.", data });
  } catch (error) { next(error); }
}

export async function getPostLikesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listPostLikes(req.params.postId, Number(req.query.page) || 1, Number(req.query.limit) || 20);
    res.json({ success: true, message: "Post likes retrieved.", data: data.likes, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function getPostCommentsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listPostComments(
      req.params.postId,
      getOptionalUserId(req),
      Number(req.query.page) || 1,
      Number(req.query.limit) || 20
    );
    res.json({ success: true, message: "Comments retrieved.", data: data.comments, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function createCommentController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await createCommentOrReply(requireUserId(req), req.params.postId, req.body ?? {});
    res.status(201).json({ success: true, message: "Comment posted.", data });
  } catch (error) { next(error); }
}

export async function editCommentController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await editOwnComment(requireUserId(req), req.params.commentId, req.body?.content);
    res.json({ success: true, message: "Comment updated.", data });
  } catch (error) { next(error); }
}

export async function deleteCommentController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await deleteOwnComment(requireUserId(req), req.params.commentId);
    res.json({ success: true, message: "Comment deleted.", data });
  } catch (error) { next(error); }
}

export async function followUserController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await followCommunityUser(requireUserId(req), req.params.targetId);
    res.json({ success: true, message: "User followed.", data });
  } catch (error) { next(error); }
}

export async function unfollowUserController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await unfollowCommunityUser(requireUserId(req), req.params.targetId);
    res.json({ success: true, message: "User unfollowed.", data });
  } catch (error) { next(error); }
}

export async function removeFollowerController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await removeOwnFollower(requireUserId(req), req.params.followerId);
    res.json({ success: true, message: "Follower removed.", data });
  } catch (error) { next(error); }
}

export async function getFollowersController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listFollowConnections(
      req.params.identifier,
      "followers",
      getOptionalUserId(req),
      Number(req.query.page) || 1,
      Number(req.query.limit) || 20
    );
    res.json({ success: true, message: "Followers retrieved.", data: data.users, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function getFollowingController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listFollowConnections(
      req.params.identifier,
      "following",
      getOptionalUserId(req),
      Number(req.query.page) || 1,
      Number(req.query.limit) || 20
    );
    res.json({ success: true, message: "Following retrieved.", data: data.users, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function submitReportController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await submitCommunityReport(requireUserId(req), req.body ?? {});
    res.status(201).json({ success: true, message: "Report submitted for moderation review.", data });
  } catch (error) { next(error); }
}

export async function blockUserController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await blockCommunityUser(requireUserId(req), req.params.targetId);
    res.json({ success: true, message: "User blocked.", data });
  } catch (error) { next(error); }
}

export async function unblockUserController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await unblockCommunityUser(requireUserId(req), req.params.targetId);
    res.json({ success: true, message: "User unblocked.", data });
  } catch (error) { next(error); }
}

export async function getBlockedUsersController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listBlockedUsers(
      requireUserId(req),
      Number(req.query.page) || 1,
      Number(req.query.limit) || 30
    );
    res.json({ success: true, message: "Blocked users retrieved.", data: data.users, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function getMyNotificationsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listMyCommunityNotifications(requireUserId(req), req.query as Record<string, unknown>);
    res.json({
      success: true,
      message: "Community notifications retrieved.",
      data: data.notifications,
      unreadCount: data.unreadCount,
      pagination: data.pagination
    });
  } catch (error) { next(error); }
}

export async function getUnreadNotificationCountController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const unreadCount = await getMyUnreadCommunityNotificationCount(requireUserId(req));
    res.json({ success: true, message: "Unread count retrieved.", data: { unreadCount } });
  } catch (error) { next(error); }
}

export async function markNotificationReadController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await markCommunityNotificationRead(requireUserId(req), req.params.notificationId);
    res.json({ success: true, message: "Notification marked as read.", data: data.notification, unreadCount: data.unreadCount });
  } catch (error) { next(error); }
}

export async function markAllNotificationsReadController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await markAllCommunityNotificationsRead(requireUserId(req));
    res.json({ success: true, message: "All notifications marked as read.", data });
  } catch (error) { next(error); }
}

export async function getCommunityMediaController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const key = req.params.storageKey;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{4,180}\.(?:jpg|jpeg|png|webp)$/.test(key)) {
      throw new CommunityError(404, "NOT_FOUND", "Media file was not found.");
    }
    const imageRecord = await CommunityImage.findOne({
      $or: [{ storageKey: key }, { thumbnailKey: key }],
      status: "ACTIVE"
    })
      .select("mimeType status")
      .lean();
    if (!imageRecord) {
      throw new CommunityError(404, "NOT_FOUND", "Media file was not found.");
    }
    const buffer = await getCommunityMediaStorage().getObject(key);
    res.setHeader("Content-Type", imageRecord.mimeType || mimeTypeFromStorageKey(key));
    res.setHeader("Content-Length", String(buffer.length));
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.send(buffer);
  } catch (error) { next(error); }
}
