import mongoose from "mongoose";
import { logger } from "../utils/logger";
import { Notification, type NotificationType } from "../models/Notification";
import type { UserRole } from "../types/auth";
import { RiderError } from "../utils/riderErrors";
import { emitNotificationCreated } from "./notificationSocket";

export interface NotificationInput {
  recipientId: mongoose.Types.ObjectId | string;
  recipientRole: UserRole;
  type: NotificationType;
  title: string;
  message: string;
  relatedEntityType: "ORDER" | "DELIVERY" | "RESTAURANT" | "RIDER" | "PAYMENT" | "SUPPORT_TICKET" | "SYSTEM";
  relatedEntityId?: mongoose.Types.ObjectId | string | null;
  relatedOrderId?: mongoose.Types.ObjectId | string | null;
  link: string;
  dedupeKey: string;
  metadata?: Record<string, string | number | boolean | null>;
}

const PAGE_LIMIT = 50;

function dto(record: any) {
  return {
    id: record._id.toString(),
    type: record.type,
    title: record.title,
    message: record.message,
    relatedEntityType: record.relatedEntityType,
    relatedEntityId: record.relatedEntityId?.toString() ?? null,
    relatedOrderId: record.relatedOrderId?.toString() ?? null,
    link: record.link,
    metadata: record.metadata ?? {},
    isRead: record.isRead,
    readAt: record.readAt ?? null,
    createdAt: record.createdAt
  };
}

export async function createNotification(input: NotificationInput) {
  if (!input.dedupeKey || input.dedupeKey.length > 180) throw new Error("Notification dedupe key is invalid.");
  let created = false;
  let record;
  try {
    const { relatedEntityId, relatedOrderId, ...rest } = input;
    record = await Notification.create({
      ...rest,
      recipientRole: rest.recipientRole as "CUSTOMER" | "RESTAURANT" | "RESTAURANT_OWNER" | "ADMIN" | "SUPER_ADMIN" | "RIDER",
      recipientId: new mongoose.Types.ObjectId(input.recipientId),
      ...(relatedEntityId ? { relatedEntityId: new mongoose.Types.ObjectId(relatedEntityId) } : {}),
      ...(relatedOrderId ? { relatedOrderId: new mongoose.Types.ObjectId(relatedOrderId) } : {}),
      metadata: input.metadata ?? {},
      createdAt: new Date()
    });
    created = true;
  } catch (error) {
    if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
    record = await Notification.findOne({ recipientId: input.recipientId, dedupeKey: input.dedupeKey });
    if (!record) throw error;
  }
  const result = dto(record);
  if (created) emitNotificationCreated(input.recipientId.toString(), result);
  return result;
}

export async function createNotifications(inputs: NotificationInput[]): Promise<void> {
  await Promise.all(inputs.map((input) => createNotification(input)));
}

function parsePage(value: unknown, fallback: number, field: string, maximum: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be a positive whole number.`, [field]);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > maximum) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be between 1 and ${maximum}.`, [field]);
  }
  return number;
}

export async function listNotifications(recipientId: string, query: Record<string, unknown>) {
  const unsupported = Object.keys(query).filter((key) => !["page", "limit", "read"].includes(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Query contains unsupported parameters.", unsupported);
  const page = parsePage(query.page, 1, "page", 100_000);
  const limit = parsePage(query.limit, 20, "limit", PAGE_LIMIT);
  let readFilter: boolean | undefined;
  if (query.read !== undefined) {
    if (query.read !== "true" && query.read !== "false") throw new RiderError(400, "VALIDATION_ERROR", "read must be true or false.", ["read"]);
    readFilter = query.read === "true";
  }
  const filter = { recipientId: new mongoose.Types.ObjectId(recipientId), ...(readFilter === undefined ? {} : { isRead: readFilter }) };
  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ recipientId, isRead: false })
  ]);
  return {
    notifications: notifications.map(dto),
    unreadCount,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1
    }
  };
}

export async function markNotificationRead(recipientId: string, notificationId: string) {
  if (!mongoose.Types.ObjectId.isValid(notificationId)) throw new RiderError(400, "VALIDATION_ERROR", "Notification ID is invalid.", ["notificationId"]);
  let record = await Notification.findOneAndUpdate(
    { _id: notificationId, recipientId, isRead: false },
    { $set: { isRead: true, readAt: new Date() } },
    { new: true }
  ).lean();
  if (!record) record = await Notification.findOne({ _id: notificationId, recipientId }).lean();
  if (!record) throw new RiderError(404, "NOT_FOUND", "Notification was not found.");
  const unreadCount = await Notification.countDocuments({ recipientId, isRead: false });
  return { notification: dto(record), unreadCount };
}

export async function markAllNotificationsRead(recipientId: string) {
  const readAt = new Date();
  const result = await Notification.updateMany(
    { recipientId, isRead: false },
    { $set: { isRead: true, readAt } }
  );
  return { markedCount: result.modifiedCount, unreadCount: 0, readAt };
}

export async function emitNotificationFailure(_context: string, error: unknown): Promise<void> {
  logger.error("notification.delivery_failed", {
    errorName: error instanceof Error ? error.name : "UnknownError"
  });
}

