import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { parseOptionalQueryCoordinates } from "../utils/geospatial";
import { searchPublicMenuItems } from "../services/restaurantMenuService";
import { getPlatformConfig, updatePlatformConfig } from "../services/siteSettingsService";
import {
  createAdminCoupon,
  createOwnedProductDeal,
  createOwnedRestaurantCoupon,
  deleteAdminCoupon,
  getOfferPerformanceReport,
  listAdminCoupons,
  listPublicProductDeals,
  listOwnedRestaurantCoupons,
  toggleAdminCoupon,
  toggleOwnedRestaurantCoupon,
  updateAdminCoupon,
  reviewAdminProductDeal,
  validateCouponForOrder
} from "../services/couponService";
import {
  createCustomerReview,
  createDirectRestaurantReview,
  getCustomerOrderReview,
  getPublicRestaurantReviews,
  listAdminReviews,
  listOwnedRestaurantReviews,
  replyToRestaurantReview,
  updateAdminReviewStatus
} from "../services/reviewService";
import { addOwnedStaff, listOwnedStaff, removeOwnedStaff, updateOwnedStaff } from "../services/restaurantStaffService";
import {
  createDealStripeCheckout,
  createOwnedDeal,
  getOwnedDealById,
  listActivePublicDeals,
  payAndActivateOwnedDeal,
  listAdminDeals,
  listOwnedDeals,
  toggleOwnedDealVisibility,
  trackDealEngagement,
  updateAdminDeal
} from "../services/promotionalDealService";
import {
  addUserSupportMessage,
  createSupportTicket,
  escalateSupportTicket,
  getUserSupportTicketById,
  listAdminSupportTickets,
  listUserSupportTickets,
  replyAdminSupportTicket
} from "../services/supportService";
import { exportCommissionsCsv, exportOrdersCsv, exportPaymentsCsv } from "../services/adminExportService";
import { createAdminUser, listAdminUsers, updateAdminUser } from "../services/adminUserService";
import { CustomerCart } from "../models/CustomerCart";
import { MenuItem } from "../models/MenuItem";
import { RiderError } from "../utils/riderErrors";
import { calculateDiscountedUnitPriceCents } from "../utils/money";
import {
  getAdminInfrastructureOverview,
  getPublicPlatformFeatures,
  updateAdminInfrastructureConfig
} from "../services/platformFeatureService";

function requireUser(req: Request): { userId: string; role: string } {
  const auth = req as AuthenticatedRequest;
  if (!auth.authenticatedUserId || !auth.authenticatedUserRole) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  return { userId: auth.authenticatedUserId.toString(), role: auth.authenticatedUserRole };
}

export async function getPublicProductDeals(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const coords = parseOptionalQueryCoordinates({
      latitude: req.query.latitude,
      longitude: req.query.longitude
    });
    res.json({ success: true, message: "Product deals retrieved.", data: await listPublicProductDeals(coords) });
  } catch (error) { next(error); }
}

export async function getPublicMenuCatalog(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await searchPublicMenuItems(req.query as Record<string, unknown>);
    res.json({ success: true, message: "Menu catalog retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function postOwnedProductDeal(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await createOwnedProductDeal(userId, req.body);
    res.status(201).json({ success: true, message: "Product deal submitted for approval.", data });
  } catch (error) { next(error); }
}

export async function patchAdminProductDealReview(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await reviewAdminProductDeal(userId, req.params.couponId, req.body);
    res.json({ success: true, message: "Product deal review saved.", data });
  } catch (error) { next(error); }
}

export async function getPublicPlatformConfig(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getPlatformConfig();
    res.json({ success: true, message: "Platform configuration retrieved.", data });
  } catch (error) { next(error); }
}

