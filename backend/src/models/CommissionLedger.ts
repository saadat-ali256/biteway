import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

const commissionLedgerSchema = new Schema({
  orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, immutable: true },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, immutable: true },
  orderReference: { type: String, required: true, immutable: true, match: /^[A-F0-9]{8}$/ },
  eventType: { type: String, enum: ["ACCRUAL", "REFUND_REVERSAL"], required: true, immutable: true },
  eligibleSubtotalCents: { type: Number, required: true, min: 0, immutable: true, validate: { validator: isValidCents } },
  commissionRatePercent: { type: Number, required: true, min: 0, max: 100, immutable: true },
  commissionCents: { type: Number, required: true, min: 1, immutable: true, validate: { validator: isValidCents } },
  refundAmountCents: { type: Number, min: 0, immutable: true, validate: { validator: isValidCents } },
  paymentMethod: { type: String, enum: ["COD", "STRIPE"], required: true, immutable: true },
  occurredAt: { type: Date, required: true, default: Date.now, immutable: true },
  actorId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  actorRole: { type: String, enum: ["CUSTOMER", "RESTAURANT_OWNER", "RESTAURANT", "RIDER", "SUPER_ADMIN", "SYSTEM"], required: true, immutable: true },
  idempotencyKey: { type: String, required: true, immutable: true, maxlength: 160 },
  providerReference: { type: String, trim: true, maxlength: 200, immutable: true }
}, { timestamps: false });

commissionLedgerSchema.index({ idempotencyKey: 1 }, { unique: true, name: "unique_commission_event_idempotency" });
commissionLedgerSchema.index({ restaurantId: 1, occurredAt: -1 });
commissionLedgerSchema.index({ orderId: 1, occurredAt: 1 });
commissionLedgerSchema.index({ eventType: 1, occurredAt: -1 });

commissionLedgerSchema.pre("save", function preventOverwrite() {
  if (!this.isNew) throw new Error("Commission ledger entries are append-only.");
});

for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace"] as const) {
  commissionLedgerSchema.pre(operation, function preventUpdates() {
    throw new Error("Commission ledger entries are append-only.");
  });
}

for (const operation of ["deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  commissionLedgerSchema.pre(operation, function preventDeletes() {
    throw new Error("Commission ledger entries are append-only.");
  });
}

export const CommissionLedger = model("CommissionLedger", commissionLedgerSchema);
