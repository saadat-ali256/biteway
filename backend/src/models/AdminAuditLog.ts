import { Schema, model } from "mongoose";

const adminAuditLogSchema = new Schema({
  administratorId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  action: {
    type: String,
    required: true,
    enum: [
      "RIDER_APPROVE", "RIDER_REJECT", "RIDER_SUSPEND", "RIDER_REACTIVATE", "RIDER_DOCUMENT_VIEW",
      "CUSTOMER_SUSPEND", "CUSTOMER_REACTIVATE", "ORDER_CANCEL", "REFUND_APPROVE", "REFUND_REJECT",
      "RESTAURANT_APPROVE", "RESTAURANT_REJECT", "RESTAURANT_SUSPEND", "RESTAURANT_REACTIVATE", "RESTAURANT_LOCATION_UPDATE", "RESTAURANT_CATALOG_PREVIEW_TOGGLE",
      "RESTAURANT_PAYOUT_APPROVE", "RESTAURANT_PAYOUT_REJECT",
      "RESTAURANT_PAYOUT_APPROVED", "RESTAURANT_PAYOUT_PROCESSING", "RESTAURANT_PAYOUT_PAID", "RESTAURANT_PAYOUT_REJECTED", "RESTAURANT_PAYOUT_FAILED",
      "RIDER_PAYOUT_APPROVED", "RIDER_PAYOUT_PROCESSING", "RIDER_PAYOUT_PAID", "RIDER_PAYOUT_REJECTED", "RIDER_PAYOUT_FAILED",
      "ADMIN_USER_CREATE", "ADMIN_USER_UPDATE",
      "COUPON_CREATE", "COUPON_ACTIVATE", "COUPON_DEACTIVATE", "PROMOTIONAL_DEAL_UPDATE",
      "REVIEW_HIDE", "REVIEW_SHOW", "SUPPORT_TICKET_RESOLVE", "SUPPORT_TICKET_REPLY",
      "INFRASTRUCTURE_UPDATE", "ANNOUNCEMENT_UPDATE", "PLATFORM_SETTINGS_UPDATE",
      "CUSTOMIZATION_GROUP_UPDATE", "CUSTOMIZATION_OPTION_UPDATE"
    ]
  },
  entityType: {
    type: String,
    required: true,
    enum: [
      "RIDER_PROFILE", "RIDER_DOCUMENT", "CUSTOMER", "ORDER", "REFUND_REQUEST", "RESTAURANT",
      "RESTAURANT_PAYOUT_REQUEST", "RIDER_PAYOUT_REQUEST", "USER", "COUPON", "PROMOTIONAL_DEAL", "REVIEW", "SUPPORT_TICKET", "SITE_SETTINGS",
      "CUSTOMIZATION_GROUP"
    ]
  },
  entityId: { type: String, required: true, index: true },
  at: { type: Date, required: true, default: Date.now, index: true },
  reason: { type: String, trim: true },
  metadata: { type: Schema.Types.Mixed, default: {} }
}, { timestamps: false });

adminAuditLogSchema.index({ administratorId: 1, at: -1 });
adminAuditLogSchema.index({ entityType: 1, entityId: 1, at: -1 });

export const AdminAuditLog = model("AdminAuditLog", adminAuditLogSchema);
