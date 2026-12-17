import dotenv from "dotenv";
import mongoose from "mongoose";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { PAYMENT_EVENT_TYPE, PAYMENT_STATUS } from "../constants/payment";
import { accrueCommissionForOrder, reverseCommissionForRefund } from "../services/commissionLedgerService";

dotenv.config();

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production" && process.argv.includes("--apply") !== true) {
    throw new Error("Production commission backfill requires --apply.");
  }
  await mongoose.connect(uri);
  try {
    const apply = process.argv.includes("--apply");
    const terminalOrders = await Order.find({
      status: { $in: ["DELIVERED", "COMPLETED"] },
      paymentStatus: { $in: [PAYMENT_STATUS.PAID, PAYMENT_STATUS.PARTIALLY_REFUNDED, PAYMENT_STATUS.REFUNDED] }
    }).lean();
    let accrualCount = 0;
    let reversalCount = 0;
    for (const order of terminalOrders) {
      if (apply) {
        await accrueCommissionForOrder({
          order,
          actorId: order.customerId,
          actorRole: "SYSTEM"
        });
      }
      accrualCount++;

      const refundEvents = await PaymentHistory.find({
        orderId: order._id,
        eventType: { $in: [PAYMENT_EVENT_TYPE.PAYMENT_REFUNDED, PAYMENT_EVENT_TYPE.PAYMENT_PARTIALLY_REFUNDED] }
      }).sort({ occurredAt: 1, _id: 1 }).lean();
      for (const refund of refundEvents) {
        if (apply) {
          await reverseCommissionForRefund({
            order,
            refundId: refund.providerReference || refund.idempotencyKey,
            refundAmountCents: refund.amount,
            administratorId: refund.actorId,
            ...(refund.providerReference ? { providerReference: refund.providerReference } : {})
          });
        }
        reversalCount++;
      }
    }
    console.log(`Commission ledger backfill ${apply ? "applied" : "dry-run"}: ${accrualCount} eligible terminal orders, ${reversalCount} refund adjustments.`);
  } finally {
    await mongoose.disconnect();
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Commission backfill failed.");
  process.exitCode = 1;
});
