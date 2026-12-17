import { Schema, model } from "mongoose";

const communityAuditLogSchema = new Schema({
  adminId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true, index: true },
  adminName: { type: String, required: true, trim: true, maxlength: 120, immutable: true },
  adminEmail: { type: String, required: true, trim: true, maxlength: 160, immutable: true },
  adminRole: { type: String, required: true, trim: true, maxlength: 40, immutable: true },
  action: { type: String, required: true, trim: true, maxlength: 100, immutable: true, index: true },
  targetType: { type: String, required: true, trim: true, maxlength: 60, immutable: true, index: true },
  targetId: { type: String, required: true, trim: true, maxlength: 120, immutable: true, index: true },
  targetUserId: { type: String, default: null, immutable: true },
  previousValue: { type: Schema.Types.Mixed, default: null, immutable: true },
  updatedValue: { type: Schema.Types.Mixed, default: null, immutable: true },
  reason: { type: String, trim: true, maxlength: 500, default: "", immutable: true },
  status: { type: String, enum: ["SUCCESS", "FAILED"], default: "SUCCESS", required: true, immutable: true },
  createdAt: { type: Date, default: Date.now, required: true, immutable: true, index: true }
}, { timestamps: false, minimize: false });

communityAuditLogSchema.index({ createdAt: -1 });
communityAuditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
communityAuditLogSchema.index({ adminId: 1, createdAt: -1 });

communityAuditLogSchema.pre("save", function protectAuditLog() {
  if (!this.isNew) {
    throw new Error("Community audit logs are immutable.");
  }
});

for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  communityAuditLogSchema.pre(op, function preventModification() {
    throw new Error("Community audit logs are immutable and cannot be modified or deleted.");
  });
}

communityAuditLogSchema.pre("deleteOne", { document: true, query: false }, function preventDocDeletion() {
  throw new Error("Community audit logs cannot be deleted.");
});

export const CommunityAuditLog = model("CommunityAuditLog", communityAuditLogSchema);
