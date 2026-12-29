import { Router } from "express";
import multer from "multer";
import { authenticate } from "../middleware/authenticate";
import { authorizePermission } from "../middleware/authorizePermission";
import {
  deleteRestaurantGalleryImage,
  getRestaurantOwnerDashboard,
  getRestaurantOwnerDocument,
  submitRestaurantApplication,
  updateRestaurantOwnerProfile,
  uploadRestaurantGalleryImage
} from "../controllers/restaurantOwnerController";
import { bulkUpdateMenuItems, createMenuCategory, createMenuItem, deactivateMenuItem, getOwnedMenu, updateMenuItem } from "../controllers/restaurantOwnerMenuController";
import {
  createOwnedCustomizationGroupController,
  deleteOwnedCustomizationGroupController,
  getOwnedCustomizationGroupsController,
  updateOwnedCustomizationGroupController
} from "../controllers/productCustomizationController";
import { collectPickupOrderCash, downloadOwnedFinancialCsv, getOwnedRestaurantLiveMapController, getOwnedRestaurantOrders, getOwnedRestaurantSalesSummary, updateRestaurantOrderStatus } from "../controllers/restaurantOwnerOrderController";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import { cancelRestaurantOrder, getRestaurantCancellation } from "../controllers/orderCancellationController";
import { getOwnedRestaurantPayouts, submitOwnedRestaurantPayout } from "../controllers/restaurantPayoutController";
import {
  addOwnedBranchController,
  deleteOwnedBranchController,
  getOwnedBranchesController,
  updateOwnedBranchController
} from "../controllers/restaurantBranchController";
import { restaurantPayoutAccountHandlers } from "../controllers/payoutController";
import {
  confirmRestaurantRiderCashReturnController,
  getRestaurantRiderCashReturnController,
  listRestaurantRiderCashReturnsController,
  rejectRestaurantRiderCashReturnController
} from "../controllers/restaurantCashReturnController";
import {
  deleteOwnedStaffMember,
  getOwnedCoupons,
  getOwnedDeal,
  getOwnedDeals,
  patchOwnedDeal,
  getOwnedReviews,
  getOwnedStaffList,
  patchOwnedCoupon,
  patchOwnedStaffMember,
  postOwnedCoupon,
  postOwnedProductDeal,
  postOwnedDeal,
  postOwnedDealCheckout,
  postOwnedDealPay,
  postOwnedReviewReply,
  postOwnedStaffMember
} from "../controllers/marketplaceExtensionsController";
import { getOwnedMarketing, getOwnedMarketingSlot, patchOwnedMarketing, postOwnedMarketing, postOwnedMarketingPay } from "../controllers/marketingSlotController";
import { uploadLimiter } from "../middleware/rateLimiters";

const ALLOWED_MARKETING_UPLOAD_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm"]);
const marketingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!ALLOWED_MARKETING_UPLOAD_MIMES.has(file.mimetype)) {
      callback(new Error("Upload a valid JPEG, PNG, WebP image or MP4/WebM video."));
      return;
    }
    callback(null, true);
  }
});

const router = Router();

