import { Router } from "express";
import { authenticate } from "../middleware/authenticate";
import { authorizeRoles } from "../middleware/authorizeRoles";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import { mutationLimiter } from "../middleware/rateLimiters";
import {
  deleteRecentlyViewed,
  getCustomerDashboard,
  patchCustomerPreferences,
  postRecentlyViewed,
  postToggleFavoriteMenuItem,
  postToggleFavoriteRestaurant
} from "../controllers/customerDashboardController";

const router = Router();
router.use(authenticate, authorizeRoles("CUSTOMER"));
router.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });

router.get("/", getCustomerDashboard);
router.patch("/preferences", requireCsrfToken, mutationLimiter, patchCustomerPreferences);
router.post("/favorites/restaurants/:restaurantId", requireCsrfToken, mutationLimiter, postToggleFavoriteRestaurant);
router.post("/favorites/menu-items/:menuItemId", requireCsrfToken, mutationLimiter, postToggleFavoriteMenuItem);
router.post("/recently-viewed", requireCsrfToken, mutationLimiter, postRecentlyViewed);
router.delete("/recently-viewed", requireCsrfToken, mutationLimiter, deleteRecentlyViewed);

export default router;