export async function patchAdminPlatformConfig(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await updatePlatformConfig(req.body);
    const { AdminAuditLog } = await import("../models/AdminAuditLog");
    await AdminAuditLog.create({
      administratorId: userId,
      action: "PLATFORM_SETTINGS_UPDATE",
      entityType: "SITE_SETTINGS",
      entityId: "homepage",
      at: new Date(),
      reason: "Updated delivery fee, platform fee, and ordering availability",
      metadata: data
    });
    res.json({ success: true, message: "Platform settings updated.", data });
  } catch (error) { next(error); }
}

export async function getPublicFeatureFlags(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getPublicPlatformFeatures();
    res.json({ success: true, message: "Platform features retrieved.", data });
  } catch (error) { next(error); }
}

export async function getAdminInfrastructure(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getAdminInfrastructureOverview();
    res.json({ success: true, message: "Infrastructure overview retrieved.", data });
  } catch (error) { next(error); }
}

export async function patchAdminInfrastructure(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await updateAdminInfrastructureConfig(userId, req.body);
    res.json({ success: true, message: "Infrastructure settings updated.", data });
  } catch (error) { next(error); }
}

export async function validateCustomerCoupon(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const body = req.body as Record<string, unknown>;
    const code = typeof body?.code === "string" ? body.code : "";
    const cart = await CustomerCart.findOne({ customerId: userId }).lean();
    if (!cart || !cart.restaurantId || cart.items.length === 0) {
      throw new RiderError(400, "VALIDATION_ERROR", "Add items to your cart before applying a coupon.", ["cart"]);
    }
    const menuItems = await MenuItem.find({
      _id: { $in: cart.items.map((i) => i.menuItemId) },
      restaurantId: cart.restaurantId,
      isAvailable: true
    }).lean();
    const map = new Map(menuItems.map((m) => [m._id.toString(), m]));
    let subtotal = 0;
    const eligibleItems = [];
    for (const item of cart.items) {
      const m = map.get(item.menuItemId.toString());
      if (m) {
        const { discountedUnitPriceCents } = calculateDiscountedUnitPriceCents(m.price, m.discountPercent ?? 0);
        subtotal += discountedUnitPriceCents * item.quantity;
        eligibleItems.push({
          menuItemId: m._id.toString(),
          category: m.category ?? null,
          unitPrice: discountedUnitPriceCents,
          quantity: item.quantity
        });
      }
    }
    const data = await validateCouponForOrder(code, cart.restaurantId.toString(), subtotal, userId, eligibleItems);
    res.json({ success: true, message: "Coupon applied.", data });
  } catch (error) { next(error); }
}

export async function getAdminCoupons(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Coupons retrieved.", data: await listAdminCoupons() });
  } catch (error) { next(error); }
}

export async function getAdminOfferPerformance(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getOfferPerformanceReport({
      from: typeof req.query.from === "string" ? req.query.from : undefined,
      to: typeof req.query.to === "string" ? req.query.to : undefined,
      restaurantId: typeof req.query.restaurantId === "string" ? req.query.restaurantId : undefined,
      offerId: typeof req.query.offerId === "string" ? req.query.offerId : undefined,
      productId: typeof req.query.productId === "string" ? req.query.productId : undefined
    });
    res.json({ success: true, message: "Offer performance retrieved.", data });
  } catch (error) { next(error); }
}

export async function postAdminCoupon(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await createAdminCoupon(userId, req.body);
    res.status(201).json({ success: true, message: "Coupon created.", data });
  } catch (error) { next(error); }
}

export async function patchAdminCoupon(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const body = req.body as Record<string, unknown>;
    const data = "isActive" in body && Object.keys(body).length === 1
      ? await toggleAdminCoupon(userId, req.params.couponId, body.isActive === true)
      : await updateAdminCoupon(userId, req.params.couponId, body);
    res.json({ success: true, message: "Coupon updated.", data });
  } catch (error) { next(error); }
}

export async function deleteAdminCouponController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await deleteAdminCoupon(userId, req.params.couponId);
    res.json({ success: true, message: "Offer deleted.", data });
  } catch (error) { next(error); }
}

