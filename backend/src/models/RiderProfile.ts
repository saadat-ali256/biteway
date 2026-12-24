import { Schema, model } from "mongoose";

const riderDocumentSchema = new Schema({
  documentId: { type: String, required: true },
  kind: { type: String, enum: ["CNIC_FRONT", "CNIC_BACK", "LICENSE", "VEHICLE_REGISTRATION", "PROFILE_PHOTO", "INSURANCE"], required: true },
  storagePath: { type: String, required: true, select: false },
  originalName: { type: String, required: true },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true, min: 0 },
  uploadedAt: { type: Date, required: true }
}, { _id: false });

const riderReviewSchema = new Schema({
  action: { type: String, enum: ["APPROVED", "REJECTED", "SUSPENDED", "REACTIVATED"], required: true },
  administratorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  at: { type: Date, required: true },
  reason: { type: String, trim: true },
  notes: { type: String, trim: true }
}, { _id: false });

const riderLocationSchema = new Schema({
  type: { type: String, enum: ["Point"], default: "Point", required: true },
  coordinates: { type: [Number], required: true, validate: { validator: (value: number[]) => value.length === 2 } },
  accuracy: { type: Number, min: 0 },
  heading: { type: Number, min: 0, max: 360 },
  speed: { type: Number, min: 0 },
  recordedAt: { type: Date },
  updatedAt: { type: Date, required: true }
}, { _id: false });

const riderProfileSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  phone: { type: String, required: true, trim: true },
  address: { type: String, trim: true },
  dateOfBirth: { type: Date },
  profilePhoto: { type: riderDocumentSchema },
  cnicNumber: { type: String, trim: true, select: false },
  cnicMasked: { type: String, trim: true },
  cnicFront: { type: riderDocumentSchema },
  cnicBack: { type: riderDocumentSchema },
  drivingLicenseNumber: { type: String, trim: true, select: false },
  licenseMasked: { type: String, trim: true },
  drivingLicenseImage: { type: riderDocumentSchema },
  licenseExpiryDate: { type: Date },
  vehicleType: { type: String, trim: true },
  vehicleMake: { type: String, trim: true },
  vehicleModel: { type: String, trim: true },
  vehicleMakeModel: { type: String, trim: true },
  vehicleRegistrationNumber: { type: String, trim: true, select: false },
  vehicleRegistrationMasked: { type: String, trim: true },
  vehicleRegistrationDocument: { type: riderDocumentSchema },
  vehicleColor: { type: String, trim: true },
  insuranceDocument: { type: riderDocumentSchema },
  status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED", "SUSPENDED"], default: "PENDING", required: true },
  availabilityStatus: { type: String, enum: ["OFFLINE", "ONLINE", "BUSY"], default: "OFFLINE", required: true },
  availabilityUpdatedAt: { type: Date },
  availabilityLocationSharingEnabled: { type: Boolean, default: false },
  availabilityLocationConsentAt: { type: Date, default: null },
  availabilityLocation: { type: riderLocationSchema, default: undefined, select: false },
  // Retained only for the staged migration and rollback window; new code must use availabilityLocation or Delivery.riderLocation.
  locationSharingEnabled: { type: Boolean, default: false },
  locationSharingConsentAt: { type: Date, default: null },
  currentLocation: { type: riderLocationSchema, default: undefined, select: false },
  lastOnlineAt: { type: Date },
  lastOfflineAt: { type: Date },
  cashLedgerLockId: { type: String, select: false },
  cashLedgerLockUntil: { type: Date, select: false },
  reviewedBy: { type: Schema.Types.ObjectId, ref: "User" },
  reviewDate: { type: Date },
  rejectionReason: { type: String, trim: true },
  verificationNotes: { type: String, trim: true },
  reviewHistory: { type: [riderReviewSchema], default: [] }
}, { timestamps: true });

riderProfileSchema.index({ status: 1, createdAt: -1 });
riderProfileSchema.index({ availabilityStatus: 1, availabilityUpdatedAt: -1 });
riderProfileSchema.index({ currentLocation: "2dsphere" });
riderProfileSchema.index({ name: "text", email: "text", phone: "text" });

export const RiderProfile = model("RiderProfile", riderProfileSchema);
