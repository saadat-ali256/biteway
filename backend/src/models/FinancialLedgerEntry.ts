import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

const financialLedgerEntrySchema = new Schema({
  recipientType: { type: String, enum: ["RESTAURANT", "RIDER", "PLATFORM"], required: true, immutable: true, index: true },
  recipientUserId: { type: Schema.Types.ObjectId, ref: "User", default: null, immutable: true, index: true },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", default: null, immutable: true, index: true },
  riderId: { type: Schema.Types.ObjectId, ref: "RiderProfile", default: null, immutable: true, index: true },
  orderId: { type: Schema.Types.ObjectId, ref: "Order", default: null, immutable: true, index: true },
  deliveryId: { type: Schema.Types.ObjectId, ref: "Delivery", default: null, immutable: true },
  payoutRequestId: { type: Schema.Types.ObjectId, default: null, immutable: true },
  entryType: {
    type: String,
    enum: [
      "ONLINE_EARNING",
      "COD_COLLECTION",
      "COMMISSION_DEDUCTION",
      "PAYOUT_RESERVED",
      "PAYOUT_RELEASED",
      "PAYOUT_PAID",
      "REFUND_ADJUSTMENT"
    ],
    required: true,
    immutable: true,
    index: true
  },
  paymentChannel: { type: String, enum: ["STRIPE", "COD", "PAYOUT", "ADJUSTMENT"], required: true, immutable: true },
  amountCents: { type: Number, required: true, immutable: true, validate: { validator: (v: number) => Number.isSafeInteger(v) && isValidCents(Math.abs(v)) } },
  currency: { type: String, enum: ["USD"], default: "USD", required: true, immutable: true },
  description: { type: String, trim: true, maxlength: 400, immutable: true },
  referenceId: { type: String, trim: true, maxlength: 200, immutable: true },
  idempotencyKey: { type: String, required: true, immutable: true, maxlength: 180 },
  actorId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  actorRole: { type: String, required: true, immutable: true },
  occurredAt: { type: Date, required: true, default: Date.now, immutable: true }
}, { timestamps: false });

financialLedgerEntrySchema.index({ idempotencyKey: 1 }, { unique: true, name: "unique_financial_ledger_idempotency" });
financialLedgerEntrySchema.index({ recipientType: 1, restaurantId: 1, occurredAt: -1 });
financialLedgerEntrySchema.index({ recipientType: 1, riderId: 1, occurredAt: -1 });

financialLedgerEntrySchema.pre("save", function preventOverwrite() {
  if (!this.isNew) throw new Error("Financial ledger entries are append-only.");
});

for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  financialLedgerEntrySchema.pre(op, function preventMutation() {
    throw new Error("Financial ledger entries are immutable.");
  });
}

export const FinancialLedgerEntry = model("FinancialLedgerEntry", financialLedgerEntrySchema);