export async function getOwnedCoupons(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    res.json({ success: true, message: "Restaurant coupons retrieved.", data: await listOwnedRestaurantCoupons(userId) });
  } catch (error) { next(error); }
}

export async function postOwnedCoupon(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await createOwnedRestaurantCoupon(userId, req.body);
    res.status(201).json({ success: true, message: "Restaurant coupon created.", data });
  } catch (error) { next(error); }
}

export async function patchOwnedCoupon(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const isActive = (req.body as Record<string, unknown>)?.isActive === true;
    const data = await toggleOwnedRestaurantCoupon(userId, req.params.couponId, isActive);
    res.json({ success: true, message: "Restaurant coupon updated.", data });
  } catch (error) { next(error); }
}

export async function postCustomerReview(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await createCustomerReview(userId, req.params.orderId, req.body);
    res.status(201).json({ success: true, message: "Review submitted.", data });
  } catch (error) { next(error); }
}

export async function getCustomerReview(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await getCustomerOrderReview(userId, req.params.orderId);
    res.json({ success: true, message: "Review retrieved.", data });
  } catch (error) { next(error); }
}

export async function getRestaurantReviewsPublic(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getPublicRestaurantReviews(req.params.restaurantId);
    res.json({ success: true, message: "Restaurant reviews retrieved.", data });
  } catch (error) { next(error); }
}

export async function postRestaurantReviewPublic(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await createDirectRestaurantReview(userId, req.params.restaurantId, req.body);
    res.status(201).json({ success: true, message: "Review submitted.", data });
  } catch (error) { next(error); }
}


export async function getOwnedReviews(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    res.json({ success: true, message: "Reviews retrieved.", data: await listOwnedRestaurantReviews(userId) });
  } catch (error) { next(error); }
}

export async function postOwnedReviewReply(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await replyToRestaurantReview(userId, req.params.reviewId, (req.body as Record<string, unknown>)?.reply);
    res.json({ success: true, message: "Reply posted.", data });
  } catch (error) { next(error); }
}

export async function getAdminReviews(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Reviews retrieved.", data: await listAdminReviews() });
  } catch (error) { next(error); }
}

export async function patchAdminReviewStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await updateAdminReviewStatus(userId, req.params.reviewId, (req.body as Record<string, unknown>)?.status);
    res.json({ success: true, message: "Review moderation updated.", data });
  } catch (error) { next(error); }
}

export async function getOwnedStaffList(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    res.json({ success: true, message: "Staff retrieved.", data: await listOwnedStaff(userId) });
  } catch (error) { next(error); }
}

export async function postOwnedStaffMember(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await addOwnedStaff(userId, req.body);
    res.status(201).json({ success: true, message: "Staff member added.", data });
  } catch (error) { next(error); }
}

export async function patchOwnedStaffMember(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await updateOwnedStaff(userId, req.params.staffId, req.body);
    res.json({ success: true, message: "Staff member updated.", data });
  } catch (error) { next(error); }
}

export async function deleteOwnedStaffMember(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    await removeOwnedStaff(userId, req.params.staffId);
    res.json({ success: true, message: "Staff member removed.", data: null });
  } catch (error) { next(error); }
}

export async function getPublicDeals(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const coords = parseOptionalQueryCoordinates({
      latitude: req.query.latitude,
      longitude: req.query.longitude
    });
    res.json({ success: true, message: "Deals retrieved.", data: await listActivePublicDeals(coords) });
  } catch (error) { next(error); }
}

export async function postTrackDeal(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await trackDealEngagement(req.params.dealId, (req.body as Record<string, unknown>)?.type);
    res.json({ success: true, message: "Tracked.", data: null });
  } catch (error) { next(error); }
}

export async function getOwnedDeals(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    res.json({ success: true, message: "Deals retrieved.", data: await listOwnedDeals(userId) });
  } catch (error) { next(error); }
}

