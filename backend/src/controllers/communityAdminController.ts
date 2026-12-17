import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { extractUploadedImage } from "./communityController";
import {
  adminCleanupUnusedImages,
  adminGetCommunityProfileDetail,
  adminGetEngagementOverview,
  adminGetPostDetail,
  adminListComments,
  adminListCommunityProfiles,
  adminListImages,
  adminListPosts,
  adminModerateComment,
  adminModerateCommunityProfile,
  adminPermanentDeletePost,
  adminPermanentDeleteProfile,
  adminRemoveFollowRelationship,
  adminRemoveImage,
  adminReplaceImage,
  adminSoftDeleteProfile,
  adminUpdateCommunityProfile,
  adminUpdatePost,
  adminUpdateProfileMedia,
  getAdminCommunityOverview,
  type AdminActor
} from "../services/communityAdminService";
import {
  adminGetCommunitySettings,
  adminGetRecoveryItems,
  adminGetReportDetail,
  adminListAuditLogs,
  adminListHashtags,
  adminListModerationHistory,
  adminListNotificationActivity,
  adminListReports,
  adminProcessReport,
  adminSendAnnouncement,
  adminToggleAnnouncementVisibility,
  adminUpdateCommunitySettings,
  adminUpdateHashtag
} from "../services/communityAdminOpsService";

function requireAdminActor(req: Request): AdminActor {
  const auth = req as AuthenticatedRequest;
  if (!auth.authenticatedUserId || !auth.authenticatedUserRole) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Administrator authentication is required.");
  }
  return {
    id: auth.authenticatedUserId.toString(),
    role: auth.authenticatedUserRole
  };
}

export async function adminCommunityOverviewController(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getAdminCommunityOverview();
    res.json({ success: true, message: "Community overview retrieved.", data });
  } catch (error) { next(error); }
}

export async function adminListProfilesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminListCommunityProfiles({
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      role: typeof req.query.role === "string" ? req.query.role : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 20
    });
    res.json({ success: true, message: "Community profiles retrieved.", data: data.profiles, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function adminProfileDetailController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminGetCommunityProfileDetail(req.params.profileId);
    res.json({ success: true, message: "Community profile details retrieved.", data });
  } catch (error) { next(error); }
}

export async function adminUpdateProfileController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminUpdateCommunityProfile(requireAdminActor(req), req.params.profileId, req.body ?? {});
    res.json({ success: true, message: "Community profile updated.", data });
  } catch (error) { next(error); }
}

export function adminUpdateProfileMediaController(kind: "AVATAR" | "COVER") {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
      const data = await adminUpdateProfileMedia(requireAdminActor(req), req.params.profileId, kind, extractUploadedImage(req), reason);
      res.json({ success: true, message: "Profile media updated.", data });
    } catch (error) { next(error); }
  };
}

export async function adminModerateProfileController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminModerateCommunityProfile(requireAdminActor(req), req.params.profileId, req.body ?? {});
    res.json({ success: true, message: "Moderation action applied.", data });
  } catch (error) { next(error); }
}

export async function adminSoftDeleteProfileController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const data = await adminSoftDeleteProfile(requireAdminActor(req), req.params.profileId, reason);
    res.json({ success: true, message: "Community profile soft-deleted.", data });
  } catch (error) { next(error); }
}

export async function adminPermanentDeleteProfileController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminPermanentDeleteProfile(requireAdminActor(req), req.params.profileId, req.body ?? {});
    res.json({ success: true, message: "Community profile permanently deleted.", data });
  } catch (error) { next(error); }
}

export async function adminListPostsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminListPosts({
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      role: typeof req.query.role === "string" ? req.query.role : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      userId: typeof req.query.userId === "string" ? req.query.userId : undefined,
      dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 20
    });
    res.json({ success: true, message: "Community posts retrieved.", data: data.posts, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function adminPostDetailController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminGetPostDetail(req.params.postId);
    res.json({ success: true, message: "Post detail retrieved.", data });
  } catch (error) { next(error); }
}

export async function adminUpdatePostController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminUpdatePost(requireAdminActor(req), req.params.postId, req.body ?? {});
    res.json({ success: true, message: "Post updated.", data });
  } catch (error) { next(error); }
}

export async function adminPermanentDeletePostController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminPermanentDeletePost(requireAdminActor(req), req.params.postId, req.body ?? {});
    res.json({ success: true, message: "Post permanently deleted.", data });
  } catch (error) { next(error); }
}

