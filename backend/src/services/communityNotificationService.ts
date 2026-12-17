import mongoose from "mongoose";
import { CommunityNotification, type CommunityNotificationType } from "../models/CommunityNotification";
import { CommunityAnnouncement } from "../models/CommunityAnnouncement";
import { CommunityProfile } from "../models/CommunityProfile";
import { emitCommunityNotificationCreated } from "./notificationSocket";
import { CommunityError } from "../utils/communityErrors";
import { logger } from "../utils/logger";

export interface CreateCommunityNotificationInput {
  recipientId: string;
  actorId?: string | null;
  actorProfileId?: string | null;
  type: CommunityNotificationType;
  title: string;
  message: string;
  postId?: string | null;
  commentId?: string | null;
  announcementId?: string | null;
  link: string;
}

function safeLink(link: string): string {
  return link.startsWith("/") && !link.startsWith("//") ? link : "/community";
}

function dto(record: any, actorProfile?: any) {
  return {
    id: record._id.toString(),
    type: record.type,
    title: record.title,
    message: record.message,
    postId: record.postId?.toString() ?? null,
    commentId: record.commentId?.toString() ?? null,
    announcementId: record.announcementId?.toString() ?? null,
    link: record.link,
    isRead: Boolean(record.isRead),
    readAt: record.readAt ?? null,
    deliveryStatus: record.deliveryStatus,
    createdAt: record.createdAt,
    actor: actorProfile
      ? {
          id: actorProfile._id.toString(),
          displayName: actorProfile.displayName,
          username: actorProfile.username,
          avatarUrl: actorProfile.avatarUrl ?? null,
          communityRole: actorProfile.communityRole
        }
      : null
  };
}

export async function createCommunityNotification(input: CreateCommunityNotificationInput): Promise<void> {
  if (input.actorId && input.recipientId === input.actorId && input.type !== "MODERATION" && input.type !== "ANNOUNCEMENT") {
    return;
  }

  try {
    const doc = await CommunityNotification.create({
      recipientId: new mongoose.Types.ObjectId(input.recipientId),
      actorId: input.actorId ? new mongoose.Types.ObjectId(input.actorId) : null,
      actorProfileId: input.actorProfileId ? new mongoose.Types.ObjectId(input.actorProfileId) : null,
      type: input.type,
      title: input.title.slice(0, 120),
      message: input.message.slice(0, 500),
      postId: input.postId ? new mongoose.Types.ObjectId(input.postId) : null,
      commentId: input.commentId ? new mongoose.Types.ObjectId(input.commentId) : null,
      announcementId: input.announcementId ? new mongoose.Types.ObjectId(input.announcementId) : null,
      link: safeLink(input.link),
      isRead: false,
      deliveryStatus: "DELIVERED",
      createdAt: new Date()
    });

    const actorProfile = input.actorProfileId
      ? await CommunityProfile.findById(input.actorProfileId)
          .select("displayName username avatarUrl communityRole")
          .lean()
      : null;

    emitCommunityNotificationCreated(input.recipientId, dto(doc, actorProfile));
  } catch (error) {
    logger.error("community_notification.create_failed", {
      type: input.type,
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    try {
      await CommunityNotification.create({
        recipientId: new mongoose.Types.ObjectId(input.recipientId),
        type: input.type,
        title: input.title.slice(0, 120),
        message: input.message.slice(0, 500),
        link: safeLink(input.link),
        isRead: false,
        deliveryStatus: "FAILED",
        failureReason: error instanceof Error ? error.message.slice(0, 280) : "Notification delivery failed.",
        createdAt: new Date()
      });
    } catch {
      // ignore fallback failure
    }
  }
}

export async function listMyCommunityNotifications(
  userId: string,
  query: { page?: unknown; limit?: unknown; unreadOnly?: unknown }
) {
  const page = Math.max(1, Math.min(1000, Number(query.page) || 1));
  const limit = Math.max(1, Math.min(50, Number(query.limit) || 20));
  const unreadOnly = query.unreadOnly === "true" || query.unreadOnly === true;

  const filter: Record<string, unknown> = {
    recipientId: new mongoose.Types.ObjectId(userId),
    deliveryStatus: "DELIVERED"
  };
  if (unreadOnly) filter.isRead = false;

  const [records, total, unreadCount] = await Promise.all([
    CommunityNotification.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CommunityNotification.countDocuments(filter),
    CommunityNotification.countDocuments({
      recipientId: new mongoose.Types.ObjectId(userId),
      deliveryStatus: "DELIVERED",
      isRead: false
    })
  ]);

  const actorProfileIds = [
    ...new Set(
      records
        .map((r) => r.actorProfileId?.toString())
        .filter((id): id is string => Boolean(id))
    )
  ];
  const actorProfiles = actorProfileIds.length > 0
    ? await CommunityProfile.find({ _id: { $in: actorProfileIds } })
        .select("displayName username avatarUrl communityRole")
        .lean()
    : [];
  const actorMap = new Map(actorProfiles.map((p) => [p._id.toString(), p]));

  return {
    notifications: records.map((r) => dto(r, r.actorProfileId ? actorMap.get(r.actorProfileId.toString()) : null)),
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

export async function getMyUnreadCommunityNotificationCount(userId: string): Promise<number> {
  return CommunityNotification.countDocuments({
    recipientId: new mongoose.Types.ObjectId(userId),
    deliveryStatus: "DELIVERED",
    isRead: false
  });
}

export async function markCommunityNotificationRead(userId: string, notificationId: string) {
  if (!mongoose.Types.ObjectId.isValid(notificationId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Notification ID is invalid.", ["notificationId"]);
  }

  let record = await CommunityNotification.findOneAndUpdate(
    { _id: notificationId, recipientId: userId, isRead: false },
    { $set: { isRead: true, readAt: new Date() } },
    { new: true }
  ).lean();

  if (!record) {
    record = await CommunityNotification.findOne({ _id: notificationId, recipientId: userId }).lean();
  }
  if (!record) {
    throw new CommunityError(404, "NOT_FOUND", "Notification was not found.");
  }

  const unreadCount = await getMyUnreadCommunityNotificationCount(userId);
  return { notification: dto(record), unreadCount };
}

export async function markAllCommunityNotificationsRead(userId: string) {
  const readAt = new Date();
  const result = await CommunityNotification.updateMany(
    { recipientId: userId, isRead: false },
    { $set: { isRead: true, readAt } }
  );
  return { markedCount: result.modifiedCount, unreadCount: 0, readAt };
}

export async function listVisibleAnnouncements(limit = 5) {
  const items = await CommunityAnnouncement.find({ isVisible: true })
    .sort({ createdAt: -1 })
    .limit(limit)
    .select("title message targetRoles createdAt")
    .lean();
  return items.map((item) => ({
    id: item._id.toString(),
    title: item.title,
    message: item.message,
    targetRoles: item.targetRoles,
    createdAt: item.createdAt
  }));
}
