import { Router } from "express";
import multer from "multer";
import { authenticate, optionalAuthenticate } from "../middleware/authenticate";
import { mutationLimiter, publicSearchLimiter, uploadLimiter } from "../middleware/rateLimiters";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import {
  blockUserController,
  checkUsernameController,
  createCommentController,
  createPostController,
  deleteCommentController,
  deleteOwnPostController,
  editCommentController,
  followUserController,
  getBlockedUsersController,
  getCommunityConfig,
  getCommunityFeedController,
  getCommunityMediaController,
  getDiscoveryController,
  getFollowersController,
  getFollowingController,
  getMyLikedPostsController,
  getMyNotificationsController,
  getMyProfileController,
  getMySavedPostsController,
  getPostByIdController,
  getPostCommentsController,
  getPostLikesController,
  getProfilePostsController,
  getPublicProfileController,
  getSuggestedProfilesController,
  getTagRestaurantsController,
  getUnreadNotificationCountController,
  likePostController,
  markAllNotificationsReadController,
  markNotificationReadController,
  removeFollowerController,
  savePostController,
  searchCommunityController,
  sharePostController,
  submitReportController,
  unblockUserController,
  unfollowUserController,
  unlikePostController,
  unsavePostController,
  updateMyAvatarController,
  updateMyCoverController,
  updateMyProfileController,
  updateOwnPostController,
  uploadPostImageController
} from "../controllers/communityController";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 21 * 1024 * 1024, files: 1 }
});

const router = Router();

// Public media delivery
router.get("/media/:storageKey", getCommunityMediaController);

// Public config, discovery, feed, search, profiles, posts
router.get("/config", getCommunityConfig);
router.get("/feed", optionalAuthenticate, getCommunityFeedController);
router.get("/discovery", optionalAuthenticate, getDiscoveryController);
router.get("/search", publicSearchLimiter, optionalAuthenticate, searchCommunityController);
router.get("/suggested-profiles", optionalAuthenticate, getSuggestedProfilesController);
router.get("/restaurants", getTagRestaurantsController);

// Authenticated profile & private lists (placed before :identifier)
router.get("/profile/me", authenticate, getMyProfileController);
router.get("/profile/check-username", optionalAuthenticate, checkUsernameController);
router.patch("/profile/me", authenticate, mutationLimiter, requireCsrfToken, updateMyProfileController);
router.post("/profile/me/avatar", authenticate, uploadLimiter, requireCsrfToken, upload.single("image"), updateMyAvatarController);
router.post("/profile/me/cover", authenticate, uploadLimiter, requireCsrfToken, upload.single("image"), updateMyCoverController);
router.get("/liked-posts", authenticate, getMyLikedPostsController);
router.get("/saved-posts", authenticate, getMySavedPostsController);
router.get("/blocks", authenticate, getBlockedUsersController);

// Community notifications (authenticated user only)
router.get("/notifications", authenticate, getMyNotificationsController);
router.get("/notifications/unread-count", authenticate, getUnreadNotificationCountController);
router.patch("/notifications/:notificationId/read", authenticate, requireCsrfToken, markNotificationReadController);
router.post("/notifications/read-all", authenticate, requireCsrfToken, markAllNotificationsReadController);

// Public profiles & follow lists
router.get("/profiles/:identifier", optionalAuthenticate, getPublicProfileController);
router.get("/profiles/:identifier/posts", optionalAuthenticate, getProfilePostsController);
router.get("/profiles/:identifier/followers", optionalAuthenticate, getFollowersController);
router.get("/profiles/:identifier/following", optionalAuthenticate, getFollowingController);

// Posts CRUD & media upload
router.post("/posts/upload-image", authenticate, uploadLimiter, requireCsrfToken, upload.single("image"), uploadPostImageController);
router.post("/posts", authenticate, mutationLimiter, requireCsrfToken, createPostController);
router.get("/posts/:postId", optionalAuthenticate, getPostByIdController);
router.patch("/posts/:postId", authenticate, mutationLimiter, requireCsrfToken, updateOwnPostController);
router.delete("/posts/:postId", authenticate, mutationLimiter, requireCsrfToken, deleteOwnPostController);
router.post("/posts/:postId/share", mutationLimiter, sharePostController);

// Likes & Saves
router.post("/posts/:postId/like", authenticate, mutationLimiter, requireCsrfToken, likePostController);
router.delete("/posts/:postId/like", authenticate, mutationLimiter, requireCsrfToken, unlikePostController);
router.get("/posts/:postId/likes", getPostLikesController);
router.post("/posts/:postId/save", authenticate, mutationLimiter, requireCsrfToken, savePostController);
router.delete("/posts/:postId/save", authenticate, mutationLimiter, requireCsrfToken, unsavePostController);

// Comments & replies
router.get("/posts/:postId/comments", optionalAuthenticate, getPostCommentsController);
router.post("/posts/:postId/comments", authenticate, mutationLimiter, requireCsrfToken, createCommentController);
router.patch("/comments/:commentId", authenticate, mutationLimiter, requireCsrfToken, editCommentController);
router.delete("/comments/:commentId", authenticate, mutationLimiter, requireCsrfToken, deleteCommentController);

// Follows & Blocks
router.post("/follows/:targetId", authenticate, mutationLimiter, requireCsrfToken, followUserController);
router.delete("/follows/:targetId", authenticate, mutationLimiter, requireCsrfToken, unfollowUserController);
router.delete("/followers/:followerId", authenticate, mutationLimiter, requireCsrfToken, removeFollowerController);
router.post("/blocks/:targetId", authenticate, mutationLimiter, requireCsrfToken, blockUserController);
router.delete("/blocks/:targetId", authenticate, mutationLimiter, requireCsrfToken, unblockUserController);

// Reports
router.post("/reports", authenticate, mutationLimiter, requireCsrfToken, submitReportController);

export default router;
