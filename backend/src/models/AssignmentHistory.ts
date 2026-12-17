import { Schema, model } from "mongoose";
import { ASSIGNMENT_STATUS } from "../constants/deliveryStatus";
import { Delivery } from "./Delivery";
import { Order } from "./Order";
import { RiderProfile } from "./RiderProfile";
import { User } from "./User";

const assignmentStatuses = Object.values(ASSIGNMENT_STATUS);

const assignmentHistorySchema = new Schema({
  deliveryId: {
    type: Schema.Types.ObjectId,
    ref: "Delivery",
    required: true,
    validate: {
      validator: async (id: Schema.Types.ObjectId) => Boolean(await Delivery.exists({ _id: id })),
      message: "Assignment history must reference an existing delivery."
    }
  },
  orderId: {
    type: Schema.Types.ObjectId,
    ref: "Order",
    required: true,
    validate: {
      validator: async (id: Schema.Types.ObjectId) => Boolean(await Order.exists({ _id: id, type: "DELIVERY" })),
      message: "Assignment history must reference an existing delivery order."
    }
  },
  riderId: {
    type: Schema.Types.ObjectId,
    ref: "RiderProfile",
    required: true,
    validate: {
      validator: async (id: Schema.Types.ObjectId) => Boolean(await RiderProfile.exists({ _id: id })),
      message: "Assignment history must reference an existing rider profile."
    }
  },
  attemptNumber: { type: Number, required: true, min: 1, validate: { validator: Number.isSafeInteger, message: "Attempt number must be a whole number." } },
  status: { type: String, enum: assignmentStatuses, default: ASSIGNMENT_STATUS.OFFERED, required: true },
  offeredAt: { type: Date, required: true, default: Date.now },
  expiresAt: { type: Date, required: true },
  acceptedAt: { type: Date, default: null },
  releasedAt: { type: Date, default: null },
  releaseReason: { type: String, trim: true, maxlength: 1000 },
  rejectedAt: { type: Date, default: null },
  rejectionReason: { type: String, trim: true, maxlength: 1000 },
  timeoutAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
  assignmentSource: { type: String, enum: ["AUTO", "ADMIN"], required: true },
  adminActorId: {
    type: Schema.Types.ObjectId,
    ref: "User",
    validate: {
      validator: async function validateAdminActor(id: Schema.Types.ObjectId | null | undefined) {
        if (this.assignmentSource !== "ADMIN") return id == null;
        if (!id) return false;
        return Boolean(await User.exists({ _id: id, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true }));
      },
      message: "An active Super Admin is required for admin-sourced assignments."
    }
  }
}, { timestamps: true });

assignmentHistorySchema.pre("validate", async function validateAttemptParties() {
  if (!this.deliveryId || !this.orderId) return;
  const delivery = await Delivery.findById(this.deliveryId).select("orderId").lean();
  if (delivery && !delivery.orderId.equals(this.orderId)) {
    this.invalidate("orderId", "Order must match the referenced delivery.");
  }
});

assignmentHistorySchema.pre("save", function preventOverwrite() {
  if (!this.isNew) throw new Error("Assignment history records cannot be overwritten.");
});

for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace"] as const) {
  assignmentHistorySchema.pre(operation, function preventQueryUpdates() {
    throw new Error("Assignment history records are append-only and cannot be overwritten.");
  });
}

assignmentHistorySchema.pre(/^(deleteOne|deleteMany|findOneAndDelete|findOneAndRemove)$/, function preventQueryDeletes() {
  throw new Error("Assignment history records are append-only and cannot be deleted.");
});

assignmentHistorySchema.pre("deleteOne", { document: true, query: false }, function preventDocumentDelete() {
  throw new Error("Assignment history records are append-only and cannot be deleted.");
});

assignmentHistorySchema.index(
  { deliveryId: 1, attemptNumber: 1 },
  { unique: true, name: "unique_assignment_attempt_per_delivery" }
);
assignmentHistorySchema.index({ orderId: 1, offeredAt: -1 });
assignmentHistorySchema.index({ riderId: 1, offeredAt: -1 });
assignmentHistorySchema.index({ status: 1, expiresAt: 1 });

export const AssignmentHistory = model("AssignmentHistory", assignmentHistorySchema);
