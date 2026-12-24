import { Router } from "express";
import { getAdminAuditAndSecurity, getAdminDashboardSummary } from "../controllers/adminController";
import { createHomepageAdVideo, createHomepageCategoryImage, createHomepagePromotion, deleteHomepageAdVideo, deleteHomepagePromotion, editHomepagePromotion, getAdminHeroShowcaseCatalogController, getAdminHeroShowcaseController, saveAdminAnnouncement, saveAdminHeroShowcaseController, saveHomepageContent, updateHomepageAdVideoVisibility, updateHeroImage, uploadAdminHeroShowcaseImageController } from "../controllers/siteSettingsController";
import {
  approveRestaurant,
  getRestaurantDetails,
  listRestaurants,
  reactivateRestaurant,
  rejectRestaurant,
  suspendRestaurant,
  updateRestaurantLocation,
  updateCatalogPreviewVisibility
} from "../controllers/adminRestaurantController";
import { authenticate } from "../middleware/authenticate";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import {
  getAdminLocationEligibilityCheckController,
  getAdminLocationMonitoringController
} from "../controllers/adminLocationController";
import { authorizeRoles } from "../middleware/authorizeRoles";
import communityAdminRoutes from "./communityAdminRoutes";
import {
  approveRider,
  getRiderDocument,
  reactivateRider,
  rejectRider,
  riderDetails,
  riderHistory,
  listRiders,
  suspendRider
} from "../controllers/riderAdminController";
import { authorizePermission } from "../middleware/authorizePermission";
import {
  getAdminManagedRestaurantDashboard,
  getRestaurantAdminDocument,
  updateAdminManagedRestaurantProfile
} from "../controllers/restaurantOwnerController";
import {
  createAdminRestaurantMenuCategoryController,
  createAdminRestaurantMenuItemController,
  getAdminRestaurantMenu,
  updateAdminRestaurantMenuItemController
} from "../controllers/restaurantOwnerMenuController";
import {
  createAdminManagedCustomizationGroupController,
  getAdminManagedCustomizationGroupsController,
  listAdminCustomizationsController,
  patchAdminCustomizationGroupStatusController,
  patchAdminCustomizationOptionStatusController,
  updateAdminManagedCustomizationGroupController
} from "../controllers/productCustomizationController";
import {
  getAdminRestaurantOrders,
  getAdminRestaurantSalesSummary,
  updateAdminRestaurantOrderStatus
} from "../controllers/restaurantOwnerOrderController";
import { initiateDeliveryAssignment, listDeliveries } from "../controllers/adminDeliveryController";
import { getPaymentDetails, listPayments } from "../controllers/adminPaymentController";
import { decideRefundRequestController, issueAdminOrderRefundController, listRefundRequestsController } from "../controllers/refundController";
import {
  confirmAdminRiderCashReturnController,
  getAdminRiderCashReturnController,
  listAdminRiderCashReturnsController,
  rejectAdminRiderCashReturnController
} from "../controllers/adminRiderCashReturnController";
import {
  cancelAdminOrderController,
  confirmAdminCashReturnController,
  getAdminLiveMapController,
  getAdminOrderController,
  listAdminOrdersController
} from "../controllers/orderCancellationController";
import {
  getAdminCustomerController,
  listAdminCustomerOrdersController,
  listAdminCustomersController,
  updateAdminCustomerStatusController
} from "../controllers/adminCustomerController";
import {
  approveAdminRestaurantPayout,
  getAdminRestaurantPayouts,
  rejectAdminRestaurantPayout
} from "../controllers/restaurantPayoutController";
import { listAllAdminPayoutsController, updateAdminPayoutStatusController } from "../controllers/payoutController";
import {
  downloadAdminExportCsv,
  deleteAdminCouponController,
  getAdminCoupons,
  getAdminDeals,
  getAdminInfrastructure,
  getAdminOfferPerformance,
  getAdminReviews,
  getAdminSupportTickets,
  getAdminUsersList,
  getPublicPlatformConfig,
  patchAdminCoupon,
  patchAdminProductDealReview,
  patchAdminDeal,
  patchAdminInfrastructure,
  patchAdminPlatformConfig,
  patchAdminReviewStatus,
  patchAdminUserUpdate,
  postAdminCoupon,
  postAdminSupportReply,
  postAdminUserCreate
} from "../controllers/marketplaceExtensionsController";
import { getAdminLoyaltyOverview } from "../controllers/loyaltyController";

