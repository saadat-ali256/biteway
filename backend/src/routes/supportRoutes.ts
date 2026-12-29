import { Router } from "express";
import rateLimit from "express-rate-limit";
import { authenticate } from "../middleware/authenticate";
import { authorizePermission } from "../middleware/authorizePermission";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import {
  getUserSupportTicket,
  getUserSupportTickets,
  postEscalateSupportTicket,
  postUserSupportMessage,
  postUserSupportTicket
} from "../controllers/marketplaceExtensionsController";

const router = Router();
const supportLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false });

router.use(authenticate, authorizePermission("support.manage_own"));
router.get("/tickets", getUserSupportTickets);
router.get("/tickets/:ticketId", getUserSupportTicket);
router.post("/tickets", supportLimiter, requireCsrfToken, postUserSupportTicket);
router.post("/tickets/:ticketId/messages", supportLimiter, requireCsrfToken, postUserSupportMessage);
router.post("/tickets/:ticketId/escalate", supportLimiter, requireCsrfToken, postEscalateSupportTicket);

export default router;
