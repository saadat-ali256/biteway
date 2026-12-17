import { Schema, model } from "mongoose";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";
import { PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";

const orderCancellationHistorySchema = new Schema({
  orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, immutable: true },
  orderReference: { type: String, required: true, immutable: true, match: /^[A-F0-9]{8}$/ },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, immutable: true },
  previousOrderStatus: { type: String, enum: ["PLACED", "ACCEPTED", "PREPARING", "READY"], required: true, immutable: true },
  newOrderStatus: { type: String, enum: ["CANCELLED"], required: true, default: "CANCELLED", immutable: true },
  actorId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  actorRole: { type: String, enum: ["CUSTOMER", "RESTAURANT_OWNER", "RESTAURANT", "SUPER_ADMIN"], required: true, immutable: true },
  reason: { type: String, required: true, trim: true, minlength: 5, maxlength: 1000, immutable: true },
  requestedAt: { type: Date, default: null, immutable: true },
  occurredAt: { type: Date, required: true, immutable: true },
  deliveryId: { type: Schema.Types.ObjectId, ref: "Delivery", default: null, immutable: true },
  deliveryStatusAtCancellation: { type: String, enum: [...Object.values(DELIVERY_STATUS), null], default: null, immutable: true },
  assignmentStatusAtCancellation: { type: String, enum: [...Object.values(ASSIGNMENT_STATUS), null], default: null, immutable: true },
  assignedRiderId: { type: Schema.Types.ObjectId, ref: "RiderProfile", default: null, immutable: true },
  paymentMethod: { type: String, enum: Object.values(PAYMENT_METHOD), required: true, immutable: true },
  paymentStatusAtCancellation: { type: String, enum: [...Object.values(PAYMENT_STATUS), null], default: null, immutable: true },
  cashReturnStatusAtCancellation: { type: String, enum: ["NOT_APPLICABLE", "NOT_REQUIRED", "RETURN_DUE", "UNVERIFIED"], required: true, immutable: true },
  confirmNotHandedOff: { type: Boolean, default: false, immutable: true }
}, { timestamps: false });

orderCancellationHistorySchema.index({ orderId: 1 }, { unique: true, name: "one_cancellation_per_order" });
orderCancellationHistorySchema.index({ actorId: 1, occurredAt: -1 });
orderCancellationHistorySchema.index({ restaurantId: 1, occurredAt: -1 });

orderCancellationHistorySchema.pre("save", function preventOverwrite() {
  if (!this.isNew) throw new Error("Order cancellation history is append-only.");
});

for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace"] as const) {
  orderCancellationHistorySchema.pre(operation, function preventQueryUpdates() {
    throw new Error("Order cancellation history is append-only.");
  });
}

for (const operation of ["deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  orderCancellationHistorySchema.pre(operation, function preventQueryDeletes() {
    throw new Error("Order cancellation history is append-only.");
  });
}

orderCancellationHistorySchema.pre("deleteOne", { document: true, query: false }, function preventDocumentDelete() {
  throw new Error("Order cancellation history is append-only.");
});

export const OrderCancellationHistory = model("OrderCancellationHistory", orderCancellationHistorySchema);