const router = Router();

router.use(authenticate, authorizeRoles("SUPER_ADMIN", "ADMIN"));

router.get("/dashboard/summary", authorizePermission("platform.dashboard"), getAdminDashboardSummary);
router.patch("/site/homepage", authorizePermission("platform.settings"), requireCsrfToken, saveHomepageContent);
router.patch("/site/announcement", authorizePermission("platform.settings"), requireCsrfToken, saveAdminAnnouncement);
router.patch("/site/hero-image", authorizePermission("platform.settings"), requireCsrfToken, updateHeroImage);
router.get("/site/hero-showcase", authorizePermission("platform.settings"), getAdminHeroShowcaseController);
router.get("/site/hero-showcase/catalog", authorizePermission("platform.settings"), getAdminHeroShowcaseCatalogController);
router.post("/site/hero-showcase/image", authorizePermission("platform.settings"), requireCsrfToken, uploadAdminHeroShowcaseImageController);
router.patch("/site/hero-showcase", authorizePermission("platform.settings"), requireCsrfToken, saveAdminHeroShowcaseController);
router.post("/site/homepage-ad-video", authorizePermission("platform.settings"), requireCsrfToken, createHomepageAdVideo);
router.patch("/site/homepage-ad-video", authorizePermission("platform.settings"), requireCsrfToken, updateHomepageAdVideoVisibility);
router.delete("/site/homepage-ad-video/:videoId", authorizePermission("platform.settings"), requireCsrfToken, deleteHomepageAdVideo);
router.delete("/site/homepage-ad-video", authorizePermission("platform.settings"), requireCsrfToken, deleteHomepageAdVideo);
router.post("/site/category-images", authorizePermission("platform.settings"), requireCsrfToken, createHomepageCategoryImage);
router.post("/site/promotional-images", authorizePermission("platform.settings"), requireCsrfToken, createHomepagePromotion);
router.patch("/site/promotional-images/:slideId", authorizePermission("platform.settings"), requireCsrfToken, editHomepagePromotion);
router.delete("/site/promotional-images/:slideId", authorizePermission("platform.settings"), requireCsrfToken, deleteHomepagePromotion);
router.get("/customers", authorizePermission("customers.manage"), listAdminCustomersController);
router.get("/customers/:customerId/orders", authorizePermission("customers.manage"), listAdminCustomerOrdersController);
router.get("/customers/:customerId", authorizePermission("customers.manage"), getAdminCustomerController);
router.patch("/customers/:customerId/status", authorizePermission("accounts.suspend"), requireCsrfToken, updateAdminCustomerStatusController);
router.get("/payments", authorizePermission("platform.reporting"), listPayments);
router.get("/payments/:orderId", authorizePermission("platform.reporting"), getPaymentDetails);
router.get("/refund-requests", authorizePermission("platform.reporting"), listRefundRequestsController);
router.post("/refund-requests/:requestId/approve", authorizePermission("platform.settings"), requireCsrfToken, decideRefundRequestController("APPROVE"));
router.post("/refund-requests/:requestId/reject", authorizePermission("platform.settings"), requireCsrfToken, decideRefundRequestController("REJECT"));
router.get("/orders", authorizePermission("platform.settings"), listAdminOrdersController);
router.get("/orders/:orderId", authorizePermission("platform.settings"), getAdminOrderController);
router.post("/orders/:orderId/cancel", authorizePermission("platform.settings"), requireCsrfToken, cancelAdminOrderController);
router.post("/orders/:orderId/refund", authorizePermission("platform.settings"), requireCsrfToken, issueAdminOrderRefundController);
router.post("/payments/:orderId/cash-return", authorizePermission("platform.settings"), requireCsrfToken, confirmAdminCashReturnController);
router.get("/cash-returns", authorizePermission("platform.reporting"), listAdminRiderCashReturnsController);
router.get("/cash-returns/:returnId", authorizePermission("platform.reporting"), getAdminRiderCashReturnController);
router.post("/cash-returns/:returnId/confirm", authorizePermission("platform.settings"), requireCsrfToken, confirmAdminRiderCashReturnController);
router.post("/cash-returns/:returnId/reject", authorizePermission("platform.settings"), requireCsrfToken, rejectAdminRiderCashReturnController);
router.get("/restaurant-payouts", authorizePermission("platform.reporting"), getAdminRestaurantPayouts);
router.post("/restaurant-payouts/:payoutId/approve", authorizePermission("platform.settings"), requireCsrfToken, approveAdminRestaurantPayout);
router.post("/restaurant-payouts/:payoutId/reject", authorizePermission("platform.settings"), requireCsrfToken, rejectAdminRestaurantPayout);
router.get("/payouts", authorizePermission("platform.reporting"), listAllAdminPayoutsController);
router.post("/payouts/:recipientType/:payoutId/status", authorizePermission("platform.settings"), requireCsrfToken, updateAdminPayoutStatusController);
router.get("/restaurants", authorizePermission("restaurants.manage"), listRestaurants);
router.get("/restaurants/:restaurantId", authorizePermission("restaurants.manage"), getRestaurantDetails);
router.patch("/restaurants/:restaurantId/location", authorizePermission("restaurants.manage"), requireCsrfToken, updateRestaurantLocation);
router.patch("/restaurants/:restaurantId/catalog-preview", authorizePermission("restaurants.manage"), requireCsrfToken, updateCatalogPreviewVisibility);
router.get("/restaurants/:restaurantId/management", authorizePermission("restaurants.manage"), getAdminManagedRestaurantDashboard);
router.patch("/restaurants/:restaurantId/management/profile", authorizePermission("restaurants.manage"), requireCsrfToken, updateAdminManagedRestaurantProfile);
router.get("/restaurants/:restaurantId/management/menu", authorizePermission("restaurants.manage"), getAdminRestaurantMenu);
router.post("/restaurants/:restaurantId/management/menu/categories", authorizePermission("restaurants.manage"), requireCsrfToken, createAdminRestaurantMenuCategoryController);
router.post("/restaurants/:restaurantId/management/menu/items", authorizePermission("restaurants.manage"), requireCsrfToken, createAdminRestaurantMenuItemController);
router.patch("/restaurants/:restaurantId/management/menu/items/:menuItemId", authorizePermission("restaurants.manage"), requireCsrfToken, updateAdminRestaurantMenuItemController);
router.get("/restaurants/:restaurantId/management/customizations", authorizePermission("restaurants.manage"), getAdminManagedCustomizationGroupsController);
router.post("/restaurants/:restaurantId/management/customizations", authorizePermission("restaurants.manage"), requireCsrfToken, createAdminManagedCustomizationGroupController);
router.patch("/restaurants/:restaurantId/management/customizations/:groupId", authorizePermission("restaurants.manage"), requireCsrfToken, updateAdminManagedCustomizationGroupController);
router.get("/customizations", authorizePermission("restaurants.manage"), listAdminCustomizationsController);
router.patch("/customizations/:groupId/status", authorizePermission("restaurants.manage"), requireCsrfToken, patchAdminCustomizationGroupStatusController);
router.patch("/customizations/:groupId/options/:optionId/status", authorizePermission("restaurants.manage"), requireCsrfToken, patchAdminCustomizationOptionStatusController);
router.get("/restaurants/:restaurantId/management/orders", authorizePermission("restaurants.manage"), getAdminRestaurantOrders);
router.get("/restaurants/:restaurantId/management/sales", authorizePermission("restaurants.manage"), getAdminRestaurantSalesSummary);
router.patch("/restaurants/:restaurantId/management/orders/:orderId/status", authorizePermission("restaurants.manage"), requireCsrfToken, updateAdminRestaurantOrderStatus);
router.post("/restaurants/:restaurantId/approve", authorizePermission("restaurants.approve"), requireCsrfToken, approveRestaurant);
router.post("/restaurants/:restaurantId/reject", authorizePermission("restaurants.approve"), requireCsrfToken, rejectRestaurant);
router.post("/restaurants/:restaurantId/suspend", authorizePermission("accounts.suspend"), requireCsrfToken, suspendRestaurant);
router.post("/restaurants/:restaurantId/reactivate", authorizePermission("accounts.suspend"), requireCsrfToken, reactivateRestaurant);
router.get("/restaurants/:restaurantId/documents/:documentId", authorizePermission("restaurants.manage"), getRestaurantAdminDocument);
router.get("/riders/availability", authorizePermission("riders.manage"), listRiders);
router.get("/riders", authorizePermission("riders.manage"), listRiders);
router.get("/riders/:riderId", authorizePermission("riders.manage"), riderDetails);
router.get("/riders/:riderId/history", authorizePermission("riders.manage"), riderHistory);
router.get("/riders/:riderId/documents/:documentId", authorizePermission("riders.manage"), getRiderDocument);
router.get("/deliveries", authorizePermission("riders.manage"), listDeliveries);
router.get("/live-map", authorizeRoles("SUPER_ADMIN"), getAdminLiveMapController);
router.get("/location-monitoring", authorizeRoles("SUPER_ADMIN"), getAdminLocationMonitoringController);
router.get("/location-eligibility-check", authorizeRoles("SUPER_ADMIN"), getAdminLocationEligibilityCheckController);
router.post("/deliveries/:deliveryId/initiate", authorizePermission("riders.manage"), requireCsrfToken, initiateDeliveryAssignment);
router.post("/riders/:riderId/approve", authorizePermission("riders.approve"), requireCsrfToken, approveRider);
router.post("/riders/:riderId/reject", authorizePermission("riders.approve"), requireCsrfToken, rejectRider);
router.post("/riders/:riderId/suspend", authorizePermission("accounts.suspend"), requireCsrfToken, suspendRider);
router.post("/riders/:riderId/reactivate", authorizePermission("accounts.suspend"), requireCsrfToken, reactivateRider);
router.get("/platform-config", authorizePermission("platform.settings"), getPublicPlatformConfig);
router.patch("/platform-config", authorizePermission("platform.settings"), requireCsrfToken, patchAdminPlatformConfig);
router.get("/loyalty/overview", authorizePermission("platform.reporting"), getAdminLoyaltyOverview);
router.get("/coupons", authorizePermission("platform.settings"), getAdminCoupons);
router.get("/offers/performance", authorizePermission("platform.reporting"), getAdminOfferPerformance);
router.post("/coupons", authorizePermission("platform.settings"), requireCsrfToken, postAdminCoupon);
router.patch("/coupons/:couponId", authorizePermission("platform.settings"), requireCsrfToken, patchAdminCoupon);
router.patch("/coupons/:couponId/review", authorizePermission("platform.settings"), requireCsrfToken, patchAdminProductDealReview);
router.delete("/coupons/:couponId", authorizePermission("platform.settings"), requireCsrfToken, deleteAdminCouponController);
router.get("/deals", authorizePermission("platform.settings"), getAdminDeals);
router.patch("/deals/:dealId", authorizePermission("platform.settings"), requireCsrfToken, patchAdminDeal);
router.get("/reviews", authorizePermission("support.manage"), getAdminReviews);
router.patch("/reviews/:reviewId/status", authorizePermission("support.manage"), requireCsrfToken, patchAdminReviewStatus);
router.get("/support/tickets", authorizePermission("support.manage"), getAdminSupportTickets);
router.post("/support/tickets/:ticketId/reply", authorizePermission("support.manage"), requireCsrfToken, postAdminSupportReply);
router.get("/exports/orders.csv", authorizePermission("platform.reporting"), downloadAdminExportCsv("orders"));
router.get("/exports/payments.csv", authorizePermission("platform.reporting"), downloadAdminExportCsv("payments"));
router.get("/exports/commissions.csv", authorizePermission("platform.reporting"), downloadAdminExportCsv("commissions"));
router.get("/users", authorizeRoles("SUPER_ADMIN"), getAdminUsersList);
router.post("/users", authorizeRoles("SUPER_ADMIN"), requireCsrfToken, postAdminUserCreate);
router.patch("/users/:userId", authorizeRoles("SUPER_ADMIN"), requireCsrfToken, patchAdminUserUpdate);
router.get("/infrastructure", authorizeRoles("SUPER_ADMIN"), getAdminInfrastructure);
router.patch("/infrastructure", authorizeRoles("SUPER_ADMIN"), requireCsrfToken, patchAdminInfrastructure);
router.get("/audit-logs", authorizePermission("audit.view"), getAdminAuditAndSecurity);
router.use("/community", authorizeRoles("SUPER_ADMIN"), communityAdminRoutes);

export default router;
