import { Router } from "express";
import { authenticate } from "../middleware/authenticate";
import { authorizePermission } from "../middleware/authorizePermission";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import { applyReferral, getLoyalty, getReferral, redeemPoints, updateMarketing } from "../controllers/loyaltyController";

const router = Router();
router.use(authenticate, authorizePermission("orders.view_own"));
router.get("/", getLoyalty);
router.post("/redeem", requireCsrfToken, redeemPoints);
router.get("/referral", getReferral);
router.post("/referral/apply", requireCsrfToken, applyReferral);
router.patch("/marketing", requireCsrfToken, updateMarketing);
export default router;
