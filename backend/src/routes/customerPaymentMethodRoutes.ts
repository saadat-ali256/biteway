import { Router } from "express";
import rateLimit from "express-rate-limit";
import { authenticate } from "../middleware/authenticate";
import { authorizePermission } from "../middleware/authorizePermission";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import {
  completeSavedPaymentCardSetup,
  createSavedPaymentCardSetup,
  listSavedPaymentCards,
  removeSavedPaymentCard,
  setDefaultSavedPaymentCard
} from "../controllers/customerPaymentMethodController";

const router = Router();
router.use(authenticate, authorizePermission("orders.view_own"));
router.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
router.get("/", listSavedPaymentCards);
router.post(
  "/setup-intent",
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false }),
  requireCsrfToken,
  createSavedPaymentCardSetup
);
router.post("/setup-intent/complete", requireCsrfToken, completeSavedPaymentCardSetup);
router.patch("/:paymentMethodId/default", requireCsrfToken, setDefaultSavedPaymentCard);
router.delete("/:paymentMethodId", requireCsrfToken, removeSavedPaymentCard);
export default router;
