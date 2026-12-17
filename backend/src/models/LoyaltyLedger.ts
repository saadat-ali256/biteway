import { Schema, model } from "mongoose";

const loyaltyLedgerSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  orderId: { type: Schema.Types.ObjectId, ref: "Order", default: null, immutable: true },
  type: { type: String, enum: ["EARN", "REDEEM", "ADJUST"], required: true, immutable: true },
  points: { type: Number, required: true, validate: { validator: Number.isSafeInteger } },
  balanceAfter: { type: Number, required: true, min: 0, validate: { validator: Number.isSafeInteger } },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 180, immutable: true },
  source: { type: String, enum: ["COMPLETED_ORDER", "REFERRAL", "REDEMPTION", "ADMIN_ADJUSTMENT"], required: true, immutable: true },
  description: { type: String, required: true, trim: true, maxlength: 300, immutable: true },
  metadata: { type: Schema.Types.Mixed, default: {}, immutable: true }
}, { timestamps: true });

loyaltyLedgerSchema.index({ customerId: 1, createdAt: -1, _id: -1 });
loyaltyLedgerSchema.index({ customerId: 1, idempotencyKey: 1 }, { unique: true, name: "loyalty_customer_idempotency" });

loyaltyLedgerSchema.pre("save", function protectLedger() {
  if (!this.isNew) throw new Error("Loyalty ledger entries are immutable.");
});

export const LoyaltyLedger = model("LoyaltyLedger", loyaltyLedgerSchema);
