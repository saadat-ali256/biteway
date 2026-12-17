import { Router } from "express";
import multer from "multer";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import {
  adminAuditLogsController,
  adminCleanupImagesController,
  adminCommunityOverviewController,
  adminEngagementController,
  adminGetSettingsController,
  adminListCommentsController,
  adminListHashtagsController,
  adminListImagesController,
  adminListPostsController,
  adminListProfilesController,
  adminListReportsController,
  adminModerateCommentController,
  adminModerateProfileController,
  adminModerationHistoryController,
  adminNotificationActivityController,
  adminPermanentDeletePostController,
  adminPermanentDeleteProfileController,
  adminPostDetailController,
  adminProcessReportController,
  adminProfileDetailController,
  adminRecoveryItemsController,
  adminRemoveFollowController,
  adminRemoveImageController,
  adminReplaceImageController,
  adminReportDetailController,
  adminSendAnnouncementController,
  adminSoftDeleteProfileController,
  adminToggleAnnouncementController,
  adminUpdateHashtagController,
  adminUpdatePostController,
  adminUpdateProfileController,
  adminUpdateProfileMediaController,
  adminUpdateSettingsController
} from "../controllers/communityAdminController";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 21 * 1024 * 1024, files: 1 }
});

const router = Router();

// Overview
router.get("/overview", adminCommunityOverviewController);

// User & Profile Management
router.get("/profiles", adminListProfilesController);
router.get("/profiles/:profileId", adminProfileDetailController);
router.patch("/profiles/:profileId", requireCsrfToken, adminUpdateProfileController);
router.post("/profiles/:profileId/avatar", requireCsrfToken, upload.single("image"), adminUpdateProfileMediaController("AVATAR"));
router.post("/profiles/:profileId/cover", requireCsrfToken, upload.single("image"), adminUpdateProfileMediaController("COVER"));
router.post("/profiles/:profileId/moderate", requireCsrfToken, adminModerateProfileController);
router.post("/profiles/:profileId/soft-delete", requireCsrfToken, adminSoftDeleteProfileController);
router.post("/profiles/:profileId/permanent-delete", requireCsrfToken, adminPermanentDeleteProfileController);

// Post Management
router.get("/posts", adminListPostsController);
router.get("/posts/:postId", adminPostDetailController);
router.patch("/posts/:postId", requireCsrfToken, adminUpdatePostController);
router.post("/posts/:postId/permanent-delete", requireCsrfToken, adminPermanentDeletePostController);

// Image Management
router.get("/images", adminListImagesController);
router.post("/images/cleanup-unused", requireCsrfToken, adminCleanupImagesController);
router.post("/images/:imageId/remove", requireCsrfToken, adminRemoveImageController);
router.post("/images/:imageId/replace", requireCsrfToken, upload.single("image"), adminReplaceImageController);

// Comment & Reply Management
router.get("/comments", adminListCommentsController);
router.patch("/comments/:commentId", requireCsrfToken, adminModerateCommentController);

// Engagement (Likes & Follows)
router.get("/engagement", adminEngagementController);
router.delete("/follows/:followId", requireCsrfToken, adminRemoveFollowController);

// Reports Management Center
router.get("/reports", adminListReportsController);
router.get("/reports/:reportId", adminReportDetailController);
router.post("/reports/:reportId/process", requireCsrfToken, adminProcessReportController);

// Hashtag & Discovery Management
router.get("/hashtags", adminListHashtagsController);
router.patch("/hashtags/:hashtagId", requireCsrfToken, adminUpdateHashtagController);

// Community Settings
router.get("/settings", adminGetSettingsController);
router.patch("/settings", requireCsrfToken, adminUpdateSettingsController);

// Notifications & Announcements
router.get("/notifications", adminNotificationActivityController);
router.post("/announcements", requireCsrfToken, adminSendAnnouncementController);
router.patch("/announcements/:announcementId", requireCsrfToken, adminToggleAnnouncementController);

// Audit Logs, Moderation History & Recovery
router.get("/audit-logs", adminAuditLogsController);
router.get("/moderation-history", adminModerationHistoryController);
router.get("/recovery", adminRecoveryItemsController);

export default router;