export async function postOwnedDeal(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await createOwnedDeal(userId, req.body);
    res.status(201).json({ success: true, message: "Promotional deal created.", data });
  } catch (error) { next(error); }
}

export async function getOwnedDeal(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await getOwnedDealById(userId, req.params.dealId);
    res.json({ success: true, message: "Deal retrieved.", data });
  } catch (error) { next(error); }
}

export async function postOwnedDealPay(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await payAndActivateOwnedDeal(userId, req.params.dealId, req.body);
    res.json({ success: true, message: "Deal paid and activated.", data });
  } catch (error) { next(error); }
}

export async function postOwnedDealCheckout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await createDealStripeCheckout(userId, req.params.dealId);
    res.json({ success: true, message: "Deal payment session ready.", data });
  } catch (error) { next(error); }
}

export async function patchOwnedDeal(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const active = (req.body as Record<string, unknown>)?.active === true;
    const data = await toggleOwnedDealVisibility(userId, req.params.dealId, active);
    res.json({ success: true, message: "Deal visibility updated.", data });
  } catch (error) { next(error); }
}

export async function getAdminDeals(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Deals retrieved.", data: await listAdminDeals() });
  } catch (error) { next(error); }
}

export async function patchAdminDeal(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await updateAdminDeal(userId, req.params.dealId, req.body);
    res.json({ success: true, message: "Deal updated.", data });
  } catch (error) { next(error); }
}

export async function getUserSupportTickets(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const status = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : undefined;
    res.json({ success: true, message: "Support tickets retrieved.", data: await listUserSupportTickets(userId, status) });
  } catch (error) { next(error); }
}

export async function getUserSupportTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    res.json({ success: true, message: "Support ticket retrieved.", data: await getUserSupportTicketById(userId, req.params.ticketId) });
  } catch (error) { next(error); }
}

export async function postUserSupportTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId, role } = requireUser(req);
    const data = await createSupportTicket(userId, role as any, req.body);
    res.status(201).json({ success: true, message: "Support ticket created.", data });
  } catch (error) { next(error); }
}

export async function postUserSupportMessage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await addUserSupportMessage(userId, req.params.ticketId, (req.body as Record<string, unknown>)?.content);
    res.json({ success: true, message: "Message sent.", data });
  } catch (error) { next(error); }
}

export async function postEscalateSupportTicket(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await escalateSupportTicket(userId, req.params.ticketId);
    res.json({ success: true, message: "Ticket escalated to Super Admin.", data });
  } catch (error) { next(error); }
}

export async function getAdminSupportTickets(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const status = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : undefined;
    res.json({ success: true, message: "Support tickets retrieved.", data: await listAdminSupportTickets(status) });
  } catch (error) { next(error); }
}

export async function postAdminSupportReply(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await replyAdminSupportTicket(userId, req.params.ticketId, req.body);
    res.json({ success: true, message: "Support reply recorded.", data });
  } catch (error) { next(error); }
}

export function downloadAdminExportCsv(kind: "orders" | "payments" | "commissions") {
  return async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const csv = kind === "orders"
        ? await exportOrdersCsv()
        : kind === "payments"
          ? await exportPaymentsCsv()
          : await exportCommissionsCsv();
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="biteway-${kind}.csv"`);
      res.setHeader("Cache-Control", "no-store");
      res.send(csv);
    } catch (error) { next(error); }
  };
}

export async function getAdminUsersList(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Admin users retrieved.", data: await listAdminUsers() });
  } catch (error) { next(error); }
}

export async function postAdminUserCreate(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await createAdminUser(userId, req.body);
    res.status(201).json({ success: true, message: "Admin user created.", data });
  } catch (error) { next(error); }
}

export async function patchAdminUserUpdate(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await updateAdminUser(userId, req.params.userId, req.body);
    res.json({ success: true, message: "Admin user updated.", data });
  } catch (error) { next(error); }
}
