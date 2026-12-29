import { Router } from "express";
import rateLimit from "express-rate-limit";
import { getNotifications, markAllRead, markRead } from "../controllers/notificationController";
import { authenticate } from "../middleware/authenticate";
import { authorizeRoles } from "../middleware/authorizeRoles";
import { requireCsrfToken } from "../middleware/requireCsrfToken";

const router = Router();
const readLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false });
const writeLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false });

router.use(authenticate, authorizeRoles("CUSTOMER", "RESTAURANT", "RESTAURANT_OWNER", "RIDER", "ADMIN", "SUPER_ADMIN"));
router.get("/", readLimiter, getNotifications);
router.patch("/:notificationId/read", writeLimiter, requireCsrfToken, markRead);
router.post("/read-all", writeLimiter, requireCsrfToken, markAllRead);

export default router;