export async function adminListImagesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminListImages({
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      userId: typeof req.query.userId === "string" ? req.query.userId : undefined,
      postId: typeof req.query.postId === "string" ? req.query.postId : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      unusedOnly: req.query.unusedOnly === "true",
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 24
    });
    res.json({ success: true, message: "Community images retrieved.", data: data.images, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function adminRemoveImageController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const data = await adminRemoveImage(requireAdminActor(req), req.params.imageId, reason);
    res.json({ success: true, message: "Image removed.", data });
  } catch (error) { next(error); }
}

export async function adminReplaceImageController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const data = await adminReplaceImage(requireAdminActor(req), req.params.imageId, extractUploadedImage(req), reason);
    res.json({ success: true, message: "Image replaced.", data });
  } catch (error) { next(error); }
}

export async function adminCleanupImagesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const data = await adminCleanupUnusedImages(requireAdminActor(req), reason);
    res.json({ success: true, message: "Unused image cleanup completed.", data });
  } catch (error) { next(error); }
}

export async function adminListCommentsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminListComments({
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      postId: typeof req.query.postId === "string" ? req.query.postId : undefined,
      userId: typeof req.query.userId === "string" ? req.query.userId : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 25
    });
    res.json({ success: true, message: "Comments retrieved.", data: data.comments, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function adminModerateCommentController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminModerateComment(requireAdminActor(req), req.params.commentId, req.body ?? {});
    res.json({ success: true, message: "Comment moderated.", data });
  } catch (error) { next(error); }
}

export async function adminEngagementController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminGetEngagementOverview({
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 20
    });
    res.json({ success: true, message: "Engagement overview retrieved.", data });
  } catch (error) { next(error); }
}

export async function adminRemoveFollowController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const data = await adminRemoveFollowRelationship(requireAdminActor(req), req.params.followId, reason);
    res.json({ success: true, message: "Follow relationship removed.", data });
  } catch (error) { next(error); }
}

export async function adminListReportsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminListReports({
      category: typeof req.query.category === "string" ? req.query.category : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      targetUserId: typeof req.query.targetUserId === "string" ? req.query.targetUserId : undefined,
      dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 20
    });
    res.json({ success: true, message: "Reports retrieved.", data: data.reports, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function adminReportDetailController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminGetReportDetail(req.params.reportId);
    res.json({ success: true, message: "Report detail retrieved.", data });
  } catch (error) { next(error); }
}

export async function adminProcessReportController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminProcessReport(requireAdminActor(req), req.params.reportId, req.body ?? {});
    res.json({ success: true, message: "Report processed.", data });
  } catch (error) { next(error); }
}

export async function adminListHashtagsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminListHashtags({
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 30
    });
    res.json({ success: true, message: "Hashtags retrieved.", data: data.hashtags, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function adminUpdateHashtagController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminUpdateHashtag(requireAdminActor(req), req.params.hashtagId, req.body ?? {});
    res.json({ success: true, message: "Hashtag updated.", data });
  } catch (error) { next(error); }
}

export async function adminGetSettingsController(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminGetCommunitySettings();
    res.json({ success: true, message: "Community settings retrieved.", data });
  } catch (error) { next(error); }
}

export async function adminUpdateSettingsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminUpdateCommunitySettings(requireAdminActor(req), req.body ?? {});
    res.json({ success: true, message: "Community settings saved.", data });
  } catch (error) { next(error); }
}

export async function adminNotificationActivityController(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminListNotificationActivity();
    res.json({ success: true, message: "Notification activity retrieved.", data });
  } catch (error) { next(error); }
}

export async function adminSendAnnouncementController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminSendAnnouncement(requireAdminActor(req), req.body ?? {});
    res.status(201).json({ success: true, message: "Announcement dispatched.", data });
  } catch (error) { next(error); }
}

export async function adminToggleAnnouncementController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const isVisible = req.body?.isVisible === true;
    const data = await adminToggleAnnouncementVisibility(requireAdminActor(req), req.params.announcementId, isVisible);
    res.json({ success: true, message: "Announcement visibility updated.", data });
  } catch (error) { next(error); }
}

export async function adminAuditLogsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminListAuditLogs({
      action: typeof req.query.action === "string" ? req.query.action : undefined,
      targetType: typeof req.query.targetType === "string" ? req.query.targetType : undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 30
    });
    res.json({ success: true, message: "Audit logs retrieved.", data: data.logs, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function adminModerationHistoryController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminListModerationHistory({
      targetUserId: typeof req.query.targetUserId === "string" ? req.query.targetUserId : undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 30
    });
    res.json({ success: true, message: "Moderation history retrieved.", data: data.records, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function adminRecoveryItemsController(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await adminGetRecoveryItems();
    res.json({ success: true, message: "Recovery items retrieved.", data });
  } catch (error) { next(error); }
}
