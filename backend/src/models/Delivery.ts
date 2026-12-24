import { Schema, model } from "mongoose";
import { MAX_AUTOMATIC_ASSIGNMENT_ATTEMPTS } from "../config/delivery";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";
import { Order } from "./Order";
import { Restaurant } from "./Restaurant";
import { RiderProfile } from "./RiderProfile";
import { User } from "./User";

const deliveryStatuses = Object.values(DELIVERY_STATUS);
const assignmentStatuses = Object.values(ASSIGNMENT_STATUS);

const deliveryRiderLocationSchema = new Schema({
  type: { type: String, enum: ["Point"], default: "Point", required: true },
  coordinates: { type: [Number], required: true, validate: { validator: (value: number[]) => value.length === 2 } },
  accuracy: { type: Number, min: 0 },
  heading: { type: Number, min: 0, max: 360 },
  speed: { type: Number, min: 0 },
  recordedAt: { type: Date },
  updatedAt: { type: Date, required: true }
}, { _id: false });

const deliverySchema = new Schema({
  orderId: {
    type: Schema.Types.ObjectId,
    ref: "Order",
    required: true,
    validate: {
      validator: async (id: Schema.Types.ObjectId) => Boolean(await Order.exists({ _id: id, type: "DELIVERY" })),
      message: "Delivery must reference an existing delivery order."
    }
  },
  restaurantId: {
    type: Schema.Types.ObjectId,
    ref: "Restaurant",
    required: true,
    validate: {
      validator: async (id: Schema.Types.ObjectId) => Boolean(await Restaurant.exists({ _id: id })),
      message: "Delivery must reference an existing restaurant."
    }
  },
  customerId: {
    type: Schema.Types.ObjectId,
    ref: "User",
    required: true,
    validate: {
      validator: async (id: Schema.Types.ObjectId) => Boolean(await User.exists({ _id: id })),
      message: "Delivery must reference an existing user account."
    }
  },
  assignedRiderId: {
    type: Schema.Types.ObjectId,
    ref: "RiderProfile",
    validate: {
      validator: async (id: Schema.Types.ObjectId | null | undefined) => {
        if (id == null) return true;
        const rider = await RiderProfile.findById(id)
          .select("+profilePhoto.storagePath +cnicFront.storagePath +cnicBack.storagePath +drivingLicenseImage.storagePath +vehicleRegistrationDocument.storagePath")
          .lean();
        if (!rider || rider.status !== "APPROVED" || !["ONLINE", "BUSY"].includes(rider.availabilityStatus)) return false;
        const user = await User.findById(rider.userId).select("role status emailVerified").lean();
        const requiredDocuments = [
          rider.profilePhoto,
          rider.cnicFront,
          rider.cnicBack,
          rider.drivingLicenseImage,
          rider.vehicleRegistrationDocument
        ];
        return user?.role === "RIDER" &&
          user.status === "ACTIVE" &&
          user.emailVerified === true &&
          requiredDocuments.every((document) => Boolean(document?.documentId && document.storagePath)) &&
          Boolean(rider.licenseExpiryDate && rider.licenseExpiryDate.getTime() > Date.now());
      },
      message: "Assigned rider must be approved, active, verified, online, and have valid required documents."
    }
  },
  riderLocationSharingEnabled: { type: Boolean, default: false },
  riderLocationConsentAt: { type: Date, default: null },
  riderLocation: { type: deliveryRiderLocationSchema, default: undefined, select: false },
  deliveryStatus: { type: String, enum: deliveryStatuses, default: DELIVERY_STATUS.PENDING_ASSIGNMENT, required: true },
  assignmentStatus: { type: String, enum: assignmentStatuses, default: ASSIGNMENT_STATUS.PENDING, required: true },
  assignmentAttemptCount: {
    type: Number,
    default: 0,
    min: 0,
    max: MAX_AUTOMATIC_ASSIGNMENT_ATTEMPTS,
    validate: { validator: Number.isSafeInteger, message: "Assignment attempt count must be a whole number." }
  },
  rejectedByRiderIds: { type: [{ type: Schema.Types.ObjectId, ref: "RiderProfile" }], default: [] },
  assignmentExpiresAt: { type: Date, default: null },
  acceptedAt: { type: Date, default: null },
  startedAt: { type: Date, default: null },
  pickedUpAt: { type: Date, default: null },
  deliveredAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
  failureReason: { type: String, trim: true, maxlength: 1000 },
  proofOfDelivery: {
    note: { type: String, trim: true, maxlength: 500 },
    photo: {
      documentId: { type: String },
      storagePath: { type: String, select: false },
      originalName: { type: String },
      mimeType: { type: String },
      size: { type: Number, min: 0 },
      uploadedAt: { type: Date }
    },
    recordedAt: { type: Date }
  },
  deliveryAddressSnapshot: {
    label: { type: String, enum: ["HOME", "WORK", "CUSTOM"] },
    customLabel: { type: String, trim: true, maxlength: 30 },
    recipientName: { type: String, trim: true, maxlength: 100 },
    phone: { type: String, trim: true, maxlength: 25 },
    country: { type: String, trim: true, maxlength: 80 },
    city: { type: String, trim: true, maxlength: 80 },
    area: { type: String, trim: true, maxlength: 100 },
    streetAddress: { type: String, trim: true, maxlength: 300 },
    building: { type: String, trim: true, maxlength: 100 },
    apartment: { type: String, trim: true, maxlength: 100 },
    postalCode: { type: String, trim: true, maxlength: 20 },
    deliveryInstructions: { type: String, trim: true, maxlength: 500 },
    latitude: { type: Number },
    longitude: { type: Number }
  },
  isActive: { type: Boolean, default: true, required: true }
}, {
  timestamps: true,
  versionKey: "version",
  optimisticConcurrency: true
});

