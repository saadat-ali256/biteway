import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { authenticate } from "../middleware/authenticate";
import { authorizePermission } from "../middleware/authorizePermission";
import { authorizeRoles } from "../middleware/authorizeRoles";
import { mutationLimiter, uploadLimiter } from "../middleware/rateLimiters";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import { MAX_CHAT_ATTACHMENT_BYTES } from "../utils/chatAttachmentStorage";
import {
  adminChatDirectoryController,
  adminListChatReportsController,
  adminModerateChatReportController,
  adminSupportInboxController,
  adminUpdateSupportConversationController,
  createOrOpenConversationController,
  downloadChatAttachmentController,
  getConversationMessagesController,
  getUnreadChatCountController,
  listMyConversationsController,
  markDeliveredController,
  markReadController,
  reportChatController,
  sendChatMessageController
} from "../controllers/chatController";

const router = Router();

const chatUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_CHAT_ATTACHMENT_BYTES,
    files: 1
  }
});

function maybeMultipartUpload(req: Request, res: Response, next: NextFunction): void {
  const contentType = req.headers["content-type"] ?? "";
  if (contentType.includes("multipart/form-data")) {
    uploadLimiter(req, res, (err) => {
      if (err) return next(err);
      chatUpload.single("attachment")(req, res, next);
    });
    return;
  }
  next();
}

router.use(authenticate);

// User conversation & messaging routes
router.get("/unread-count", getUnreadChatCountController);
router.get("/conversations", listMyConversationsController);
router.post("/conversations", mutationLimiter, requireCsrfToken, createOrOpenConversationController);
router.get("/conversations/:conversationId/messages", getConversationMessagesController);
router.post(
  "/conversations/:conversationId/messages",
  mutationLimiter,
  requireCsrfToken,
  maybeMultipartUpload,
  sendChatMessageController
);
router.post("/conversations/:conversationId/delivered", requireCsrfToken, markDeliveredController);
router.post("/conversations/:conversationId/read", requireCsrfToken, markReadController);
router.get("/conversations/:conversationId/messages/:messageId/attachment", downloadChatAttachmentController);
router.post("/reports", mutationLimiter, requireCsrfToken, reportChatController);

// Admin support inbox & moderation routes
router.get("/admin/inbox", authorizeRoles("SUPER_ADMIN", "ADMIN"), authorizePermission("support.manage"), adminSupportInboxController);
router.get("/admin/directory", authorizeRoles("SUPER_ADMIN", "ADMIN"), authorizePermission("support.manage"), adminChatDirectoryController);
router.patch("/admin/conversations/:conversationId", authorizeRoles("SUPER_ADMIN", "ADMIN"), authorizePermission("support.manage"), requireCsrfToken, adminUpdateSupportConversationController);
router.get("/admin/reports", authorizeRoles("SUPER_ADMIN", "ADMIN"), authorizePermission("support.manage"), adminListChatReportsController);
router.post("/admin/reports/:reportId/moderate", authorizeRoles("SUPER_ADMIN", "ADMIN"), authorizePermission("support.manage"), requireCsrfToken, adminModerateChatReportController);

export default router;
