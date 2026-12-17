import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { User } from "../models/User";
import { RewardBalance } from "../models/RewardBalance";
import { LoyaltyLedger } from "../models/LoyaltyLedger";
import { Referral } from "../models/Referral";
import { earnCompletedOrderPoints, getLoyaltySummary, getOrCreateReferral, applyReferralCode, redeemLoyaltyPoints, updateMarketingPreferences, ORDER_REWARD_POINTS, REFERRED_REWARD_POINTS, REFERRER_REWARD_POINTS, MIN_REDEEM_POINTS } from "../services/loyaltyService";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function run() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Phase 12 tests require local MongoDB.");

  const dbName = `food_delivery_phase12_loyalty_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  await mongoose.connect(uri, { dbName });
  try {
    const referrer = await User.create({ name: "Phase12 Referrer", email: "phase12-referrer@biteway.local", role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const referred = await User.create({ name: "Phase12 Referred", email: "phase12-referred@biteway.local", role: "CUSTOMER", status: "ACTIVE", emailVerified: true });

    const referral = await getOrCreateReferral(referrer._id.toString());
    await applyReferralCode(referred._id.toString(), referral.code);

    const order = {
      _id: new mongoose.Types.ObjectId(),
      customerId: referred._id,
      status: "DELIVERED",
      paymentStatus: "PAID",
      subtotal: 12_500
    };

    await earnCompletedOrderPoints(order);
    await earnCompletedOrderPoints(order);
    const ledgerCount = await LoyaltyLedger.countDocuments({ "metadata.orderId": order._id.toString() });
    assert(ledgerCount >= 3, "First eligible order should earn base and two referral rewards.");
    const summary = await getLoyaltySummary(referred._id.toString());
    assert(summary.balance === ORDER_REWARD_POINTS + REFERRED_REWARD_POINTS, "Referred customer should receive base and referral points.");
    const referrerBalance = await RewardBalance.findOne({ customerId: referrer._id }).lean();
    assert(referrerBalance?.balance === REFERRER_REWARD_POINTS, "Referrer should receive referral reward points once.");

    // Grant sufficient points for a valid redemption test
    await RewardBalance.updateOne(
      { customerId: referred._id },
      { $inc: { balance: MIN_REDEEM_POINTS, lifetimeEarned: MIN_REDEEM_POINTS } }
    );
    const beforeRedeem = await getLoyaltySummary(referred._id.toString());
    const redemption = await redeemLoyaltyPoints(referred._id.toString(), MIN_REDEEM_POINTS, "phase12-redeem-one");
    assert(redemption.balance === beforeRedeem.balance - MIN_REDEEM_POINTS, "Redemption should debit exactly MIN_REDEEM_POINTS points.");
    await redeemLoyaltyPoints(referred._id.toString(), MIN_REDEEM_POINTS, "phase12-redeem-one");
    const afterIdempotent = await getLoyaltySummary(referred._id.toString());
    assert(afterIdempotent.balance === redemption.balance, "Repeated redemption idempotency key must not debit twice.");

    let insufficient = false;
    try {
      await redeemLoyaltyPoints(referred._id.toString(), 100_000, "phase12-too-large");
    } catch (error) {
      insufficient = error instanceof Error && error.message.includes("exceeds");
    }
    assert(insufficient, "Insufficient balances must reject redemption.");

    let selfReferralBlocked = false;
    try {
      await applyReferralCode(referrer._id.toString(), referral.code);
    } catch {
      selfReferralBlocked = true;
    }
    assert(selfReferralBlocked, "Self-referral must be blocked.");

    await updateMarketingPreferences(referred._id.toString(), {
      promotionalEmail: true,
      promotionalPush: false,
      abandonedCartEmail: false
    });
    const finalSummary = await getLoyaltySummary(referred._id.toString());
    assert(finalSummary.marketing.promotionalEmail === true, "Marketing consent must persist.");
    const referralRecord = await Referral.findOne({ referredCustomerId: referred._id }).lean();
    assert(referralRecord?.status === "REWARDED", "Referral should become rewarded after first eligible completed order.");

    console.log("PASS: Phase 12 loyalty, referral, idempotency and consent tests succeeded.");
  } finally {
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect().catch(() => undefined);
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
