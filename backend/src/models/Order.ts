import { Schema, model } from "mongoose";
import { PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { isValidCents } from "../utils/money";

const cancellationLockSchema = new Schema({
  actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  actorRole: { type: String, enum: ["CUSTOMER", "RESTAURANT_OWNER", "RESTAURANT", "SUPER_ADMIN"], required: true },
  reason: { type: String, required: true, trim: true, minlength: 5, maxlength: 1000 },
  requestedAt: { type: Date, required: true },
  previousOrderStatus: { type: String, enum: ["PLACED", "ACCEPTED", "PREPARING", "READY"], required: true },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true },
  paymentMethod: { type: String, enum: Object.values(PAYMENT_METHOD), required: true },
  deliveryId: { type: Schema.Types.ObjectId, ref: "Delivery", default: null },
  deliveryStatus: { type: String, default: null },
  assignmentStatus: { type: String, default: null },
  assignedRiderId: { type: Schema.Types.ObjectId, ref: "RiderProfile", default: null },
  paymentStatus: { type: String, enum: [...Object.values(PAYMENT_STATUS), null], default: null },
  confirmNotHandedOff: { type: Boolean, default: false }
}, { _id: false });

const paymentCollectionLockSchema = new Schema({
  actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  amount: { type: Number, required: true, min: 0 },
  requestedAt: { type: Date, required: true }
}, { _id: false });

const orderStatusHistorySchema = new Schema({
  previousStatus: { type: String, enum: ["PLACED", "ACCEPTED", "PREPARING", "READY"], required: true, immutable: true },
  newStatus: { type: String, enum: ["ACCEPTED", "PREPARING", "READY"], required: true, immutable: true },
  actorId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  actorRole: { type: String, enum: ["RESTAURANT_OWNER", "RESTAURANT", "SUPER_ADMIN"], required: true, immutable: true },
  at: { type: Date, required: true, immutable: true }
});

const orderSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true },
  branchId: { type: Schema.Types.ObjectId, default: null },
  branchName: { type: String, trim: true, maxlength: 120, default: null },
  branchAddress: { type: String, trim: true, maxlength: 300, default: null },
  branchLocation: {
    latitude: { type: Number },
    longitude: { type: Number }
  },
  type: { type: String, enum: ["DELIVERY","PICKUP"], required: true },
  status: { type: String, enum: ["PLACED", "ACCEPTED", "PREPARING", "READY", "COMPLETED", "DELIVERED", "CANCELLED"], default: "PLACED" },
  estimatedPrepMinutes: { type: Number, default: null, min: 1, max: 180 },
  scheduledFor: { type: Date, default: null },
  statusHistory: { type: [orderStatusHistorySchema], default: [] },
  cancelledAt: { type: Date, default: null },
  cancellationLock: { type: cancellationLockSchema, default: undefined, select: false },
  paymentCollectionLock: { type: paymentCollectionLockSchema, default: undefined, select: false },
  items: [{
    menuItemId: { type: Schema.Types.ObjectId, ref: "MenuItem" },
    itemName: { type: String, required: true },
    description: String,
    category: String,
    selectedOptions: [{
      _id: false,
      groupId: { type: Schema.Types.ObjectId, ref: "CustomizationGroup", default: null },
      optionId: { type: Schema.Types.ObjectId, default: null },
      categoryType: { type: String, trim: true, maxlength: 40, default: null },
      name: String,
      value: String,
      additionalPrice: { type: Number, min: 0, validate: { validator: isValidCents, message: "Option price must be stored as non-negative USD cents." } }
    }],
    basePriceCents: {
      type: Number,
      min: 0,
      validate: { validator: isValidCents, message: "Base price must be stored as non-negative USD cents." }
    },
    customizationTotalCents: {
      type: Number,
      default: 0,
      min: 0,
      validate: { validator: isValidCents, message: "Customization total must be stored as non-negative USD cents." }
    },
    unitTotalBeforeDiscountCents: {
      type: Number,
      min: 0,
      validate: { validator: isValidCents, message: "Pre-discount unit total must be stored as non-negative USD cents." }
    },
    specialInstructions: { type: String, trim: true, maxlength: 300, default: "" },
    unitPrice: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: isValidCents, message: "Unit price must be stored as non-negative USD cents." }
    },
    originalUnitPrice: {
      type: Number,
      min: 0,
      validate: { validator: isValidCents, message: "Original unit price must be stored as non-negative USD cents." }
    },
    itemDiscountCents: {
      type: Number,
      default: 0,
      min: 0,
      validate: { validator: isValidCents, message: "Item discount must be stored as non-negative USD cents." }
    },
    discountPercent: { type: Number, default: 0, min: 0, max: 90 },
    quantity: { type: Number, required: true, min: 1, max: 100 },
    lineTotal: { type: Number, min: 0, validate: { validator: isValidCents, message: "Line total must be stored as non-negative USD cents." } }
  }],
  subtotal: {
    type: Number,
    required: true,
    min: 0,
    validate: { validator: isValidCents, message: "Subtotal must be stored as non-negative USD cents." }
  },
  deliveryFee: {
    type: Number,
    default: 0,
    min: 0,
    validate: { validator: isValidCents, message: "Delivery fee must be stored as non-negative USD cents." }
  },
  platformFeeCents: {
    type: Number,
    default: 0,
    min: 0,
    validate: { validator: isValidCents, message: "Platform fee must be stored as non-negative USD cents." }
  },
  taxCents: {
    type: Number,
    default: 0,
    min: 0,
    validate: { validator: isValidCents, message: "Tax must be stored as non-negative USD cents." }
  },
  discountCents: {
    type: Number,
    default: 0,
    min: 0,
    validate: { validator: isValidCents, message: "Discount must be stored as non-negative USD cents." }
  },
  couponCode: { type: String, trim: true, uppercase: true, maxlength: 40, default: null },
  couponUsageReleasedAt: { type: Date, default: null, select: false },
  offerSnapshots: [{
    _id: false,
    offerId: { type: Schema.Types.ObjectId, ref: "Coupon", required: true },
    offerTitle: { type: String, required: true, trim: true, maxlength: 120 },
    discountType: { type: String, enum: ["PERCENT", "FIXED_CENTS", "BUY_ONE_GET_ONE"], required: true },
    discountValue: { type: Number, required: true, min: 1 },
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true },
    originalSubtotalCents: { type: Number, required: true, min: 0 },
    discountCents: { type: Number, required: true, min: 0 },
    finalSubtotalCents: { type: Number, required: true, min: 0 },
    appliedAt: { type: Date, required: true, default: Date.now },
    items: [{
      _id: false,
      menuItemId: { type: Schema.Types.ObjectId, ref: "MenuItem", required: true },
      originalUnitPriceCents: { type: Number, required: true, min: 0 },
      originalLineTotalCents: { type: Number, required: true, min: 0 },
      discountCents: { type: Number, required: true, min: 0 },
      finalLineTotalCents: { type: Number, required: true, min: 0 }
    }]
  }],
  paymentMethod: { type: String, enum: Object.values(PAYMENT_METHOD), required: true },
  paymentStatus: { type: String, enum: Object.values(PAYMENT_STATUS), default: PAYMENT_STATUS.PENDING },
  stripeCheckoutSessionId: { type: String, trim: true, maxlength: 200, default: null },
  stripePaymentIntentId: { type: String, trim: true, maxlength: 200, default: null },
  idempotencyKey: { type: String, select: false },
  requestFingerprint: { type: String, select: false },
  deliveryAddressId: { type: Schema.Types.ObjectId, ref: "CustomerAddress", default: null },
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
  deliveryDistanceKm: { type: Number, default: null },
  deliveryRadiusKm: { type: Number, default: null }
}, { timestamps: true });

