import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

const restaurantPayoutSettlementSchema = new Schema({
  payoutRequestId: { type: Schema.Types.ObjectId, ref: "RestaurantPayoutRequest", required: true, immutable: true, unique: true },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, immutable: true, index: true },
  ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  amountCents: { type: Number, required: true, min: 1, immutable: true, validate: { validator: isValidCents } },
  currency: { type: String, enum: ["USD"], default: "USD", required: true, immutable: true },
  payoutReference: { type: String, required: true, trim: true, maxlength: 200, immutable: true },
  payoutMethod: { type: String, enum: ["BANK_IBAN", "EASYPAISA", "JAZZCASH", "BANK_TRANSFER", "CHECK", "CASH", "OTHER"], required: true, immutable: true },
  paidAt: { type: Date, required: true, immutable: true },
  approvedBy: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  reviewReason: { type: String, required: true, trim: true, maxlength: 1000, immutable: true },
  idempotencyKey: { type: String, required: true, immutable: true, unique: true, maxlength: 160 },
  createdAt: { type: Date, required: true, immutable: true, default: Date.now }
}, { timestamps: false });

restaurantPayoutSettlementSchema.index({ restaurantId: 1, paidAt: -1 });
restaurantPayoutSettlementSchema.index({ approvedBy: 1, paidAt: -1 });

restaurantPayoutSettlementSchema.pre("save", function preventOverwrite() {
  if (!this.isNew) throw new Error("Payout settlements are immutable.");
});

for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace"] as const) {
  restaurantPayoutSettlementSchema.pre(operation, function preventUpdates() {
    throw new Error("Payout settlements are immutable.");
  });
}

for (const operation of ["deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  restaurantPayoutSettlementSchema.pre(operation, function preventDeletes() {
    throw new Error("Payout settlements are immutable.");
  });
}

export const RestaurantPayoutSettlement = model("RestaurantPayoutSettlement", restaurantPayoutSettlementSchema);
