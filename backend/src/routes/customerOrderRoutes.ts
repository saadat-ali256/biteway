import { Router } from "express";
import { authenticate } from "../middleware/authenticate";
import { authorizePermission } from "../middleware/authorizePermission";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import { getCustomerPayment } from "../controllers/paymentController";
import {
  createCustomerOrder,
  deleteCustomerDeliveryLocation,
  getCustomerOrder,
  getCustomerOrderSummary,
  getCustomerOrderTimeline,
  getCustomerTracking,
  listCustomerOrders,
  reorderCustomerOrder
} from "../controllers/customerTrackingController";
import { cancelCustomerOrder, getCustomerCancellation } from "../controllers/orderCancellationController";
import { confirmCustomerStripePayment, createCustomerStripeCheckout, createCustomerStripePaymentIntent } from "../controllers/stripePaymentController";
import { createCustomerRefundRequest, listCustomerRefundRequests } from "../controllers/refundController";
import { getCustomerReview, postCustomerReview, validateCustomerCoupon } from "../controllers/marketplaceExtensionsController";
import { getCustomerOrderProofPhoto, getCustomerOrderRiderPhoto } from "../controllers/riderDeliveryController";

const router = Router();
router.use(authenticate, authorizePermission("orders.view_own"));
router.get("/", listCustomerOrders);
router.get("/summary", getCustomerOrderSummary);
router.post("/validate-coupon", requireCsrfToken, validateCustomerCoupon);
router.post("/", requireCsrfToken, createCustomerOrder);
router.post("/:orderId/checkout", requireCsrfToken, createCustomerStripeCheckout);
router.post("/:orderId/payment-intent", requireCsrfToken, createCustomerStripePaymentIntent);
router.post("/:orderId/payment-confirm", requireCsrfToken, confirmCustomerStripePayment);
router.get("/:orderId/refunds", listCustomerRefundRequests);
router.post("/:orderId/refunds", requireCsrfToken, createCustomerRefundRequest);
router.post("/:orderId/reorder", requireCsrfToken, reorderCustomerOrder);
router.post("/:orderId/cancel", authorizePermission("orders.cancel_own"), requireCsrfToken, cancelCustomerOrder);
router.delete("/:orderId/delivery-location", requireCsrfToken, deleteCustomerDeliveryLocation);
router.get("/:orderId/cancellation", getCustomerCancellation);
router.get("/:orderId/timeline", getCustomerOrderTimeline);
router.get("/:orderId/payment", getCustomerPayment);
router.get("/:orderId/review", getCustomerReview);
router.post("/:orderId/review", authorizePermission("reviews.manage_own"), requireCsrfToken, postCustomerReview);
router.get("/:orderId", getCustomerOrder);
router.get("/:orderId/proof-photo", getCustomerOrderProofPhoto);
router.get("/:orderId/rider-photo", getCustomerOrderRiderPhoto);
router.get("/:orderId/delivery", getCustomerTracking);
export default router;
