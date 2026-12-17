import { Schema, model } from "mongoose";
import { DELIVERY_STATUS } from "../constants/deliveryStatus";

const deliveryHistorySchema = new Schema({
  deliveryId: { type: Schema.Types.ObjectId, ref: "Delivery", required: true },
  orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true },
  previousStatus: { type: String, enum: Object.values(DELIVERY_STATUS), required: true },
  newStatus: { type: String, enum: Object.values(DELIVERY_STATUS), required: true },
  actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  actorRole: { type: String, enum: ["CUSTOMER", "RESTAURANT_OWNER", "RIDER", "SUPER_ADMIN", "SYSTEM"], required: true },
  at: { type: Date, required: true, default: Date.now },
  failureReason: { type: String, trim: true, maxlength: 1000 },
  reason: { type: String, trim: true, maxlength: 1000 }
}, { timestamps: true });

deliveryHistorySchema.index({ deliveryId: 1, at: -1 });
deliveryHistorySchema.index({ orderId: 1, at: -1 });

deliveryHistorySchema.pre("save", function preventOverwrite() {
  if (!this.isNew) throw new Error("Delivery history records are append-only.");
});

for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace"] as const) {
  deliveryHistorySchema.pre(operation, function preventOverwrite() {
    throw new Error("Delivery history records are append-only.");
  });
}

export const DeliveryHistory = model("DeliveryHistory", deliveryHistorySchema);
