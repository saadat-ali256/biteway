import { Schema, model } from "mongoose";

const locationAuditLogSchema = new Schema(
  {
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    actorRole: { type: String, required: true, enum: ["RESTAURANT_OWNER", "SUPER_ADMIN", "ADMIN", "STAFF"] },
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, default: null, index: true },
    branchName: { type: String, trim: true, default: null },
    action: {
      type: String,
      required: true,
      enum: ["RESTAURANT_LOCATION_UPDATE", "BRANCH_CREATED", "BRANCH_LOCATION_UPDATE", "BRANCH_STATUS_UPDATE"]
    },
    previousAddress: { type: String, trim: true, default: null },
    newAddress: { type: String, trim: true, default: null },
    previousLocation: {
      latitude: { type: Number },
      longitude: { type: Number }
    },
    newLocation: {
      latitude: { type: Number },
      longitude: { type: Number }
    },
    previousRadiusKm: { type: Number, default: null },
    newRadiusKm: { type: Number, default: null },
    source: { type: String, trim: true, default: "MANUAL" },
    at: { type: Date, required: true, default: Date.now, index: true }
  },
  { timestamps: false }
);

locationAuditLogSchema.index({ restaurantId: 1, at: -1 });
locationAuditLogSchema.index({ at: -1 });

export const LocationAuditLog = model("LocationAuditLog", locationAuditLogSchema);