deliverySchema.pre("validate", async function validateOrderParties() {
  if (!this.orderId || !this.restaurantId || !this.customerId) return;
  const order = await Order.findById(this.orderId).select("restaurantId customerId type").lean();
  if (!order || order.type !== "DELIVERY") return;
  if (!order.restaurantId.equals(this.restaurantId)) {
    this.invalidate("restaurantId", "Restaurant must match the referenced order.");
  }
  if (!order.customerId.equals(this.customerId)) {
    this.invalidate("customerId", "Customer must match the referenced order.");
  }
});

deliverySchema.index(
  { orderId: 1 },
  { unique: true, partialFilterExpression: { isActive: true }, name: "unique_active_delivery_per_order" }
);
deliverySchema.index(
  { assignedRiderId: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true, assignedRiderId: { $type: "objectId" } },
    name: "one_active_delivery_per_rider"
  }
);
deliverySchema.index({ deliveryStatus: 1, assignmentExpiresAt: 1 });
deliverySchema.index({ createdAt: -1 });
deliverySchema.index({ customerId: 1, createdAt: -1 });
deliverySchema.index({ restaurantId: 1, deliveryStatus: 1, createdAt: -1 });
deliverySchema.index({ assignedRiderId: 1, deliveryStatus: 1, updatedAt: -1 });

deliverySchema.pre("validate", async function protectDeliveryAddressSnapshot() {
  if (this.isNew) return;
  if (!this.isModified("deliveryAddressSnapshot")) return;
  const existing = await model("Delivery").findById(this._id).select("deliveryAddressSnapshot").lean() as any;
  if (existing && JSON.stringify(existing.deliveryAddressSnapshot ?? {}) !== JSON.stringify(this.deliveryAddressSnapshot ?? {})) {
    this.invalidate("deliveryAddressSnapshot", "Existing delivery address snapshots cannot be changed.");
  }
});

for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace"] as const) {
  deliverySchema.pre(operation, function protectQueryAddressSnapshot() {
    const update = (this as any).getUpdate() as Record<string, unknown> | undefined;
    if (!update) return;
    if (JSON.stringify(update).includes("deliveryAddressSnapshot")) {
      throw new Error("Existing delivery address snapshots cannot be changed.");
    }
  });
}

export const Delivery = model("Delivery", deliverySchema);
