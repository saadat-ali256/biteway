import { Schema, model } from "mongoose";

const restaurantReviewSchema = new Schema({
  action: { type: String, enum: ["APPROVED", "REJECTED", "SUSPENDED", "REACTIVATED"], required: true },
  administratorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  at: { type: Date, required: true },
  reason: { type: String }
}, { _id: false });

const restaurantDocumentSchema = new Schema({
  documentId: { type: String, required: true },
  kind: { type: String, enum: ["LOGO", "COVER", "BUSINESS_REGISTRATION", "OWNER_IDENTITY", "ADDITIONAL"], required: true },
  storagePath: { type: String, required: true, select: false },
  originalName: { type: String, required: true },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true, min: 0 },
  uploadedAt: { type: Date, required: true }
}, { _id: false });

const operatingDaySchema = new Schema({
  open: { type: String, default: "" },
  close: { type: String, default: "" },
  closed: { type: Boolean, default: false }
}, { _id: false });

const operatingScheduleSchema = new Schema({
  monday: { type: operatingDaySchema },
  tuesday: { type: operatingDaySchema },
  wednesday: { type: operatingDaySchema },
  thursday: { type: operatingDaySchema },
  friday: { type: operatingDaySchema },
  saturday: { type: operatingDaySchema },
  sunday: { type: operatingDaySchema }
}, { _id: false });

const restaurantLocationSchema = new Schema({
  type: { type: String, enum: ["Point"], default: "Point", required: true },
  coordinates: { type: [Number], required: true, validate: { validator: (value: number[]) => value.length === 2 } }
}, { _id: false });

const restaurantBranchSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  address: { type: String, required: true, trim: true, maxlength: 300 },
  phone: { type: String, trim: true, maxlength: 30, default: "" },
  location: { type: restaurantLocationSchema, default: undefined },
  deliveryRadiusKm: { type: Number, min: 0.5, max: 50, default: 5 },
  locationUpdatedAt: { type: Date, default: null },
  locationUpdatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  isActive: { type: Boolean, default: true, required: true }
}, { timestamps: true });

const suggestedRestaurantSettingsSchema = new Schema({
  description: { type: String, trim: true, maxlength: 500 },
  deliveryCoverageKm: { type: Number, min: 1, max: 100 },
  defaultPrepMinutes: { type: Number, min: 5, max: 180 },
  minimumOrderCents: { type: Number, min: 0 },
  deliveryFeeCents: { type: Number, min: 0 },
  menuCategories: { type: [String], default: [] },
  isEstimated: { type: Boolean, default: true, immutable: true }
}, { _id: false });

const restaurantSchema = new Schema({
  ownerId: { type: Schema.Types.ObjectId, ref: "User", required: false, default: undefined },
  name: { type: String, required: true, trim: true },
  slug: { type: String, trim: true, lowercase: true, sparse: true, unique: true },
  description: String,
  address: { type: String, required: true },
  area: { type: String, trim: true, maxlength: 200 },
  location: { type: restaurantLocationSchema },
  sourceUrl: { type: String, trim: true },
  sourceUrls: { type: [String], default: [] },
  menuSourceUrl: { type: String, trim: true },
  verificationStatus: { type: String, enum: ["UNVERIFIED", "PENDING", "VERIFIED", "REJECTED"], default: "UNVERIFIED" },
  verificationDate: { type: Date },
  verificationNotes: { type: String, trim: true, maxlength: 1000 },
  approvalStatus: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"], default: "PENDING" },
  catalogPreviewEnabled: { type: Boolean, default: false },
  catalogPreviewImage: { type: restaurantDocumentSchema },
  catalogPreviewImageSourceType: { type: String, enum: ["LICENSED_STOCK", "UNAVAILABLE"], default: "UNAVAILABLE" },
  catalogPreviewImageSourceUrl: { type: String, trim: true },
  catalogPreviewImageLicense: { type: String, trim: true, maxlength: 1000 },
  catalogPreviewImageAltText: { type: String, trim: true, maxlength: 300 },
  importKey: { type: String, trim: true, sparse: true, unique: true },
  status: { type: String, enum: ["PENDING","APPROVED","ACTIVE","SUSPENDED","REJECTED"], default: "PENDING" },
  commissionRate: { type: Number, default: 5 },
  payoutLockVersion: { type: Number, default: 0, select: false, immutable: false },
  approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
  approvedAt: { type: Date },
  rejectedBy: { type: Schema.Types.ObjectId, ref: "User" },
  rejectedAt: { type: Date },
  rejectionReason: { type: String, trim: true },
  reviewHistory: { type: [restaurantReviewSchema], default: [] },
  contactPhone: { type: String, trim: true },
  contactEmail: { type: String, lowercase: true, trim: true },
  cuisineCategory: { type: String, trim: true },
  operatingHours: { type: String, trim: true },
  operatingSchedule: { type: operatingScheduleSchema },
  menuCategories: { type: [String], default: [] },
  isAvailable: { type: Boolean, default: true },
  deliveryCoverageKm: { type: Number, default: 5, min: 0.5, max: 100 },
  deliveryArea: { type: String, trim: true, maxlength: 200, default: "" },
  defaultPrepMinutes: { type: Number, default: 25, min: 5, max: 180 },
  locationUpdatedAt: { type: Date, default: null },
  locationUpdatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  branches: { type: [restaurantBranchSchema], default: [] },
  suggestedSettings: { type: suggestedRestaurantSettingsSchema, default: undefined },
  galleryImages: { type: [restaurantDocumentSchema], default: [] },
  logo: { type: restaurantDocumentSchema },
  coverImage: { type: restaurantDocumentSchema },
  businessRegistrationDocument: { type: restaurantDocumentSchema },
  ownerIdentityDocument: { type: restaurantDocumentSchema },
  additionalDocument: { type: restaurantDocumentSchema }
}, { timestamps: true });

restaurantSchema.index({ status: 1 });
restaurantSchema.index({ status: 1, createdAt: -1 });
restaurantSchema.index({ status: 1, isAvailable: 1, cuisineCategory: 1 });
restaurantSchema.index({ ownerId: 1, status: 1 });
restaurantSchema.index({ location: "2dsphere" });
restaurantSchema.index({ "branches.location": "2dsphere" });
restaurantSchema.index(
  { name: "text", description: "text", cuisineCategory: "text", address: "text" },
  { name: "restaurant_search_text" }
);

export const Restaurant = model("Restaurant", restaurantSchema);
