import { Schema, model } from "mongoose";
import type { UserRole } from "../types/auth";

export const NOTIFICATION_TYPES = [
  "ORDER_PLACED",
  "ORDER_STATUS",
  "ORDER_CANCELLED",
  "RIDER_ASSIGNMENT",
  "DELIVERY_STATUS",
  "PAYMENT_CONFIRMED",
  "PAYMENT_FAILED",
  "CASH_RETURN_CONFIRMED",
  "RESTAURANT_REVIEW",
  "RIDER_REVIEW",
  "OPERATIONAL_ALERT",
  "CHAT_MESSAGE",
  "LOYALTY_REWARD",
  "REFERRAL_REWARD",
  "MARKETING_PREFERENCE",
  "ABANDONED_CART",
  "SUPPORT_TICKET"
] as const;

export type NotificationType = typeof NOTIFICATION_TYPES[number];

const notificationSchema = new Schema({
  recipientId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  recipientRole: { type: String, enum: ["CUSTOMER", "RESTAURANT", "RESTAURANT_OWNER", "RIDER", "ADMIN", "SUPER_ADMIN"], required: true, immutable: true },
  type: { type: String, enum: NOTIFICATION_TYPES, required: true, immutable: true },
  title: { type: String, required: true, trim: true, maxlength: 120, immutable: true },
  message: { type: String, required: true, trim: true, maxlength: 500, immutable: true },
  relatedEntityType: { type: String, enum: ["ORDER", "DELIVERY", "RESTAURANT", "RIDER", "PAYMENT", "SUPPORT_TICKET", "SYSTEM"], required: true, immutable: true },
  relatedEntityId: { type: Schema.Types.ObjectId, default: null, immutable: true },
  relatedOrderId: { type: Schema.Types.ObjectId, ref: "Order", default: null, immutable: true },
  link: { type: String, required: true, trim: true, maxlength: 300, immutable: true },
  metadata: { type: Schema.Types.Mixed, default: {}, immutable: true },
  dedupeKey: { type: String, required: true, trim: true, maxlength: 180, immutable: true },
  isRead: { type: Boolean, default: false, required: true },
  readAt: { type: Date, default: null },
  createdAt: { type: Date, required: true, default: Date.now, immutable: true }
}, { timestamps: false, minimize: false });

notificationSchema.index({ recipientId: 1, createdAt: -1, _id: -1 }, { name: "notification_recipient_created" });
notificationSchema.index({ recipientId: 1, isRead: 1, createdAt: -1 }, { name: "notification_recipient_unread" });
notificationSchema.index({ recipientId: 1, dedupeKey: 1 }, { unique: true, name: "notification_recipient_dedupe" });
notificationSchema.index({ relatedEntityType: 1, relatedEntityId: 1, createdAt: -1 }, { name: "notification_related_entity" });
notificationSchema.index({ relatedOrderId: 1, createdAt: -1 }, { name: "notification_related_order" });

notificationSchema.pre("validate", function validateRole() {
  if (!this.recipientRole) return;
  const allowedRoles: readonly UserRole[] = ["CUSTOMER", "RESTAURANT", "RESTAURANT_OWNER", "RIDER", "ADMIN", "SUPER_ADMIN"];
  if (!allowedRoles.includes(this.recipientRole as UserRole)) this.invalidate("recipientRole", "Notification recipient role is invalid.");
  if (this.link && (!this.link.startsWith("/") || this.link.startsWith("//"))) {
    this.invalidate("link", "Notification links must be relative application paths.");
  }
});

notificationSchema.pre("save", function protectNotificationContent() {
  if (this.isNew) return;
  const changed = this.modifiedPaths().filter((path) => path !== "isRead" && path !== "readAt");
  if (changed.length) throw new Error("Notification content is immutable.");
});

for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace"] as const) {
  notificationSchema.pre(operation, function protectQueryUpdate() {
    const update = this.getUpdate() as Record<string, unknown> | null;
    if (!update) return;
    const allowed = new Set(["isRead", "readAt"]);
    const paths = Object.entries(update).flatMap(([operator, value]) => {
      if (operator.startsWith("$") && typeof value === "object" && value !== null && !Array.isArray(value)) {
        return Object.keys(value);
      }
      return [operator];
    });
    if (paths.some((path) => !allowed.has(path))) throw new Error("Notification content is immutable.");
  });
}

for (const operation of ["deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  notificationSchema.pre(operation, function preventDeletion() {
    throw new Error("Notifications cannot be deleted.");
  });
}

notificationSchema.pre("deleteOne", { document: true, query: false }, function preventDocumentDeletion() {
  throw new Error("Notifications cannot be deleted.");
});

export const Notification = model("Notification", notificationSchema);