orderSchema.index({ customerId: 1, createdAt: -1 });
orderSchema.index({ createdAt: -1 });
orderSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
orderSchema.index({ paymentMethod: 1, paymentStatus: 1, createdAt: -1 });
orderSchema.index(
  { customerId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } }, name: "customer_order_idempotency" }
);

orderSchema.pre("validate", async function protectPurchasedSnapshot() {
  if (this.isNew) return;
  const protectedFields = ["restaurantId", "type", "scheduledFor", "items", "subtotal", "deliveryFee", "platformFeeCents", "taxCents", "discountCents", "couponCode", "offerSnapshots", "paymentMethod", "idempotencyKey", "requestFingerprint"];
  if (!protectedFields.some((field) => this.isModified(field))) return;
  const existing = await model("Order").findById(this._id)
    .select("restaurantId type items subtotal deliveryFee paymentMethod idempotencyKey")
    .lean() as any;
  if (!existing) return;
  for (const field of protectedFields) {
    if (JSON.stringify(existing[field] ?? null) !== JSON.stringify((this as any)[field] ?? null)) {
      this.invalidate(field, "Purchased order details cannot be changed.");
    }
  }
});

orderSchema.pre("validate", async function protectDeliverySnapshot() {
  if (this.isNew) return;
  const snapshotChanged = this.isModified("deliveryAddressId") || this.isModified("deliveryAddressSnapshot");
  if (!snapshotChanged) return;
  const existing = await model("Order").findById(this._id).select("deliveryAddressId deliveryAddressSnapshot").lean() as any;
  if (!existing) return;
  if (
    String(existing.deliveryAddressId ?? "") !== String(this.deliveryAddressId ?? "") ||
    JSON.stringify(existing.deliveryAddressSnapshot ?? {}) !== JSON.stringify(this.deliveryAddressSnapshot ?? {})
  ) {
    this.invalidate("deliveryAddressSnapshot", "Existing order delivery address snapshots cannot be changed.");
  }
});

for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace"] as const) {
  orderSchema.pre(operation, function protectQuerySnapshot() {
    const update = (this as any).getUpdate() as Record<string, unknown> | undefined;
    if (!update) return;
    const protectedFields = new Set(["deliveryAddressId", "deliveryAddressSnapshot", "restaurantId", "type", "scheduledFor", "items", "subtotal", "deliveryFee", "platformFeeCents", "taxCents", "discountCents", "couponCode", "offerSnapshots", "paymentMethod", "idempotencyKey", "requestFingerprint"]);
    const paths = Object.entries(update).flatMap(([operator, value]) => {
      if (operator.startsWith("$") && typeof value === "object" && value !== null && !Array.isArray(value)) {
        return Object.keys(value);
      }
      return [operator];
    });
    if (paths.some((path) => protectedFields.has(path.split(".")[0]))) {
      throw new Error("Existing order purchase and delivery snapshots cannot be changed.");
    }
  });
}

export const Order = model("Order", orderSchema);
