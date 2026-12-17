import { Router } from "express";
import { receiveStripeWebhook } from "../controllers/stripePaymentController";

const router = Router();
router.post("/", receiveStripeWebhook);
export default router;