router.use(authenticate);
router.get("/dashboard", authorizePermission("restaurant.profile.manage"), getRestaurantOwnerDashboard);
router.post("/application", authorizePermission("restaurant.profile.manage"), requireCsrfToken, submitRestaurantApplication);
router.patch("/profile", authorizePermission("restaurant.profile.manage"), requireCsrfToken, updateRestaurantOwnerProfile);
router.get("/branches", authorizePermission("restaurant.profile.manage"), getOwnedBranchesController);
router.post("/branches", authorizePermission("restaurant.profile.manage"), requireCsrfToken, addOwnedBranchController);
router.patch("/branches/:branchId", authorizePermission("restaurant.profile.manage"), requireCsrfToken, updateOwnedBranchController);
router.delete("/branches/:branchId", authorizePermission("restaurant.profile.manage"), requireCsrfToken, deleteOwnedBranchController);
router.post("/gallery", authorizePermission("restaurant.profile.manage"), requireCsrfToken, uploadRestaurantGalleryImage);
router.delete("/gallery/:documentId", authorizePermission("restaurant.profile.manage"), requireCsrfToken, deleteRestaurantGalleryImage);
router.get("/documents/:documentId", authorizePermission("restaurant.profile.manage"), getRestaurantOwnerDocument);
router.get("/menu", authorizePermission("restaurant.menu.manage"), getOwnedMenu);
router.post("/menu/categories", authorizePermission("restaurant.menu.manage"), requireCsrfToken, createMenuCategory);
router.post("/menu/bulk", authorizePermission("restaurant.menu.manage"), requireCsrfToken, bulkUpdateMenuItems);
router.post("/menu", authorizePermission("restaurant.menu.manage"), requireCsrfToken, createMenuItem);
router.patch("/menu/:menuItemId", authorizePermission("restaurant.menu.manage"), requireCsrfToken, updateMenuItem);
router.delete("/menu/:menuItemId", authorizePermission("restaurant.menu.manage"), requireCsrfToken, deactivateMenuItem);
router.get("/customizations", authorizePermission("restaurant.menu.manage"), getOwnedCustomizationGroupsController);
router.post("/customizations", authorizePermission("restaurant.menu.manage"), requireCsrfToken, createOwnedCustomizationGroupController);
router.patch("/customizations/:groupId", authorizePermission("restaurant.menu.manage"), requireCsrfToken, updateOwnedCustomizationGroupController);
router.delete("/customizations/:groupId", authorizePermission("restaurant.menu.manage"), requireCsrfToken, deleteOwnedCustomizationGroupController);
router.get("/orders", authorizePermission("restaurant.orders.manage"), getOwnedRestaurantOrders);
router.get("/live-map", authorizePermission("restaurant.orders.manage"), getOwnedRestaurantLiveMapController);
router.get("/sales", authorizePermission("restaurant.orders.manage"), getOwnedRestaurantSalesSummary);
router.get("/exports/financial.csv", authorizePermission("restaurant.orders.manage"), downloadOwnedFinancialCsv);
router.get("/orders/:orderId/cancellation", authorizePermission("restaurant.orders.manage"), getRestaurantCancellation);
router.post("/orders/:orderId/cancel", authorizePermission("restaurant.orders.manage"), requireCsrfToken, cancelRestaurantOrder);
router.patch("/orders/:orderId/status", authorizePermission("restaurant.orders.manage"), requireCsrfToken, updateRestaurantOrderStatus);
router.post("/orders/:orderId/pickup-payment", authorizePermission("restaurant.orders.manage"), requireCsrfToken, collectPickupOrderCash);
router.get("/payouts", authorizePermission("restaurant.payout.manage"), getOwnedRestaurantPayouts);
router.post("/payouts", authorizePermission("restaurant.payout.manage"), requireCsrfToken, submitOwnedRestaurantPayout);
router.get("/payout-accounts", authorizePermission("restaurant.payout.manage"), restaurantPayoutAccountHandlers.list);
router.post("/payout-accounts", authorizePermission("restaurant.payout.manage"), requireCsrfToken, restaurantPayoutAccountHandlers.create);
router.patch("/payout-accounts/:accountId", authorizePermission("restaurant.payout.manage"), requireCsrfToken, restaurantPayoutAccountHandlers.update);
router.post("/payout-accounts/:accountId/default", authorizePermission("restaurant.payout.manage"), requireCsrfToken, restaurantPayoutAccountHandlers.setDefault);
router.delete("/payout-accounts/:accountId", authorizePermission("restaurant.payout.manage"), requireCsrfToken, restaurantPayoutAccountHandlers.remove);
router.get("/cash-returns", authorizePermission("restaurant.orders.manage"), listRestaurantRiderCashReturnsController);
router.get("/cash-returns/:returnId", authorizePermission("restaurant.orders.manage"), getRestaurantRiderCashReturnController);
router.post("/cash-returns/:returnId/confirm", authorizePermission("restaurant.orders.manage"), requireCsrfToken, confirmRestaurantRiderCashReturnController);
router.post("/cash-returns/:returnId/reject", authorizePermission("restaurant.orders.manage"), requireCsrfToken, rejectRestaurantRiderCashReturnController);
router.get("/reviews", authorizePermission("restaurant.orders.manage"), getOwnedReviews);
router.post("/reviews/:reviewId/reply", authorizePermission("restaurant.orders.manage"), requireCsrfToken, postOwnedReviewReply);
router.get("/staff", authorizePermission("restaurant.profile.manage"), getOwnedStaffList);
router.post("/staff", authorizePermission("restaurant.profile.manage"), requireCsrfToken, postOwnedStaffMember);
router.patch("/staff/:staffId", authorizePermission("restaurant.profile.manage"), requireCsrfToken, patchOwnedStaffMember);
router.delete("/staff/:staffId", authorizePermission("restaurant.profile.manage"), requireCsrfToken, deleteOwnedStaffMember);
router.get("/deals", authorizePermission("restaurant.profile.manage"), getOwnedDeals);
router.get("/deals/:dealId", authorizePermission("restaurant.profile.manage"), getOwnedDeal);
router.post("/deals", authorizePermission("restaurant.profile.manage"), requireCsrfToken, postOwnedDeal);
router.patch("/deals/:dealId", authorizePermission("restaurant.profile.manage"), requireCsrfToken, patchOwnedDeal);
router.post("/deals/:dealId/checkout", authorizePermission("restaurant.profile.manage"), requireCsrfToken, postOwnedDealCheckout);
router.post("/deals/:dealId/pay", authorizePermission("restaurant.profile.manage"), requireCsrfToken, postOwnedDealPay);
router.get("/coupons", authorizePermission("restaurant.profile.manage"), getOwnedCoupons);
router.post("/coupons", authorizePermission("restaurant.profile.manage"), requireCsrfToken, postOwnedCoupon);
router.post("/product-deals", authorizePermission("restaurant.profile.manage"), requireCsrfToken, postOwnedProductDeal);
router.patch("/coupons/:couponId", authorizePermission("restaurant.profile.manage"), requireCsrfToken, patchOwnedCoupon);
router.get("/marketing", authorizePermission("restaurant.profile.manage"), getOwnedMarketing);
router.get("/marketing/:slotId", authorizePermission("restaurant.profile.manage"), getOwnedMarketingSlot);
router.post("/marketing", authorizePermission("restaurant.profile.manage"), uploadLimiter, requireCsrfToken, marketingUpload.single("file"), postOwnedMarketing);
router.post("/marketing/:slotId/pay", authorizePermission("restaurant.profile.manage"), requireCsrfToken, postOwnedMarketingPay);
router.patch("/marketing/:slotId", authorizePermission("restaurant.profile.manage"), requireCsrfToken, patchOwnedMarketing);

export default router;
