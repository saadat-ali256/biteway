import { Router } from "express";
import { authenticate } from "../middleware/authenticate";
import { authorizePermission } from "../middleware/authorizePermission";
import { getRiderDashboard, getRiderDocument, getRiderDeliveries, resubmitRiderApplication, updateRiderProfile } from "../controllers/riderOnboardingController";
import { riderAvailability, updateRiderAvailabilityController } from "../controllers/riderAvailabilityController";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import {
  acceptOpenRiderDeliveryRequest,
  acceptRiderAssignment,
  getCurrentAssignment,
  getOpenDeliveryRequests,
  rejectOpenRiderDeliveryRequest,
  rejectRiderAssignment,
  releaseRiderAssignment
} from "../controllers/riderAssignmentController";
import { completeRiderDelivery, failRiderDelivery, getCurrentDelivery, getRiderProofPhoto, pickupRiderDelivery, startRiderDelivery } from "../controllers/riderDeliveryController";
import { confirmRiderCodCollection } from "../controllers/paymentController";
import { downloadRiderFinancialCsvController, getRiderCashLedgerController, getRiderEarningsController, submitRiderCashReturnController } from "../controllers/riderCashReturnController";
import {
  getRiderWalletController,
  riderPayoutAccountHandlers,
  submitRiderCashoutController
} from "../controllers/payoutController";
import {
  setRiderDeliveryLocationConsentController,
  setRiderLocationConsentController,
  updateRiderAvailabilityLocationController,
  updateRiderDeliveryLocationController,
  updateRiderLocationController
} from "../controllers/riderLocationController";

const router = Router();
router.use(authenticate);
router.get("/dashboard", authorizePermission("profile.manage"), getRiderDashboard);
router.patch("/profile", authorizePermission("profile.manage"), requireCsrfToken, updateRiderProfile);
router.get("/availability", authorizePermission("rider.availability.manage"), riderAvailability);
router.patch("/availability", authorizePermission("rider.availability.manage"), requireCsrfToken, updateRiderAvailabilityController);
router.patch("/location-consent", authorizePermission("rider.availability.manage"), requireCsrfToken, setRiderLocationConsentController);
router.post("/location", authorizePermission("rider.availability.manage"), requireCsrfToken, updateRiderLocationController);
router.post("/availability/location", authorizePermission("rider.availability.manage"), requireCsrfToken, updateRiderAvailabilityLocationController);
router.get("/assignments/current", authorizePermission("rider.deliveries.manage"), getCurrentAssignment);
router.get("/assignments/requests", authorizePermission("rider.deliveries.manage"), getOpenDeliveryRequests);
router.post("/deliveries/:deliveryId/reject", authorizePermission("rider.deliveries.manage"), requireCsrfToken, rejectOpenRiderDeliveryRequest);
router.post("/deliveries/:deliveryId/claim", authorizePermission("rider.deliveries.manage"), requireCsrfToken, acceptOpenRiderDeliveryRequest);
router.post("/assignments/:assignmentId/accept", authorizePermission("rider.deliveries.manage"), requireCsrfToken, acceptRiderAssignment);
router.post("/assignments/:assignmentId/reject", authorizePermission("rider.deliveries.manage"), requireCsrfToken, rejectRiderAssignment);
router.post("/assignments/:assignmentId/release", authorizePermission("rider.deliveries.manage"), requireCsrfToken, releaseRiderAssignment);
router.get("/deliveries/current", authorizePermission("rider.deliveries.manage"), getCurrentDelivery);
router.patch("/deliveries/:deliveryId/location-consent", authorizePermission("rider.deliveries.manage"), requireCsrfToken, setRiderDeliveryLocationConsentController);
router.post("/deliveries/:deliveryId/location", authorizePermission("rider.deliveries.manage"), requireCsrfToken, updateRiderDeliveryLocationController);
router.post("/deliveries/:deliveryId/pickup", authorizePermission("rider.deliveries.manage"), requireCsrfToken, pickupRiderDelivery);
router.post("/deliveries/:deliveryId/start", authorizePermission("rider.deliveries.manage"), requireCsrfToken, startRiderDelivery);
router.post("/deliveries/:deliveryId/complete", authorizePermission("rider.deliveries.manage"), requireCsrfToken, completeRiderDelivery);
router.get("/deliveries/:deliveryId/proof-photo", authorizePermission("rider.deliveries.manage"), getRiderProofPhoto);
router.post("/deliveries/:deliveryId/cod-collection", authorizePermission("rider.deliveries.manage"), requireCsrfToken, confirmRiderCodCollection);
router.post("/deliveries/:deliveryId/fail", authorizePermission("rider.deliveries.manage"), requireCsrfToken, failRiderDelivery);
router.post("/application", authorizePermission("profile.manage"), requireCsrfToken, resubmitRiderApplication);
router.get("/documents/:documentId", authorizePermission("profile.manage"), getRiderDocument);
router.get("/deliveries", authorizePermission("rider.deliveries.manage"), getRiderDeliveries);
router.get("/earnings", authorizePermission("rider.earnings.view"), getRiderEarningsController);
router.get("/exports/financial.csv", authorizePermission("rider.earnings.view"), downloadRiderFinancialCsvController);
router.get("/cash-ledger", authorizePermission("rider.earnings.view"), getRiderCashLedgerController);
router.post("/cash-returns", authorizePermission("rider.cash.manage"), requireCsrfToken, submitRiderCashReturnController);
router.get("/wallet", authorizePermission("rider.earnings.view"), getRiderWalletController);
router.post("/payouts", authorizePermission("rider.earnings.view"), requireCsrfToken, submitRiderCashoutController);
router.get("/payout-accounts", authorizePermission("rider.earnings.view"), riderPayoutAccountHandlers.list);
router.post("/payout-accounts", authorizePermission("rider.earnings.view"), requireCsrfToken, riderPayoutAccountHandlers.create);
router.patch("/payout-accounts/:accountId", authorizePermission("rider.earnings.view"), requireCsrfToken, riderPayoutAccountHandlers.update);
router.post("/payout-accounts/:accountId/default", authorizePermission("rider.earnings.view"), requireCsrfToken, riderPayoutAccountHandlers.setDefault);
router.delete("/payout-accounts/:accountId", authorizePermission("rider.earnings.view"), requireCsrfToken, riderPayoutAccountHandlers.remove);
export default router;
