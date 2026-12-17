import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { User } from "../models/User";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { CustomerCart } from "../models/CustomerCart";
import { CustomerAddress } from "../models/CustomerAddress";
import { SiteSettings } from "../models/SiteSettings";
import { updatePlatformConfig, getPlatformConfig } from "../services/siteSettingsService";
import {
  calculateAutomaticOfferForCart,
  calculateCouponDiscountCents,
  createAdminCoupon,
  createOwnedProductDeal,
  listAdminCoupons,
  listPublicProductDeals,
  releaseCouponUsageReservation,
  reserveCouponUsage,
  releaseCouponUsageForOrder,
  reviewAdminProductDeal,
  toggleAdminCoupon,
  updateAdminCoupon,
  getOfferPerformanceReport,
  validateCouponForOrder
} from "../services/couponService";
import { createOwnedCustomerOrder } from "../services/customerOrderCreationService";
import { searchPublicMenuItems } from "../services/restaurantMenuService";
import {
  createCustomerReview,
  getCustomerOrderReview,
  getPublicRestaurantReviews,
  listOwnedRestaurantReviews,
  replyToRestaurantReview,
  updateAdminReviewStatus
} from "../services/reviewService";
import { addOwnedStaff, listOwnedStaff, removeOwnedStaff, updateOwnedStaff } from "../services/restaurantStaffService";
import {
  createOwnedDeal,
  listActivePublicDeals,
  trackDealEngagement,
  updateAdminDeal
} from "../services/promotionalDealService";
import {
  addUserSupportMessage,
  createSupportTicket,
  escalateSupportTicket,
  generateGroundedAiReply,
  listAdminSupportTickets,
  replyAdminSupportTicket
} from "../services/supportService";
import { setGeminiClientOverride } from "../services/geminiAiService";
import { exportCommissionsCsv, exportOrdersCsv, exportPaymentsCsv } from "../services/adminExportService";
import { createAdminUser, listAdminUsers, updateAdminUser } from "../services/adminUserService";
import { hasPermission } from "../utils/permissions";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectReject(operation: Promise<unknown>, message: string): Promise<void> {
  try {
    await operation;
    throw new Error(message);
  } catch (error) {
    if (error instanceof Error && error.message === message) throw error;
  }
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Marketplace extensions tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Marketplace extensions tests require local MongoDB.");
  }

  const dbName = `food_delivery_extensions_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  await mongoose.connect(uri, { dbName });
  const previousAiEnabled = process.env.AI_ENABLED;

  try {
    const suffix = randomBytes(5).toString("hex");
    const [superAdmin, customer, otherCustomer, owner] = await Promise.all([
      User.create({ name: "Ext Super Admin", email: `ext-admin-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Ext Customer", email: `ext-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Other Ext Customer", email: `ext-other-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Ext Owner", email: `ext-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true })
    ]);

    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: "BiteWay Test Bistro",
      address: "100 Marketplace Way",
      cuisineCategory: "Fusion",
      status: "APPROVED",
      isAvailable: true,
      commissionRate: 5
    });

    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: "Truffle Burger",
      description: "Juicy burger with truffle mayo",
      category: "Burgers",
      price: 1500, // $15.00
      approvalStatus: "APPROVED",
      priceStatus: "VERIFIED",
      priceApprovalStatus: "APPROVED",
      isAvailable: true,
      stockQuantity: 3,
      lowStockThreshold: 2
    });

    const address = await CustomerAddress.create({
      customerId: customer._id,
      label: "HOME",
      recipientName: "Ext Customer",
      phone: "+15551234567",
      country: "USA",
      city: "Austin",
      area: "Downtown",
      streetAddress: "100 Main St",
      isDefault: true
    });

    // 1. Public menu search
    const searchResult = await searchPublicMenuItems({ search: "Truffle", category: "Burgers", sort: "popular", page: 1, limit: 10 });
    assert(searchResult.items.some((entry) => entry.item.id === menuItem._id.toString()), "Public menu search should find Truffle Burger.");

    // 2. Dynamic delivery fee, legacy tax-rate migration, and maintenance mode
    await SiteSettings.create({
      key: "homepage",
      platformConfig: {
        deliveryFeeCents: 250,
        taxRatePercent: 10,
        orderingEnabled: true,
        maintenanceMessage: ""
      }
    });
    const legacyConfig = await getPlatformConfig();
    assert(legacyConfig.platformFeePercent === 10, "Legacy tax setting should migrate to the platform fee rate.");
    const updatedConfig = await updatePlatformConfig({
      deliveryFeeCents: 250,
      platformFeePercent: 10,
      orderingEnabled: true,
      maintenanceMessage: "Scheduled maintenance"
    });
    assert(updatedConfig.deliveryFeeCents === 250 && updatedConfig.platformFeePercent === 10, "Platform config should persist delivery fee and platform fee.");
    const fetchedConfig = await getPlatformConfig();
    assert(fetchedConfig.orderingEnabled === true, "Platform config should return orderingEnabled=true.");

    // 3. Coupons
    const coupon = await createAdminCoupon(superAdmin._id.toString(), {
      code: "BITE10",
      discountType: "PERCENT",
      discountValue: 10,
      minOrderAmountCents: 1000,
      maxDiscountCents: 500,
      usageLimit: 5,
      isActive: true
    });
    const couponValidation = await validateCouponForOrder("bite10", restaurant._id.toString(), 3000);
    assert(couponValidation.discountCents === 300, `Expected 300 cents discount, got ${couponValidation.discountCents}`);
    const coupons = await listAdminCoupons();
    assert(coupons.some((c) => c.code === "BITE10"), "Admin coupon list should include BITE10.");
    for (const percent of [10, 20, 30, 50]) {
      assert(
        calculateCouponDiscountCents({ discountType: "PERCENT", discountValue: percent }, 10_000) === percent * 100,
        `${percent}% discount should be calculated in cents.`
      );
    }
    assert(
      calculateCouponDiscountCents({ discountType: "FIXED_CENTS", discountValue: 2000, maxDiscountCents: 1000 }, 10_000) === 1000,
      "Fixed discounts should honor the maximum discount limit."
    );

    // Product deals stay hidden until Super Admin review and use the same cart discount engine.
    const productDeal = await createOwnedProductDeal(owner._id.toString(), {
      title: "Test Bistro Burger Deal",
      description: "Approved test product deal",
      discountType: "PERCENT",
      discountValue: 20,
      productIds: [menuItem._id.toString()],
      categories: [],
      usageLimit: 1,
      perCustomerUsageLimit: 1
    });
    assert(productDeal.reviewStatus === "PENDING" && productDeal.isActive === false, "Owner product deals should require approval.");
    assert(!(await listPublicProductDeals()).some((deal) => deal.offerId === productDeal.id), "Pending product deals must not be public.");
    const reviewedProductDeal = await reviewAdminProductDeal(superAdmin._id.toString(), productDeal.id, { reviewStatus: "APPROVED" });
    assert(reviewedProductDeal?.reviewStatus === "APPROVED" && reviewedProductDeal.isActive, "Super Admin approval should activate the deal.");
    const publicProductDeal = (await listPublicProductDeals()).find((deal) => deal.offerId === productDeal.id);
    assert(publicProductDeal?.finalPriceCents === 1200, "A 20% product deal should display the correct discounted product price.");
    const automaticProductOffer = await calculateAutomaticOfferForCart(customer._id.toString(), restaurant._id.toString(), [{
      menuItemId: menuItem._id.toString(),
      name: menuItem.name,
      category: menuItem.category ?? null,
      unitPrice: menuItem.price,
      quantity: 2
    }]);
    assert(automaticProductOffer?.offerId === productDeal.id && automaticProductOffer.discountCents === 600, "Automatic cart pricing should apply the best eligible product deal.");
    const productDealValidation = await validateCouponForOrder(
      productDeal.code,
      restaurant._id.toString(),
      3000,
      otherCustomer._id.toString(),
      [{ menuItemId: menuItem._id.toString(), category: "Burgers", unitPrice: 1500, quantity: 2 }]
    );
    assert(productDealValidation.discountCents === 600, "Manual deal validation should use only eligible cart items.");
    const bogoDeal = await createOwnedProductDeal(owner._id.toString(), {
      title: "Test Buy One Get One",
      discountType: "BUY_ONE_GET_ONE",
      productIds: [menuItem._id.toString()]
    });
    await reviewAdminProductDeal(superAdmin._id.toString(), bogoDeal.id, { reviewStatus: "APPROVED" });
    const bogoValidation = await validateCouponForOrder(
      bogoDeal.code,
      restaurant._id.toString(),
      3000,
      otherCustomer._id.toString(),
      [{ menuItemId: menuItem._id.toString(), category: "Burgers", unitPrice: 1500, quantity: 2 }]
    );
    assert(bogoValidation.discountCents === 1500, "Buy 1 Get 1 should discount one item per eligible pair.");
    const reservation = await reserveCouponUsage(productDeal.id, otherCustomer._id.toString(), productDeal.code);
    await expectReject(
      reserveCouponUsage(productDeal.id, customer._id.toString(), productDeal.code),
      "A product deal should not exceed its global usage limit."
    );
    await releaseCouponUsageReservation(reservation);
    const perCustomerDeal = await createOwnedProductDeal(owner._id.toString(), {
      title: "Test Per-Customer Deal",
      discountType: "FIXED_CENTS",
      discountValue: 100,
      productIds: [menuItem._id.toString()],
      perCustomerUsageLimit: 1,
      usageLimit: 5
    });
    await reviewAdminProductDeal(superAdmin._id.toString(), perCustomerDeal.id, { reviewStatus: "APPROVED" });
    const customerReservation = await reserveCouponUsage(perCustomerDeal.id, otherCustomer._id.toString(), perCustomerDeal.code);
    await expectReject(
      reserveCouponUsage(perCustomerDeal.id, otherCustomer._id.toString(), perCustomerDeal.code),
      "A customer should not exceed the per-customer deal usage limit."
    );
    await releaseCouponUsageReservation(customerReservation);

    // 4. Order creation with coupon, delivery fee, platform fee, and stock decrement
    await CustomerCart.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      items: [{ menuItemId: menuItem._id, name: menuItem.name, unitPrice: menuItem.price, quantity: 2, lineTotal: 3000 }]
    });

    // Ordering more than stock (stock=3) should fail
    await CustomerCart.updateOne({ customerId: customer._id }, { $set: { "items.0.quantity": 5, "items.0.lineTotal": 7500 } });
    await expectReject(
      createOwnedCustomerOrder(customer._id.toString(), { addressId: address._id.toString(), type: "DELIVERY", paymentMethod: "COD", idempotencyKey: "idem-overstock" }),
      "Should reject order exceeding stock quantity."
    );

    // Restore quantity to 2 and place order with BITE10
    await CustomerCart.updateOne({ customerId: customer._id }, { $set: { "items.0.quantity": 2, "items.0.lineTotal": 3000 } });
    const createdOrder = await createOwnedCustomerOrder(
      customer._id.toString(),
      { addressId: address._id.toString(), type: "DELIVERY", paymentMethod: "COD", couponCode: "BITE10", idempotencyKey: "idem-valid-1" }
    );
    // Subtotal = 3000, Delivery = 250, Platform fee = 10% of 3000 = 300, Discount = 300 -> Total = 3250
    assert(createdOrder.subtotal === 3000, "Order subtotal should be 3000.");
    assert(createdOrder.deliveryFee === 250, "Order deliveryFee should be 250.");
    assert(createdOrder.platformFeeCents === 300, "Order platformFeeCents should be 300.");
    assert(createdOrder.taxCents === 0, "New orders should not charge tax.");
    assert(createdOrder.discountCents === 300, "Order discountCents should be 300.");
    assert(
      createdOrder.offerSnapshots?.[0]?.items.reduce((sum: number, item: { discountCents: number }) => sum + item.discountCents, 0) === createdOrder.discountCents,
      "Order item discount snapshots should reconcile to the authoritative discount total."
    );
    const reportOtherItemId = new mongoose.Types.ObjectId();
    await Order.create({
      customerId: otherCustomer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "PLACED",
      items: [
        { menuItemId: menuItem._id, itemName: menuItem.name, unitPrice: 1500, quantity: 2, lineTotal: 3000 },
        { menuItemId: reportOtherItemId, itemName: "Report-only item", unitPrice: 2000, quantity: 1, lineTotal: 2000 }
      ],
      subtotal: 5000,
      discountCents: 500,
      couponCode: coupon.code,
      offerSnapshots: [{
        offerId: coupon.id,
        offerTitle: coupon.title,
        discountType: "PERCENT",
        discountValue: 10,
        restaurantId: restaurant._id,
        originalSubtotalCents: 5000,
        discountCents: 500,
        finalSubtotalCents: 4500,
        appliedAt: new Date(),
        items: [
          { menuItemId: menuItem._id, originalUnitPriceCents: 1500, originalLineTotalCents: 3000, discountCents: 300, finalLineTotalCents: 2700 },
          { menuItemId: reportOtherItemId, originalUnitPriceCents: 2000, originalLineTotalCents: 2000, discountCents: 200, finalLineTotalCents: 1800 }
        ]
      }],
      paymentMethod: "COD"
    });
    const productReport = await getOfferPerformanceReport({ offerId: coupon.id, productId: menuItem._id.toString() });
    const filteredOffer = productReport.offerPerformance.find((row) => row.offerId === coupon.id);
    assert(filteredOffer?.discountCents === 600, "Product-filtered offer reporting must exclude discounts assigned to other products.");
    assert(productReport.salesGeneratedCents === 5400, "Product-filtered sales must use only selected-product final line totals.");
    const updatedCoupon = await updateAdminCoupon(superAdmin._id.toString(), coupon.id, { title: "Updated Test Coupon", discountValue: 15 });
    assert(updatedCoupon?.title === "Updated Test Coupon" && updatedCoupon.discountValue === 15, "Admin coupon edits should persist.");
    await reserveCouponUsage(coupon.id, customer._id.toString(), coupon.code);
    const cancelledOfferOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "CANCELLED",
      items: [{ menuItemId: menuItem._id, itemName: menuItem.name, unitPrice: 1500, quantity: 1, lineTotal: 1500 }],
      subtotal: 1500,
      deliveryFee: 0,
      discountCents: 150,
      couponCode: coupon.code,
      offerSnapshots: [{
        offerId: coupon.id,
        offerTitle: coupon.title,
        discountType: "PERCENT",
        discountValue: 10,
        restaurantId: restaurant._id,
        originalSubtotalCents: 1500,
        discountCents: 150,
        finalSubtotalCents: 1350,
        appliedAt: new Date(),
        items: [{ menuItemId: menuItem._id, originalUnitPriceCents: 1500, originalLineTotalCents: 1500, discountCents: 150, finalLineTotalCents: 1350 }]
      }],
      paymentMethod: "COD"
    });
    await releaseCouponUsageForOrder(cancelledOfferOrder._id.toString());
    const couponAfterCancellation = await listAdminCoupons();
    assert(couponAfterCancellation.find((row) => row.id === coupon.id)?.usedCount === 1, "Cancelling an order should release its coupon usage reservation once.");
    assert(createdOrder.total === 3250, `Expected total 3250, got ${createdOrder.total}`);

    const refreshedItem = await MenuItem.findById(menuItem._id).lean();
    assert(refreshedItem?.stockQuantity === 1, `Expected stockQuantity 1 after ordering 2, got ${refreshedItem?.stockQuantity}`);

    // Toggle coupon off
    const toggledCoupon = await toggleAdminCoupon(superAdmin._id.toString(), coupon.id, false);
    assert(toggledCoupon.isActive === false, "Coupon should be deactivated.");

    // Maintenance mode blocks ordering
    await updatePlatformConfig({ deliveryFeeCents: 250, platformFeePercent: 10, orderingEnabled: false, maintenanceMessage: "Paused" });
    await CustomerCart.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      items: [{ menuItemId: menuItem._id, name: menuItem.name, unitPrice: menuItem.price, quantity: 1, lineTotal: 1500 }]
    });
    await expectReject(
      createOwnedCustomerOrder(customer._id.toString(), { addressId: address._id.toString(), type: "DELIVERY", paymentMethod: "COD", idempotencyKey: "idem-maint" }),
      "Should reject order when orderingEnabled is false."
    );
    await updatePlatformConfig({ deliveryFeeCents: 250, platformFeePercent: 10, orderingEnabled: true });

    // 5. Reviews & moderation
    await Order.updateOne({ _id: createdOrder.id }, { $set: { status: "DELIVERED" } });
    const review = await createCustomerReview(customer._id.toString(), createdOrder.id, { rating: 5, comment: "Delicious truffle burger!" });
    assert(review.rating === 5, "Review rating should be 5.");
    const orderReview = await getCustomerOrderReview(customer._id.toString(), createdOrder.id);
    assert(orderReview?.id === review.id, "Order review lookup should match.");
    const ownerReviews = await listOwnedRestaurantReviews(owner._id.toString());
    assert(ownerReviews.length === 1, "Owner should see 1 review.");
    const replied = await replyToRestaurantReview(owner._id.toString(), review.id, "Thank you!");
    assert(replied.restaurantReply === "Thank you!", "Owner reply should be saved.");
    const publicReviewsBeforeHide = await getPublicRestaurantReviews(restaurant._id.toString());
    assert(publicReviewsBeforeHide.reviewCount === 1 && publicReviewsBeforeHide.averageRating === 5, "Public rating should be 5.");
    await updateAdminReviewStatus(superAdmin._id.toString(), review.id, "HIDDEN");
    const publicReviewsAfterHide = await getPublicRestaurantReviews(restaurant._id.toString());
    assert(publicReviewsAfterHide.reviewCount === 0, "Hidden review should not appear publicly.");

    // 6. Restaurant Staff CRUD
    const staff = await addOwnedStaff(owner._id.toString(), { name: "Chef Ali", email: `chef-${suffix}@example.test`, staffRole: "KITCHEN" });
    assert(staff.staffRole === "KITCHEN", "Staff role should be KITCHEN.");
    const staffList = await listOwnedStaff(owner._id.toString());
    assert(staffList.length === 1, "Staff list should have 1 member.");
    const updatedStaff = await updateOwnedStaff(owner._id.toString(), staff.id, { staffRole: "MANAGER", isActive: false });
    assert(updatedStaff.staffRole === "MANAGER" && updatedStaff.isActive === false, "Staff update should persist.");
    await removeOwnedStaff(owner._id.toString(), staff.id);
    assert((await listOwnedStaff(owner._id.toString())).length === 0, "Staff should be removed.");

    // 7. Promotional Deals & engagement tracking
    const deal = await createOwnedDeal(owner._id.toString(), {
      title: "Weekend Feast",
      description: "20% off burgers",
      badgeText: "HOT DEAL",
      placement: "HOME_FEATURED",
      budgetCents: 2000
    });
    const activeDeal = await updateAdminDeal(superAdmin._id.toString(), deal.id, { status: "ACTIVE", paymentStatus: "PAID" });
    assert(activeDeal.status === "ACTIVE", "Deal should be ACTIVE.");
    const publicDeals = await listActivePublicDeals();
    assert(publicDeals.some((d) => d.id === deal.id), "Active paid deal should appear in public deals.");
    await trackDealEngagement(deal.id, "impression");
    await trackDealEngagement(deal.id, "click");
    const publicDealsAfterTrack = await listActivePublicDeals();
    const tracked = publicDealsAfterTrack.find((d) => d.id === deal.id);
    assert(tracked && tracked.impressions === 1 && tracked.clicks === 1, "Deal impressions and clicks should increment.");

    // 8. AI Support & Ticket Escalation
    process.env.AI_ENABLED = "true";
    const supportPrompts: string[] = [];
    setGeminiClientOverride({
      async generateContent(params) {
        const prompt = params.parts.map((part) => "text" in part ? part.text : "").join("\n");
        supportPrompts.push(prompt);
        const hasOrderFacts = prompt.includes(`Order #${createdOrder.orderReference}: status`);
        return {
          text: JSON.stringify({
            reply: hasOrderFacts
              ? `Database records show order #${createdOrder.orderReference} is currently PLACED.`
              : "Could you share your order ID and briefly explain what went wrong?",
            decision: hasOrderFacts ? "ANSWER" : "ASK_FOLLOW_UP"
          })
        };
      }
    });
    const ticket = await createSupportTicket(customer._id.toString(), "CUSTOMER", {
      subject: "Where is my order?",
      category: "ORDER",
      message: "My order is late, please help.",
      orderId: createdOrder.id
    });
    assert(ticket.status === "OPEN" && ticket.messages.length === 2, "Grounded support ticket should contain the user message and AI response.");
    assert(ticket.messages[1].content.includes(createdOrder.orderReference), "Support AI did not answer from the matching order record.");
    const shortReferenceReply = await generateGroundedAiReply({
      userId: customer._id.toString(),
      userRole: "CUSTOMER",
      category: "ORDER",
      userMessage: `Order #${createdOrder.orderReference} is late.`,
      previousMessages: []
    });
    assert(
      !shortReferenceReply.escalate && shortReferenceReply.reply.includes(createdOrder.orderReference),
      "Support AI did not look up an order using its displayed short reference."
    );
    const bareReferenceReply = await generateGroundedAiReply({
      userId: customer._id.toString(),
      userRole: "CUSTOMER",
      category: "ORDER",
      userMessage: createdOrder.orderReference,
      previousMessages: [{ senderRole: "AI_ASSISTANT", content: "Please share your order ID." }]
    });
    assert(
      !bareReferenceReply.escalate && bareReferenceReply.reply.includes(createdOrder.orderReference),
      "Support AI did not look up an order when the customer replied with only its reference."
    );
    const unauthorizedReferenceReply = await generateGroundedAiReply({
      userId: otherCustomer._id.toString(),
      userRole: "CUSTOMER",
      category: "ORDER",
      userMessage: `Order #${createdOrder.orderReference} is late.`,
      previousMessages: []
    });
    assert(
      unauthorizedReferenceReply.reply.includes("order ID") &&
        !unauthorizedReferenceReply.reply.includes("PLACED"),
      "Support AI exposed order facts to a customer who does not own the order."
    );
    const withFollowUp = await addUserSupportMessage(customer._id.toString(), ticket.id, "Still waiting for update.");
    assert(withFollowUp.messages.length === 4 && withFollowUp.status === "OPEN", "Follow-up should append a grounded AI reply.");
    assert(supportPrompts.some((prompt) => prompt.includes(`Order #${createdOrder.orderReference}: status`)), "Support AI prompt did not contain the database order facts.");
    const escalated = await escalateSupportTicket(customer._id.toString(), ticket.id);
    assert(escalated.status === "ESCALATED", "Ticket should be ESCALATED.");
    const unknownIssue = await createSupportTicket(customer._id.toString(), "CUSTOMER", {
      subject: "Need help with an issue",
      category: "GENERAL",
      message: "Something went wrong with my account."
    });
    assert(unknownIssue.status === "OPEN" && unknownIssue.messages[1].content.includes("order ID"), "AI did not ask a clarifying question when no database facts were available.");
    const autoEscalated = await addUserSupportMessage(customer._id.toString(), unknownIssue.id, "I do not have an order ID, please help.");
    assert(autoEscalated.status === "ESCALATED", "Unresolved support issue was not automatically sent to Admin.");
    const adminTickets = await listAdminSupportTickets();
    assert(adminTickets.some((t) => t.id === ticket.id) && adminTickets.some((t) => t.id === unknownIssue.id && t.status === "ESCALATED"), "Admin issue queue did not include escalated support tickets.");
    const resolved = await replyAdminSupportTicket(superAdmin._id.toString(), unknownIssue.id, { content: "Please contact support with your account details.", resolve: true });
    assert(resolved.status === "RESOLVED", "Admin reply should resolve ticket.");

    // 9. CSV Exports
    const [ordersCsv, paymentsCsv, commissionsCsv] = await Promise.all([
      exportOrdersCsv(),
      exportPaymentsCsv(),
      exportCommissionsCsv()
    ]);
    assert(ordersCsv.includes("OrderRef") && ordersCsv.includes(createdOrder.orderReference), "Orders CSV should include created order.");
    assert(paymentsCsv.includes("PaymentMethod"), "Payments CSV should include header.");
    assert(commissionsCsv.includes("CommissionRatePercent"), "Commissions CSV should include header.");

    // 10. Multi-Admin RBAC
    const adminUser = await createAdminUser(superAdmin._id.toString(), {
      name: "Ops Admin",
      email: `ops-admin-${suffix}@example.test`,
      password: "StrongPassword123!",
      customPermissions: ["support.manage", "platform.reporting"]
    });
    assert(adminUser.role === "ADMIN", "Created user should have ADMIN role.");
    assert(hasPermission("ADMIN", "support.manage", adminUser.permissions), "ADMIN should have granted custom permission.");
    assert(!hasPermission("ADMIN", "platform.settings", adminUser.permissions), "ADMIN should not have ungranted permission.");
    const admins = await listAdminUsers();
    assert(admins.some((a) => a.id === adminUser.id), "Admin users list should include Ops Admin.");
    const updatedAdmin = await updateAdminUser(superAdmin._id.toString(), adminUser.id, { status: "SUSPENDED" });
    assert(updatedAdmin.status === "SUSPENDED", "Admin user update should suspend account.");

    console.log("PASS: Marketplace extensions integration tests succeeded.");
  } finally {
    setGeminiClientOverride(null);
    if (previousAiEnabled === undefined) delete process.env.AI_ENABLED;
    else process.env.AI_ENABLED = previousAiEnabled;
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}

run().catch((error) => {
  console.error("FAIL:", error);
  process.exit(1);
});
