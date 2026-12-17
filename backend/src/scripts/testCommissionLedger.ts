import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { CommissionLedger } from "../models/CommissionLedger";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import {
  accrueCommissionForOrder,
  getCommissionSummary,
  getPlatformCommissionSummary,
  reverseCommissionForRefund
} from "../services/commissionLedgerService";
import { getOwnedRestaurantSales, getAdminRestaurantSales } from "../services/restaurantOrderService";
import { listAdminPayments } from "../services/adminPaymentService";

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
  if (process.env.NODE_ENV === "production") throw new Error("Commission ledger tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Commission ledger tests require local MongoDB.");

  const dbName = `food_delivery_commission_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  await mongoose.connect(uri, { dbName });
  try {
    await Promise.resolve(CommissionLedger.init());

    const suffix = randomBytes(5).toString("hex");
    const [customer, otherCustomer, owner, otherOwner, admin, riderUser] = await Promise.all([
      User.create({ name: "Commission Customer", email: `commission-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Other Commission Customer", email: `commission-other-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Commission Owner", email: `commission-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Other Commission Owner", email: `commission-other-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Commission Admin", email: `commission-admin-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Commission Rider", email: `commission-rider-${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true })
    ]);
    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: "Commission Test Kitchen",
      address: "1 Commission Lane",
      status: "APPROVED",
      commissionRate: 5
    });
    const otherRestaurant = await Restaurant.create({
      ownerId: otherOwner._id,
      name: "Other Commission Kitchen",
      address: "2 Commission Lane",
      status: "APPROVED",
      commissionRate: 5
    });

    const makeOrder = (input: {
      paymentMethod: "COD" | "STRIPE";
      paymentStatus: typeof PAYMENT_STATUS[keyof typeof PAYMENT_STATUS];
      status: "DELIVERED" | "COMPLETED" | "CANCELLED" | "PLACED";
      subtotal: number;
      deliveryFee: number;
    }) => Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "DELIVERY",
      status: input.status,
      items: [{ itemName: "Commission test meal", unitPrice: input.subtotal, quantity: 1, lineTotal: input.subtotal }],
      subtotal: input.subtotal,
      deliveryFee: input.deliveryFee,
      paymentMethod: input.paymentMethod,
      paymentStatus: input.paymentStatus
    });

    const stripeOrder = await makeOrder({
      paymentMethod: PAYMENT_METHOD.STRIPE,
      paymentStatus: PAYMENT_STATUS.PAID,
      status: "DELIVERED",
      subtotal: 10000,
      deliveryFee: 500
    });
    const codOrder = await makeOrder({
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.PAID,
      status: "DELIVERED",
      subtotal: 8000,
      deliveryFee: 200
    });
    const cancelledOrder = await makeOrder({
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.UNPAID,
      status: "CANCELLED",
      subtotal: 5000,
      deliveryFee: 300
    });
    const failedOrder = await makeOrder({
      paymentMethod: PAYMENT_METHOD.STRIPE,
      paymentStatus: PAYMENT_STATUS.FAILED,
      status: "PLACED",
      subtotal: 3000,
      deliveryFee: 200
    });

    await accrueCommissionForOrder({
      order: stripeOrder,
      actorId: customer._id,
      actorRole: "CUSTOMER",
      providerReference: `pi_test_${suffix}`
    });
    await accrueCommissionForOrder({
      order: stripeOrder,
      actorId: customer._id,
      actorRole: "CUSTOMER",
      providerReference: `pi_test_${suffix}`
    });
    await accrueCommissionForOrder({
      order: codOrder,
      actorId: riderUser._id,
      actorRole: "RIDER"
    });
    await accrueCommissionForOrder({
      order: cancelledOrder,
      actorId: customer._id,
      actorRole: "SYSTEM"
    });
    await accrueCommissionForOrder({
      order: failedOrder,
      actorId: customer._id,
      actorRole: "SYSTEM"
    });

    assert(await CommissionLedger.countDocuments({ orderId: stripeOrder._id, eventType: "ACCRUAL" }) === 1, "Duplicate Stripe accrual created.");
    assert(await CommissionLedger.countDocuments({ orderId: codOrder._id, eventType: "ACCRUAL" }) === 1, "COD accrual missing.");
    assert(await CommissionLedger.countDocuments({ orderId: cancelledOrder._id }) === 0, "Cancelled order accrued commission.");
    assert(await CommissionLedger.countDocuments({ orderId: failedOrder._id }) === 0, "Failed payment accrued commission.");

    await reverseCommissionForRefund({
      order: stripeOrder,
      refundId: `re_partial_${suffix}`,
      refundAmountCents: 2000,
      administratorId: admin._id,
      providerReference: `re_partial_${suffix}`
    });
    await reverseCommissionForRefund({
      order: stripeOrder,
      refundId: `re_partial_${suffix}`,
      refundAmountCents: 2000,
      administratorId: admin._id,
      providerReference: `re_partial_${suffix}`
    });
    await reverseCommissionForRefund({
      order: stripeOrder,
      refundId: `re_full_${suffix}`,
      refundAmountCents: 8500,
      administratorId: admin._id,
      providerReference: `re_full_${suffix}`
    });

    assert(await CommissionLedger.countDocuments({ orderId: stripeOrder._id, eventType: "REFUND_REVERSAL" }) === 2, "Refund reversals missing or duplicated.");

    const restaurantSummary = await getCommissionSummary(restaurant._id);
    assert(restaurantSummary.earnedCommissionCents === 900, "Expected earned commission total was not 900 cents.");
    assert(restaurantSummary.reversedCommissionCents === 500, "Expected reversed commission total was not 500 cents.");
    assert(restaurantSummary.payableCommissionCents === 400, "Net platform commission was not 400 cents.");
    assert(restaurantSummary.netEligibleSubtotalCents === 8000, "Net eligible subtotal was not 8000 cents.");

    const platformSummary = await getPlatformCommissionSummary();
    assert(platformSummary.earnedCommissionCents === 900, "Platform earned commission incorrect.");
    assert(platformSummary.reversedCommissionCents === 500, "Platform reversed commission incorrect.");
    assert(platformSummary.payableCommissionCents === 400, "Platform payable commission incorrect.");

    const ownerSales = await getOwnedRestaurantSales(owner.id, 7);
    assert(ownerSales.totals.commission.payableCommissionCents === 400, "Restaurant sales omitted net commission.");
    const otherOwnerSales = await getOwnedRestaurantSales(otherOwner.id, 7);
    assert(otherOwnerSales.totals.commission.payableCommissionCents === 0, "Different restaurant owner accessed another restaurant's commission data.");

    const adminPayments = await listAdminPayments({ page: 1, limit: 50 });
    assert(adminPayments.summary.commission.payableCommissionCents === 400, "Admin payment summary omitted platform commission.");
    assert(adminPayments.payments.some((record: { restaurantId: string; restaurantStatus: string; cashReturnStatus: string }) =>
      record.restaurantId === restaurant.id &&
      record.restaurantStatus === "APPROVED" &&
      record.cashReturnStatus === "NOT_REQUIRED"
    ), "Admin financial sheet omitted restaurant, payment, or cash-return statuses.");
    await expectReject(
      CommissionLedger.updateOne({ orderId: stripeOrder._id }, { $set: { commissionCents: 1 } }),
      "Commission ledger entry was mutable."
    );

    console.log("Commission ledger checks passed: 5% subtotal-only accrual, COD/Stripe earned balances, cancelled/failed exclusion, partial/full refund reversal, duplicate protection, owner isolation, and Super Admin visibility.");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Commission ledger checks failed.");
  process.exitCode = 1;
});
