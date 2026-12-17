import { Schema, model } from "mongoose";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { isValidCents } from "../utils/money";

const paymentHistorySchema = new Schema({
  orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, immutable: true },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", immutable: true },
  orderReference: { type: String, required: true, immutable: true, match: /^[A-F0-9]{8}$/ },
  amount: {
    type: Number,
    required: true,
    min: 0,
    immutable: true,
    validate: { validator: isValidCents, message: "Payment amount must be stored as non-negative USD cents." }
  },
  currency: { type: String, enum: ["USD"], default: "USD", required: true, immutable: true },
  paymentMethod: { type: String, enum: Object.values(PAYMENT_METHOD), required: true, immutable: true },
  eventType: { type: String, enum: Object.values(PAYMENT_EVENT_TYPE), required: true, immutable: true },
  previousStatus: { type: String, enum: [...Object.values(PAYMENT_STATUS), null], default: null, immutable: true },
  newStatus: { type: String, enum: Object.values(PAYMENT_STATUS), required: true, immutable: true },
  occurredAt: { type: Date, required: true, default: Date.now, immutable: true },
  actorId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  actorRole: { type: String, enum: ["CUSTOMER", "RESTAURANT_OWNER", "RESTAURANT", "RIDER", "SUPER_ADMIN", "SYSTEM"], required: true, immutable: true },
  reason: { type: String, trim: true, maxlength: 1000, immutable: true },
  idempotencyKey: { type: String, required: true, immutable: true, maxlength: 160 },
  providerReference: { type: String, trim: true, maxlength: 200, immutable: true }
}, { timestamps: false });

paymentHistorySchema.index({ idempotencyKey: 1 }, { unique: true, name: "unique_payment_event_idempotency" });
paymentHistorySchema.index({ orderId: 1, occurredAt: 1 });
paymentHistorySchema.index({ eventType: 1, occurredAt: -1 });
paymentHistorySchema.index({ actorId: 1, eventType: 1, occurredAt: 1 });

paymentHistorySchema.pre("save", function preventOverwrite() {
  if (!this.isNew) throw new Error("Payment history records are append-only.");
});

for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace"] as const) {
  paymentHistorySchema.pre(operation, function preventQueryUpdates() {
    throw new Error("Payment history records are append-only and cannot be changed.");
  });
}

for (const operation of ["deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  paymentHistorySchema.pre(operation, function preventQueryDeletes() {
    throw new Error("Payment history records are append-only and cannot be deleted.");
  });
}

paymentHistorySchema.pre("deleteOne", { document: true, query: false }, function preventDocumentDelete() {
  throw new Error("Payment history records are append-only and cannot be deleted.");
});

export const PaymentHistory = model("PaymentHistory", paymentHistorySchema);
