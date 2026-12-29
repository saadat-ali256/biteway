import mongoose from "mongoose";
import { AdminAuditLog } from "../models/AdminAuditLog";
import {
  CHAT_CHANNEL_TYPES,
  ChatConversation,
  type ChatChannelType
} from "../models/ChatConversation";
import { ChatMessage } from "../models/ChatMessage";
import { CHAT_REPORT_REASONS, CHAT_REPORT_STATUSES, ChatReport } from "../models/ChatReport";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import {
  deleteChatAttachment,
  readChatAttachment,
  storeChatAttachment
} from "../utils/chatAttachmentStorage";
import { AuthError } from "../utils/authErrors";
import {
  assertValidObjectId,
  escapeRegex,
  hasSuspiciousNoSqlOperators,
  parsePagination,
  sanitizePlainText
} from "../utils/inputSanitizer";
import { hasPermission } from "../utils/permissions";
import type { UserRole } from "../types/auth";
import { RiderError } from "../utils/riderErrors";
import { createNotification } from "./notificationService";
import { filterSupportChatParticipantIds, isSupportModerator, SUPPORT_CHANNELS } from "./chatAuthorization";
import {
  emitChatConversationUpdated,
  emitChatMessageNew,
  emitChatReceipt,
  getChatUserLastSeen,
  isChatUserOnline
} from "./notificationSocket";
import { getPlatformFeatureFlags } from "./platformFeatureService";
import { generateGroundedAiReply } from "./supportService";

const AI_SUPPORT_CHANNELS = new Set(["CUSTOMER_SUPPORT", "RESTAURANT_SUPPORT", "RIDER_SUPPORT"]);
const ORDER_CHAT_CHANNELS = ["CUSTOMER_RESTAURANT", "CUSTOMER_RIDER", "RIDER_RESTAURANT"] as const;
const TERMINAL_ORDER_STATUSES = new Set(["CANCELLED", "COMPLETED", "DELIVERED"]);
const TERMINAL_DELIVERY_STATUSES = new Set(["CANCELLED", "DELIVERED", "FAILED"]);

async function closeOrderChatIfEnded(conversation: {
  channelType: string;
  orderId?: mongoose.Types.ObjectId | null;
}): Promise<boolean> {
  if (
    !conversation.orderId ||
    !ORDER_CHAT_CHANNELS.includes(conversation.channelType as (typeof ORDER_CHAT_CHANNELS)[number])
  ) {
    return false;
  }

  const [order, delivery] = await Promise.all([
    Order.findById(conversation.orderId).select("status").lean(),
    Delivery.findOne({ orderId: conversation.orderId }).select("deliveryStatus").lean()
  ]);
  if (
    order &&
    !TERMINAL_ORDER_STATUSES.has(order.status) &&
    (!delivery || !TERMINAL_DELIVERY_STATUSES.has(delivery.deliveryStatus))
  ) {
    return false;
  }

  await closeOrderChatsOnDelivery(conversation.orderId.toString());
  return true;
}

function isSupportUserRole(role: string): role is UserRole {
  return role === "CUSTOMER" || role === "RESTAURANT_OWNER" || role === "RESTAURANT" || role === "RIDER";
}

async function assertLiveChatEnabled(): Promise<void> {
  const flags = await getPlatformFeatureFlags();
  if (!flags.liveChatEnabled) {
    throw new RiderError(503, "MAINTENANCE_MODE", "Live chat is currently paused by the administrator.");
  }
}

async function getActiveSupportAdminFallback(): Promise<{ _id: mongoose.Types.ObjectId; role: string; name: string }> {
  const superAdmin = await User.findOne({ role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true })
    .select("_id role name customPermissions")
    .lean();
  if (superAdmin && hasPermission(superAdmin.role as UserRole, "support.manage", superAdmin.customPermissions ?? undefined)) {
    return superAdmin;
  }
  const admins = await User.find({ role: "ADMIN", status: "ACTIVE", emailVerified: true })
    .select("_id role name customPermissions")
    .lean();
  const admin = admins.find((candidate) =>
    hasPermission(candidate.role as UserRole, "support.manage", candidate.customPermissions ?? undefined)
  );
  if (!admin) throw new RiderError(503, "MAINTENANCE_MODE", "Support team is temporarily unavailable.");
  return admin;
}

function participantListDto(conv: any, viewerUserId: string) {
  return (conv.participants ?? []).map((p: any) => {
    const uid = p.userId.toString();
    return {
      userId: uid,
      role: p.role,
      displayName: p.displayName,
      isSelf: uid === viewerUserId,
      online: isChatUserOnline(uid),
      lastSeenAt: isChatUserOnline(uid) ? null : getChatUserLastSeen(uid),
      lastReadAt: p.lastReadAt ?? null,
      lastDeliveredAt: p.lastDeliveredAt ?? null
    };
  });
}

function buildConversationDto(conv: any, viewerUserId: string, unreadCount: number) {
  return {
    id: conv._id.toString(),
    channelType: conv.channelType,
    status: conv.status,
    subject: conv.subject ?? "",
    supportCategory: conv.supportCategory ?? "GENERAL",
    orderId: conv.orderId ? conv.orderId.toString() : null,
    orderReference: conv.orderId ? conv.orderId.toString().slice(-8).toUpperCase() : null,
    deliveryId: conv.deliveryId ? conv.deliveryId.toString() : null,
    restaurantId: conv.restaurantId ? conv.restaurantId.toString() : null,
    assignedAdminId: conv.assignedAdminId ? conv.assignedAdminId.toString() : null,
    participants: participantListDto(conv, viewerUserId),
    lastMessageText: conv.lastMessageText ?? "",
    lastMessageSenderId: conv.lastMessageSenderId ? conv.lastMessageSenderId.toString() : null,
    lastMessageAt: conv.lastMessageAt ?? conv.updatedAt,
    unreadCount,
    reportsCount: conv.reportsCount ?? 0,
    closedAt: conv.closedAt ?? null,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt
  };
}

async function serializeConversations(convs: any[], viewerUserId: string) {
  if (!convs.length) return [];
  const viewerObjId = new mongoose.Types.ObjectId(viewerUserId);
  const convIds = convs.map((c) => c._id);
  const unreadRows = await ChatMessage.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
    {
      $match: {
        conversationId: { $in: convIds },
        senderId: { $ne: viewerObjId },
        isHiddenByModeration: false,
        "readBy.userId": { $ne: viewerObjId }
      }
    },
    { $group: { _id: "$conversationId", count: { $sum: 1 } } }
  ]);
  const unreadMap = new Map(unreadRows.map((row) => [row._id.toString(), row.count]));
  return convs.map((conv) => buildConversationDto(conv, viewerUserId, unreadMap.get(conv._id.toString()) ?? 0));
}

async function serializeConversation(conv: any, viewerUserId: string) {
  const viewerObjId = new mongoose.Types.ObjectId(viewerUserId);
  const unreadCount = await ChatMessage.countDocuments({
    conversationId: conv._id,
    senderId: { $ne: viewerObjId },
    isHiddenByModeration: false,
    "readBy.userId": { $ne: viewerObjId }
  });

  return buildConversationDto(conv, viewerUserId, unreadCount);
}

function serializeMessage(msg: any, conversationId: string) {
  const hidden = Boolean(msg.isHiddenByModeration);
  return {
    id: msg._id.toString(),
    conversationId,
    senderId: msg.senderId.toString(),
    senderRole: msg.senderRole,
    senderName: msg.senderName,
    clientMessageId: msg.clientMessageId ?? null,
    body: hidden ? "[Message hidden by moderation]" : msg.body ?? "",
    attachment:
      !hidden && msg.attachment
        ? {
            attachmentId: msg.attachment.attachmentId,
            originalName: msg.attachment.originalName,
            mimeType: msg.attachment.mimeType,
            size: msg.attachment.size,
            url: `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(msg._id.toString())}/attachment`
          }
        : null,
    deliveredTo: (msg.deliveredTo ?? []).map((r: any) => ({
      userId: r.userId.toString(),
      at: r.at
    })),
    readBy: (msg.readBy ?? []).map((r: any) => ({
      userId: r.userId.toString(),
      at: r.at
    })),
    isReported: Boolean(msg.isReported),
    isHiddenByModeration: hidden,
    createdAt: msg.createdAt
  };
}

async function assertCanAccessConversation(
  userId: string,
  userRole: string,
  conversationId: string,
  options: { allowModerationReportView?: boolean } = {}
) {
  assertValidObjectId(conversationId, "conversationId");
  const conv = await ChatConversation.findById(conversationId);
  if (!conv) {
    throw new RiderError(404, "NOT_FOUND", "Conversation was not found.");
  }

  const isParticipant = conv.participantUserIds.some((id) => id.toString() === userId);
  const moderator = await isSupportModerator(userId, userRole);
  if (conv.status === "CLOSED" && !moderator) {
    throw new RiderError(404, "NOT_FOUND", "Conversation was not found.");
  }
  if (isParticipant) {
    if (
      SUPPORT_CHANNELS.has(conv.channelType) &&
      (userRole === "SUPER_ADMIN" || userRole === "ADMIN") &&
      !moderator
    ) {
      throw new RiderError(403, "FORBIDDEN", "You do not have access to this conversation.");
    }
    return { conv, isParticipant: true, isModerator: false };
  }

  if (moderator) {
    if (SUPPORT_CHANNELS.has(conv.channelType)) {
      return { conv, isParticipant: false, isModerator: true };
    }
    if (options.allowModerationReportView && conv.reportsCount > 0) {
      return { conv, isParticipant: false, isModerator: true };
    }
  }

  throw new RiderError(403, "FORBIDDEN", "You do not have access to this conversation.");
}

export async function createOrOpenConversation(
  actorUserId: string,
  actorRole: string,
  rawInput: unknown
) {
  await assertLiveChatEnabled();
  if (typeof rawInput !== "object" || rawInput === null || Array.isArray(rawInput)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  if (hasSuspiciousNoSqlOperators(rawInput)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains invalid fields.");
  }

  const body = rawInput as Record<string, unknown>;
  const channelType = typeof body.channelType === "string" ? (body.channelType.trim() as ChatChannelType) : null;
  if (!channelType || !CHAT_CHANNEL_TYPES.includes(channelType)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Invalid chat channelType.", ["channelType"]);
  }

  const subject = sanitizePlainText(typeof body.subject === "string" ? body.subject : "", 160);
  const supportCategory =
    typeof body.supportCategory === "string" &&
    ["ORDER", "PAYMENT", "REFUND", "DELIVERY", "ACCOUNT", "GENERAL"].includes(body.supportCategory)
      ? (body.supportCategory as "ORDER" | "PAYMENT" | "REFUND" | "DELIVERY" | "ACCOUNT" | "GENERAL")
      : "GENERAL";

  const orderIdRaw = typeof body.orderId === "string" ? body.orderId.trim() : "";
  const deliveryIdRaw = typeof body.deliveryId === "string" ? body.deliveryId.trim() : "";
  const restaurantIdRaw = typeof body.restaurantId === "string" ? body.restaurantId.trim() : "";
  const targetUserIdRaw = typeof body.targetUserId === "string" ? body.targetUserId.trim() : "";

  const actor = await User.findById(actorUserId).select("_id name role status emailVerified").lean();
  if (!actor || actor.status !== "ACTIVE" || !actor.emailVerified) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "An active verified user account is required.");
  }

  let uniqueKey: string | undefined;
  let orderId: mongoose.Types.ObjectId | null = null;
  let deliveryId: mongoose.Types.ObjectId | null = null;
  let restaurantId: mongoose.Types.ObjectId | null = null;
  let assignedAdminId: mongoose.Types.ObjectId | null = null;
  const participants: Array<{ userId: mongoose.Types.ObjectId; role: string; displayName: string }> = [];

  if (channelType === "CUSTOMER_RESTAURANT") {
    let customerId = "";
    let restId = "";

    if (orderIdRaw) {
      assertValidObjectId(orderIdRaw, "orderId");
      const order = await Order.findById(orderIdRaw).select("_id customerId restaurantId").lean();
      if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
      orderId = order._id;
      customerId = order.customerId.toString();
      restId = order.restaurantId.toString();
    } else {
      if (actorRole === "CUSTOMER") {
        if (!restaurantIdRaw) throw new RiderError(400, "VALIDATION_ERROR", "restaurantId is required.", ["restaurantId"]);
        assertValidObjectId(restaurantIdRaw, "restaurantId");
        customerId = actorUserId;
        restId = restaurantIdRaw;
      } else if (actorRole === "RESTAURANT_OWNER" || actorRole === "RESTAURANT") {
        if (!targetUserIdRaw) throw new RiderError(400, "VALIDATION_ERROR", "targetUserId is required.", ["targetUserId"]);
        assertValidObjectId(targetUserIdRaw, "targetUserId");
        const owned = await Restaurant.findOne({ ownerId: actor._id, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id").lean();
        if (!owned) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
        restId = owned._id.toString();
        customerId = targetUserIdRaw;
        // Require a real order relationship before restaurant owner initiates chat with customer
        const hasOrder = await Order.exists({ customerId: new mongoose.Types.ObjectId(customerId), restaurantId: owned._id });
        if (!hasOrder) {
          throw new RiderError(403, "FORBIDDEN", "Restaurant can only message customers who have placed an order with them.");
        }
      } else {
        throw new RiderError(403, "FORBIDDEN", "Only customers or restaurant owners can start this chat.");
      }
    }

    const [customer, restaurant] = await Promise.all([
      User.findOne({ _id: customerId, role: "CUSTOMER", status: "ACTIVE" }).select("_id name role").lean(),
      Restaurant.findOne({ _id: restId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name ownerId").lean()
    ]);
    if (!customer || !restaurant) {
      throw new RiderError(404, "NOT_FOUND", "Customer or approved restaurant was not found.");
    }
    const owner = await User.findOne({ _id: restaurant.ownerId, status: "ACTIVE" }).select("_id name role").lean();
    if (!owner) throw new RiderError(404, "NOT_FOUND", "Restaurant owner account is unavailable.");

    if (actorUserId !== customer._id.toString() && actorUserId !== owner._id.toString()) {
      throw new RiderError(403, "FORBIDDEN", "You cannot initiate a chat for another customer or restaurant.");
    }

    restaurantId = restaurant._id;
    uniqueKey = orderId ? `CUSTOMER_RESTAURANT:ORDER:${orderId.toString()}` : `CUSTOMER_RESTAURANT:${customer._id.toString()}:${restaurant._id.toString()}`;
    participants.push(
      { userId: customer._id, role: "CUSTOMER", displayName: customer.name },
      { userId: owner._id, role: owner.role, displayName: restaurant.name }
    );
  } else if (channelType === "CUSTOMER_RIDER") {
    let resolvedOrderId = orderIdRaw;
    if (!resolvedOrderId && deliveryIdRaw) {
      assertValidObjectId(deliveryIdRaw, "deliveryId");
      const d = await Delivery.findById(deliveryIdRaw).select("orderId").lean();
      if (d) resolvedOrderId = d.orderId.toString();
    }
    if (!resolvedOrderId) {
      throw new RiderError(400, "VALIDATION_ERROR", "orderId is required for customer-rider chat.", ["orderId"]);
    }
    assertValidObjectId(resolvedOrderId, "orderId");
    const [order, delivery] = await Promise.all([
      Order.findById(resolvedOrderId).select("_id customerId restaurantId type").lean(),
      Delivery.findOne({ orderId: resolvedOrderId }).select("_id assignedRiderId assignmentStatus").lean()
    ]);
    if (!order || !delivery || !delivery.assignedRiderId) {
      throw new RiderError(403, "FORBIDDEN", "Chat is available only after a rider is assigned to this order.");
    }
    const [customer, riderProfile] = await Promise.all([
      User.findOne({ _id: order.customerId, status: "ACTIVE" }).select("_id name role").lean(),
      RiderProfile.findOne({ _id: delivery.assignedRiderId, status: "APPROVED" }).select("_id userId name").lean()
    ]);
    if (!customer || !riderProfile) {
      throw new RiderError(404, "NOT_FOUND", "Customer or assigned rider profile was not found.");
    }
    const riderUser = await User.findOne({ _id: riderProfile.userId, status: "ACTIVE" }).select("_id name role").lean();
    if (!riderUser) throw new RiderError(404, "NOT_FOUND", "Assigned rider user is unavailable.");

    if (actorUserId !== customer._id.toString() && actorUserId !== riderUser._id.toString()) {
      throw new RiderError(403, "FORBIDDEN", "Only the order's customer or currently assigned rider can access this chat.");
    }

    orderId = order._id;
    deliveryId = delivery._id;
    restaurantId = order.restaurantId;
    uniqueKey = `CUSTOMER_RIDER:${order._id.toString()}:${riderUser._id.toString()}`;
    participants.push(
      { userId: customer._id, role: "CUSTOMER", displayName: customer.name },
      { userId: riderUser._id, role: "RIDER", displayName: riderProfile.name || riderUser.name }
    );
  } else if (channelType === "RIDER_RESTAURANT") {
    let resolvedOrderId = orderIdRaw;
    if (!resolvedOrderId && deliveryIdRaw) {
      assertValidObjectId(deliveryIdRaw, "deliveryId");
      const d = await Delivery.findById(deliveryIdRaw).select("orderId").lean();
      if (d) resolvedOrderId = d.orderId.toString();
    }
    if (!resolvedOrderId) {
      throw new RiderError(400, "VALIDATION_ERROR", "orderId is required for rider-restaurant chat.", ["orderId"]);
    }
    assertValidObjectId(resolvedOrderId, "orderId");
    const [order, delivery] = await Promise.all([
      Order.findById(resolvedOrderId).select("_id restaurantId").lean(),
      Delivery.findOne({ orderId: resolvedOrderId }).select("_id assignedRiderId").lean()
    ]);
    if (!order || !delivery || !delivery.assignedRiderId) {
      throw new RiderError(403, "FORBIDDEN", "Rider-restaurant chat requires an assigned delivery for this order.");
    }
    const [restaurant, riderProfile] = await Promise.all([
      Restaurant.findOne({ _id: order.restaurantId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id ownerId name").lean(),
      RiderProfile.findOne({ _id: delivery.assignedRiderId, status: "APPROVED" }).select("_id userId name").lean()
    ]);
    if (!restaurant || !riderProfile) {
      throw new RiderError(404, "NOT_FOUND", "Authorized restaurant or rider was not found.");
    }
    const [owner, riderUser] = await Promise.all([
      User.findOne({ _id: restaurant.ownerId, status: "ACTIVE" }).select("_id name role").lean(),
      User.findOne({ _id: riderProfile.userId, status: "ACTIVE" }).select("_id name role").lean()
    ]);
    if (!owner || !riderUser) {
      throw new RiderError(404, "NOT_FOUND", "Participant account is unavailable.");
    }
    if (actorUserId !== riderUser._id.toString() && actorUserId !== owner._id.toString()) {
      throw new RiderError(403, "FORBIDDEN", "Only the assigned rider and authorized restaurant owner can access this chat.");
    }

    orderId = order._id;
    deliveryId = delivery._id;
    restaurantId = restaurant._id;
    uniqueKey = `RIDER_RESTAURANT:${order._id.toString()}:${riderUser._id.toString()}`;
    participants.push(
      { userId: riderUser._id, role: "RIDER", displayName: riderProfile.name || riderUser.name },
      { userId: owner._id, role: owner.role, displayName: restaurant.name }
    );
  } else if (channelType === "CUSTOMER_SUPPORT") {
    if (actorRole !== "CUSTOMER") {
      throw new RiderError(403, "FORBIDDEN", "Only customers can open a customer support thread.");
    }
    if (orderIdRaw) {
      assertValidObjectId(orderIdRaw, "orderId");
      const order = await Order.findOne({ _id: orderIdRaw, customerId: actor._id }).select("_id restaurantId").lean();
      if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found for this customer.");
      orderId = order._id;
      restaurantId = order.restaurantId;
    }
    const existingCustomerSupport = await ChatConversation.findOne({
      channelType: "CUSTOMER_SUPPORT",
      status: "OPEN",
      participantUserIds: actor._id,
      ...(orderId ? { orderId } : { $or: [{ orderId: null }, { orderId: { $exists: false } }] })
    });
    if (existingCustomerSupport) {
      return { conversation: await serializeConversation(existingCustomerSupport, actorUserId), reused: true };
    }
    const admin = await getActiveSupportAdminFallback();
    assignedAdminId = admin._id;
    participants.push(
      { userId: actor._id, role: "CUSTOMER", displayName: actor.name },
      { userId: admin._id, role: admin.role, displayName: "BiteWay Support" }
    );
  } else if (channelType === "RESTAURANT_SUPPORT") {
    if (actorRole !== "RESTAURANT_OWNER" && actorRole !== "RESTAURANT") {
      throw new RiderError(403, "FORBIDDEN", "Only restaurant owners can open a restaurant support thread.");
    }
    const restaurant = await Restaurant.findOne({ ownerId: actor._id }).select("_id name").lean();
    if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Restaurant profile was not found.");
    restaurantId = restaurant._id;
    const existingRestaurantSupport = await ChatConversation.findOne({
      channelType: "RESTAURANT_SUPPORT",
      status: "OPEN",
      participantUserIds: actor._id
    });
    if (existingRestaurantSupport) {
      return { conversation: await serializeConversation(existingRestaurantSupport, actorUserId), reused: true };
    }
    const admin = await getActiveSupportAdminFallback();
    assignedAdminId = admin._id;
    participants.push(
      { userId: actor._id, role: actor.role, displayName: restaurant.name },
      { userId: admin._id, role: admin.role, displayName: "BiteWay Support" }
    );
  } else if (channelType === "RIDER_SUPPORT") {
    if (actorRole !== "RIDER") {
      throw new RiderError(403, "FORBIDDEN", "Only riders can open a rider support thread.");
    }
    const riderProfile = await RiderProfile.findOne({ userId: actor._id, status: "APPROVED" }).select("_id name").lean();
    if (!riderProfile) throw new RiderError(403, "FORBIDDEN", "An approved rider profile is required.");
    const existingRiderSupport = await ChatConversation.findOne({
      channelType: "RIDER_SUPPORT",
      status: "OPEN",
      participantUserIds: actor._id
    });
    if (existingRiderSupport) {
      return { conversation: await serializeConversation(existingRiderSupport, actorUserId), reused: true };
    }
    const admin = await getActiveSupportAdminFallback();
    assignedAdminId = admin._id;
    participants.push(
      { userId: actor._id, role: "RIDER", displayName: riderProfile.name || actor.name },
      { userId: admin._id, role: admin.role, displayName: "BiteWay Support" }
    );
  } else if (channelType === "ADMIN_DIRECT") {
    if (actorRole !== "SUPER_ADMIN") {
      throw new RiderError(403, "FORBIDDEN", "Only Super Admin can initiate direct admin conversations.");
    }
    if (!targetUserIdRaw) {
      throw new RiderError(400, "VALIDATION_ERROR", "targetUserId is required.", ["targetUserId"]);
    }
    assertValidObjectId(targetUserIdRaw, "targetUserId");
    const target = await User.findOne({
      _id: targetUserIdRaw,
      role: { $in: ["CUSTOMER", "RESTAURANT_OWNER", "RESTAURANT", "RIDER"] },
      status: "ACTIVE"
    })
      .select("_id name role")
      .lean();
    if (!target) {
      throw new RiderError(404, "NOT_FOUND", "Target user was not found or is inactive.");
    }
    assignedAdminId = actor._id;
    uniqueKey = `ADMIN_DIRECT:${actor._id.toString()}:${target._id.toString()}`;
    participants.push(
      { userId: actor._id, role: actor.role, displayName: actor.name },
      { userId: target._id, role: target.role, displayName: target.name }
    );
  }

  if (orderId && ORDER_CHAT_CHANNELS.includes(channelType as (typeof ORDER_CHAT_CHANNELS)[number])) {
    const [order, delivery] = await Promise.all([
      Order.findById(orderId).select("status").lean(),
      Delivery.findOne({ orderId }).select("deliveryStatus").lean()
    ]);
    if (
      !order ||
      TERMINAL_ORDER_STATUSES.has(order.status) ||
      (delivery && TERMINAL_DELIVERY_STATUSES.has(delivery.deliveryStatus))
    ) {
      throw new RiderError(409, "CONFLICT", "Order chat is unavailable after the order or delivery has ended.");
    }
  }

  if (uniqueKey) {
    const existing = await ChatConversation.findOne({ uniqueKey });
    if (existing) {
      if (existing.status === "CLOSED") {
        existing.status = "OPEN";
        existing.reopenedAt = new Date();
        await existing.save();
      }
      return await serializeConversation(existing, actorUserId);
    }
  }

  const created = await ChatConversation.create({
    channelType,
    ...(uniqueKey ? { uniqueKey } : {}),
    participants,
    participantUserIds: participants.map((p) => p.userId),
    orderId,
    deliveryId,
    restaurantId,
    subject: subject || channelType.replace(/_/g, " "),
    supportCategory,
    status: "OPEN",
    assignedAdminId,
    lastMessageAt: new Date()
  });

  if (channelType === "ADMIN_DIRECT") {
    await AdminAuditLog.create({
      administratorId: actor._id,
      action: "ADMIN_USER_UPDATE",
      entityType: "USER",
      entityId: created._id.toString(),
      at: new Date(),
      reason: "Opened direct Super Admin chat conversation",
      metadata: { targetUserId: targetUserIdRaw, channelType }
    });
  }

  return await serializeConversation(created, actorUserId);
}

export async function listMyConversations(
  userId: string,
  userRole: string,
  rawQuery: unknown
) {
  if (typeof rawQuery === "object" && rawQuery !== null && hasSuspiciousNoSqlOperators(rawQuery)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Query parameters contain invalid operators.");
  }
  const qObj = (typeof rawQuery === "object" && rawQuery !== null ? rawQuery : {}) as Record<string, unknown>;
  const { page, limit, skip } = parsePagination(qObj, { page: 1, limit: 25, maxLimit: 50 });

  const search = sanitizePlainText(typeof qObj.q === "string" ? qObj.q : "", 100);
  const channelType = typeof qObj.channelType === "string" && (CHAT_CHANNEL_TYPES as readonly string[]).includes(qObj.channelType)
    ? qObj.channelType
    : null;
  const status = qObj.status === "OPEN" || qObj.status === "CLOSED" ? qObj.status : null;

  const filter: Record<string, unknown> = {
    participantUserIds: new mongoose.Types.ObjectId(userId)
  };
  if (channelType) filter.channelType = channelType;
  const canViewClosed = await isSupportModerator(userId, userRole);
  if (status && (status === "OPEN" || canViewClosed)) filter.status = status;
  else if (!canViewClosed) filter.status = "OPEN";
  const supportAccessRestricted =
    (userRole === "ADMIN" || userRole === "SUPER_ADMIN") && !canViewClosed;
  const extraFilters: Record<string, unknown>[] = [];
  if (supportAccessRestricted) {
    extraFilters.push({ channelType: { $nin: [...SUPPORT_CHANNELS] } });
  }
  if (search) {
    const regex = new RegExp(escapeRegex(search), "i");
    extraFilters.push({ $or: [
      { subject: regex },
      { lastMessageText: regex },
      { "participants.displayName": regex }
    ] });
  }
  if (extraFilters.length) filter.$and = extraFilters;

  const [docs, total] = await Promise.all([
    ChatConversation.find(filter).sort({ lastMessageAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    ChatConversation.countDocuments(filter)
  ]);

  const conversations = await serializeConversations(docs, userId);
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    conversations,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1
    }
  };
}

export async function getUnreadChatCount(userId: string, userRole: string): Promise<number> {
  const userObjId = new mongoose.Types.ObjectId(userId);
  const filter: Record<string, unknown> = { participantUserIds: userObjId, status: "OPEN" };
  if (
    (userRole === "ADMIN" || userRole === "SUPER_ADMIN") &&
    !(await isSupportModerator(userId, userRole))
  ) {
    filter.channelType = { $nin: [...SUPPORT_CHANNELS] };
  }
  const convIds = await ChatConversation.find(filter).distinct("_id");
  if (!convIds.length) return 0;
  return await ChatMessage.countDocuments({
    conversationId: { $in: convIds },
    senderId: { $ne: userObjId },
    isHiddenByModeration: false,
    "readBy.userId": { $ne: userObjId }
  });
}

export async function getConversationMessages(
  userId: string,
  userRole: string,
  conversationId: string,
  rawQuery: unknown
) {
  if (typeof rawQuery === "object" && rawQuery !== null && hasSuspiciousNoSqlOperators(rawQuery)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Query parameters contain invalid operators.");
  }
  const { conv } = await assertCanAccessConversation(userId, userRole, conversationId, {
    allowModerationReportView: true
  });
  if (await closeOrderChatIfEnded(conv)) {
    throw new RiderError(404, "NOT_FOUND", "Conversation was not found.");
  }
  const qObj = (typeof rawQuery === "object" && rawQuery !== null ? rawQuery : {}) as Record<string, unknown>;
  const { page, limit, skip } = parsePagination(qObj, { page: 1, limit: 30, maxLimit: 50 });

  const afterRaw = typeof qObj.after === "string" ? qObj.after : "";
  const afterDate = afterRaw ? new Date(afterRaw) : null;
  const search = sanitizePlainText(typeof qObj.q === "string" ? qObj.q : "", 100);

  const filter: Record<string, unknown> = { conversationId: conv._id };
  if (afterDate && !Number.isNaN(afterDate.getTime())) {
    filter.createdAt = { $gt: afterDate };
  }
  if (search) {
    filter.body = new RegExp(escapeRegex(search), "i");
  }

  const [messagesDesc, total] = await Promise.all([
    ChatMessage.find(filter).sort({ createdAt: -1, _id: -1 }).skip(afterDate ? 0 : skip).limit(limit).lean(),
    ChatMessage.countDocuments(filter)
  ]);

  const ordered = messagesDesc.reverse().map((m) => serializeMessage(m, conv._id.toString()));
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    conversation: await serializeConversation(conv, userId),
    messages: ordered,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1
    }
  };
}

export async function sendChatMessage(
  userId: string,
  userRole: string,
  conversationId: string,
  rawBody: unknown,
  file?: { originalname: string; mimetype: string; size: number; buffer: Buffer }
) {
  await assertLiveChatEnabled();
  if (typeof rawBody !== "object" || rawBody === null || Array.isArray(rawBody)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON or form object.");
  }
  if (hasSuspiciousNoSqlOperators(rawBody)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains invalid fields.");
  }

  const { conv, isModerator } = await assertCanAccessConversation(userId, userRole, conversationId);
  if (await closeOrderChatIfEnded(conv)) {
    throw new RiderError(404, "NOT_FOUND", "Conversation was not found.");
  }
  if (conv.status === "CLOSED") {
    throw new RiderError(409, "CONFLICT", "This conversation is closed. Reopen it before sending a new message.");
  }

  const bodyObj = rawBody as Record<string, unknown>;
  const text = sanitizePlainText(typeof bodyObj.body === "string" ? bodyObj.body : "", 2000);
  const clientMessageIdRaw = typeof bodyObj.clientMessageId === "string" ? bodyObj.clientMessageId.trim().slice(0, 100) : "";
  const clientMessageId = clientMessageIdRaw || undefined;

  if (!text && !file) {
    throw new RiderError(400, "VALIDATION_ERROR", "Message text or attachment is required.", ["body"]);
  }

  // Duplicate-message prevention (clientMessageId idempotency)
  if (clientMessageId) {
    const existing = await ChatMessage.findOne({ conversationId: conv._id, clientMessageId }).lean();
    if (existing) {
      return {
        message: serializeMessage(existing, conv._id.toString()),
        duplicate: true
      };
    }
  }

  const sender = await User.findById(userId).select("_id name role").lean();
  if (!sender) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Sender user account not found.");

  // If a support moderator replies on a support conversation they weren't yet listed in, add them to participants
  const userObjId = new mongoose.Types.ObjectId(userId);
  if (isModerator && !conv.participantUserIds.some((id) => id.toString() === userId)) {
    conv.participantUserIds.push(userObjId);
    conv.participants.push({
      userId: userObjId,
      role: sender.role,
      displayName: sender.name || "BiteWay Support",
      lastReadAt: new Date(),
      lastDeliveredAt: new Date()
    });
    if (!conv.assignedAdminId) {
      conv.assignedAdminId = userObjId;
    }
  }

  let storedAttachment: {
    attachmentId: string;
    storageKey: string;
    originalName: string;
    mimeType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
    size: number;
  } | null = null;

  if (file) {
    storedAttachment = await storeChatAttachment(file);
  }

  const now = new Date();
  let created: any;
  try {
    created = await ChatMessage.create({
      conversationId: conv._id,
      senderId: sender._id,
      senderRole: sender.role,
      senderName: conv.participants.find((p: any) => p.userId.toString() === userId)?.displayName || sender.name,
      ...(clientMessageId ? { clientMessageId } : {}),
      body: text,
      attachment: storedAttachment,
      deliveredTo: [{ userId: sender._id, at: now }],
      readBy: [{ userId: sender._id, at: now }]
    });
  } catch (err: any) {
    if (storedAttachment) {
      await deleteChatAttachment(storedAttachment.storageKey);
    }
    if (err?.code === 11000 && clientMessageId) {
      const existing = await ChatMessage.findOne({ conversationId: conv._id, clientMessageId }).lean();
      if (existing) {
        return { message: serializeMessage(existing, conv._id.toString()), duplicate: true };
      }
    }
    throw err;
  }

  conv.lastMessageText = text ? text.slice(0, 240) : `Attachment: ${storedAttachment?.originalName ?? "file"}`;
  conv.lastMessageSenderId = sender._id;
  conv.lastMessageAt = created.createdAt;
  const conversationUpdate = await ChatConversation.updateOne(
    { _id: conv._id, status: "OPEN" },
    {
      $set: {
        lastMessageText: conv.lastMessageText,
        lastMessageSenderId: conv.lastMessageSenderId,
        lastMessageAt: conv.lastMessageAt,
        ...(isModerator
          ? {
              participants: conv.participants,
              participantUserIds: conv.participantUserIds,
              assignedAdminId: conv.assignedAdminId
            }
          : {})
      }
    }
  );
  if (conversationUpdate.matchedCount === 0) {
    await ChatMessage.deleteOne({ _id: created._id });
    if (storedAttachment) await deleteChatAttachment(storedAttachment.storageKey);
    throw new RiderError(404, "NOT_FOUND", "Conversation was not found.");
  }

  if (isModerator) {
    await AdminAuditLog.create({
      administratorId: sender._id,
      action: "ADMIN_USER_UPDATE",
      entityType: "SUPPORT_TICKET",
      entityId: conv._id.toString(),
      at: now,
      reason: "Sent admin live chat reply",
      metadata: { messageId: created._id.toString(), channelType: conv.channelType }
    });
  }

  const dto = serializeMessage(created, conv._id.toString());
  const participantIds = await filterSupportChatParticipantIds(
    conv.channelType,
    conv.participantUserIds.map((id) => id.toString())
  );
  const allowedParticipantIds = new Set(participantIds);

  emitChatMessageNew(conv._id.toString(), participantIds, dto);
  emitChatConversationUpdated(conv._id.toString(), participantIds, {
    conversationId: conv._id.toString(),
    lastMessageText: conv.lastMessageText,
    lastMessageAt: conv.lastMessageAt,
    lastMessageSenderId: userId,
    status: conv.status
  });

  // Persist notifications for other participants
  const otherParticipants = conv.participants.filter(
    (p: any) => p.userId.toString() !== userId && allowedParticipantIds.has(p.userId.toString())
  );
  for (const recipient of otherParticipants) {
    const rid = recipient.userId.toString();
    const isAdminRecipient = recipient.role === "SUPER_ADMIN" || recipient.role === "ADMIN";
    const link = isAdminRecipient
      ? `/admin/support?conversationId=${encodeURIComponent(conv._id.toString())}`
      : `/chat?conversationId=${encodeURIComponent(conv._id.toString())}`;
    await createNotification({
      recipientId: recipient.userId,
      recipientRole: recipient.role as any,
      type: "CHAT_MESSAGE",
      title: `New message from ${dto.senderName}`,
      message: (text || `Sent an attachment (${storedAttachment?.originalName})`).slice(0, 240),
      relatedEntityType: "SYSTEM",
      relatedEntityId: conv._id,
      relatedOrderId: conv.orderId ?? null,
      link,
      dedupeKey: `chat:${created._id.toString()}:${rid}`,
      metadata: { conversationId: conv._id.toString(), channelType: conv.channelType }
    }).catch(() => undefined);
  }

  let assistantMessage: ReturnType<typeof serializeMessage> | undefined;
  if (AI_SUPPORT_CHANNELS.has(conv.channelType) && !isModerator && text && isSupportUserRole(sender.role)) {
    const previousMessages = await ChatMessage.find({ conversationId: conv._id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(8)
      .select("senderRole body")
      .lean();
    const aiReply = await generateGroundedAiReply({
      userId,
      userRole: sender.role,
      orderId: conv.orderId?.toString() ?? null,
      category: conv.supportCategory,
      userMessage: text,
      previousMessages: previousMessages.reverse().map((message) => ({
        senderRole: message.senderRole,
        content: message.body
      }))
    });
    const assistantActorId = conv.assignedAdminId ??
      conv.participants.find((participant: any) => participant.role === "ADMIN" || participant.role === "SUPER_ADMIN")?.userId;
    if (!assistantActorId) {
      throw new RiderError(503, "MAINTENANCE_MODE", "Support assistant is temporarily unavailable.");
    }

    const assistantAt = new Date();
    const assistantDoc = await ChatMessage.create({
      conversationId: conv._id,
      senderId: assistantActorId,
      senderRole: "AI_ASSISTANT",
      senderName: "BiteWay AI Assistant",
      body: aiReply.reply,
      deliveredTo: [{ userId: assistantActorId, at: assistantAt }],
      readBy: [{ userId: assistantActorId, at: assistantAt }]
    });
    conv.lastMessageText = aiReply.reply.slice(0, 240);
    conv.lastMessageSenderId = assistantActorId;
    conv.lastMessageAt = assistantDoc.createdAt;
    await conv.save();

    assistantMessage = serializeMessage(assistantDoc, conv._id.toString());
    emitChatMessageNew(conv._id.toString(), participantIds, assistantMessage);
    emitChatConversationUpdated(conv._id.toString(), participantIds, {
      conversationId: conv._id.toString(),
      lastMessageText: conv.lastMessageText,
      lastMessageAt: conv.lastMessageAt,
      lastMessageSenderId: assistantActorId.toString(),
      status: conv.status
    });
  }

  return {
    message: dto,
    duplicate: false,
    ...(assistantMessage ? { assistantMessage } : {})
  };
}

export async function markConversationReceipts(
  userId: string,
  userRole: string,
  conversationId: string,
  kind: "delivered" | "read"
) {
  const { conv } = await assertCanAccessConversation(userId, userRole, conversationId);
  const userObjId = new mongoose.Types.ObjectId(userId);
  const now = new Date();
  const receiptField = kind === "read" ? "readBy" : "deliveredTo";

  const targetMessages = await ChatMessage.find({
    conversationId: conv._id,
    senderId: { $ne: userObjId },
    [`${receiptField}.userId`]: { $ne: userObjId }
  })
    .select("_id")
    .lean();

  const messageIds = targetMessages.map((m) => m._id.toString());

  if (messageIds.length > 0) {
    const updateOps =
      kind === "read"
        ? {
            $addToSet: {
              deliveredTo: { userId: userObjId, at: now },
              readBy: { userId: userObjId, at: now }
            }
          }
        : {
            $addToSet: {
              deliveredTo: { userId: userObjId, at: now }
            }
          };

    await ChatMessage.updateMany({ _id: { $in: targetMessages.map((m) => m._id) } }, updateOps);

    await ChatConversation.updateOne(
      { _id: conv._id, "participants.userId": userObjId },
      {
        $set:
          kind === "read"
            ? { "participants.$.lastReadAt": now, "participants.$.lastDeliveredAt": now }
            : { "participants.$.lastDeliveredAt": now }
      }
    );

    const participantIds = await filterSupportChatParticipantIds(
      conv.channelType,
      conv.participantUserIds.map((id) => id.toString())
    );
    emitChatReceipt(conv._id.toString(), participantIds, {
      conversationId: conv._id.toString(),
      userId,
      kind,
      messageIds,
      at: now.toISOString()
    });
  }

  return { updatedCount: messageIds.length, messageIds, at: now.toISOString() };
}

export async function getConversationAttachmentForDownload(
  userId: string,
  userRole: string,
  conversationId: string,
  messageId: string
) {
  await assertCanAccessConversation(userId, userRole, conversationId, { allowModerationReportView: true });
  assertValidObjectId(messageId, "messageId");
  const msg = await ChatMessage.findOne({ _id: messageId, conversationId }).select("+attachment.storageKey").lean();
  if (!msg || !msg.attachment || msg.isHiddenByModeration) {
    throw new RiderError(404, "NOT_FOUND", "Attachment was not found.");
  }
  const buffer = await readChatAttachment(msg.attachment.storageKey);
  return {
    buffer,
    mimeType: msg.attachment.mimeType,
    originalName: msg.attachment.originalName
  };
}

export async function reportChatConversationOrMessage(
  userId: string,
  userRole: string,
  rawInput: unknown
) {
  if (typeof rawInput !== "object" || rawInput === null || Array.isArray(rawInput)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  if (hasSuspiciousNoSqlOperators(rawInput)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains invalid fields.");
  }

  const body = rawInput as Record<string, unknown>;
  const conversationId = typeof body.conversationId === "string" ? body.conversationId.trim() : "";
  const messageIdRaw = typeof body.messageId === "string" ? body.messageId.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim().toUpperCase() : "OTHER";
  const details = sanitizePlainText(typeof body.details === "string" ? body.details : "", 600);

  if (!(CHAT_REPORT_REASONS as readonly string[]).includes(reason)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Invalid report reason.", ["reason"]);
  }

  const { conv } = await assertCanAccessConversation(userId, userRole, conversationId);

  let messageId: mongoose.Types.ObjectId | null = null;
  let reportedUserId: mongoose.Types.ObjectId | null = null;

  if (messageIdRaw) {
    assertValidObjectId(messageIdRaw, "messageId");
    const msg = await ChatMessage.findOne({ _id: messageIdRaw, conversationId: conv._id });
    if (!msg) throw new RiderError(404, "NOT_FOUND", "Message was not found in this conversation.");
    if (msg.senderId.toString() === userId) {
      throw new RiderError(400, "VALIDATION_ERROR", "You cannot report your own message.");
    }
    messageId = msg._id;
    reportedUserId = msg.senderId;
    msg.isReported = true;
    await msg.save();
  } else {
    const other = conv.participants.find((p: any) => p.userId.toString() !== userId);
    reportedUserId = other ? other.userId : null;
  }

  const created = await ChatReport.create({
    conversationId: conv._id,
    messageId,
    reporterId: new mongoose.Types.ObjectId(userId),
    reporterRole: userRole,
    reportedUserId,
    reason: reason as "SPAM" | "HARASSMENT" | "FRAUD" | "INAPPROPRIATE" | "PRIVACY" | "OTHER",
    details,
    status: "PENDING"
  });

  conv.reportsCount = (conv.reportsCount ?? 0) + 1;
  await conv.save();

  return {
    id: created._id.toString(),
    conversationId: conv._id.toString(),
    messageId: messageId ? messageId.toString() : null,
    reason: created.reason,
    status: created.status,
    createdAt: created.createdAt
  };
}

export async function adminListSupportInbox(adminUserId: string, rawQuery: unknown) {
  if (typeof rawQuery === "object" && rawQuery !== null && hasSuspiciousNoSqlOperators(rawQuery)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Query parameters contain invalid operators.");
  }
  const qObj = (typeof rawQuery === "object" && rawQuery !== null ? rawQuery : {}) as Record<string, unknown>;
  const { page, limit, skip } = parsePagination(qObj, { page: 1, limit: 25, maxLimit: 50 });

  const search = sanitizePlainText(typeof qObj.q === "string" ? qObj.q : "", 100);
  const channelType = typeof qObj.channelType === "string" && (CHAT_CHANNEL_TYPES as readonly string[]).includes(qObj.channelType)
    ? qObj.channelType
    : null;
  const status = qObj.status === "OPEN" || qObj.status === "CLOSED" ? qObj.status : null;
  const filterMode = typeof qObj.assignment === "string" ? qObj.assignment : "all";

  const filter: Record<string, unknown> = {
    $or: [
      { channelType: { $in: [...SUPPORT_CHANNELS] } },
      { reportsCount: { $gt: 0 } }
    ]
  };
  if (channelType) filter.channelType = channelType;
  if (status) filter.status = status;
  if (filterMode === "mine") filter.assignedAdminId = new mongoose.Types.ObjectId(adminUserId);
  else if (filterMode === "unassigned") filter.assignedAdminId = null;

  if (search) {
    const regex = new RegExp(escapeRegex(search), "i");
    filter.$and = [
      {
        $or: [
          { subject: regex },
          { lastMessageText: regex },
          { "participants.displayName": regex }
        ]
      }
    ];
  }

  const [docs, total, openCount, closedCount, unassignedCount, pendingReportsCount, admins] = await Promise.all([
    ChatConversation.find(filter).sort({ lastMessageAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    ChatConversation.countDocuments(filter),
    ChatConversation.countDocuments({ channelType: { $in: [...SUPPORT_CHANNELS] }, status: "OPEN" }),
    ChatConversation.countDocuments({ channelType: { $in: [...SUPPORT_CHANNELS] }, status: "CLOSED" }),
    ChatConversation.countDocuments({ channelType: { $in: [...SUPPORT_CHANNELS] }, status: "OPEN", assignedAdminId: null }),
    ChatReport.countDocuments({ status: "PENDING" }),
    User.find({ role: { $in: ["SUPER_ADMIN", "ADMIN"] }, status: "ACTIVE", emailVerified: true })
      .select("_id name role customPermissions")
      .lean()
  ]);

  const conversations = await serializeConversations(docs, adminUserId);
  const supportAdmins = admins.filter((admin) =>
    hasPermission(admin.role as UserRole, "support.manage", admin.customPermissions ?? undefined)
  );
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    conversations,
    stats: { openCount, closedCount, unassignedCount, pendingReportsCount },
    admins: supportAdmins.map((a) => ({ id: a._id.toString(), name: a.name, role: a.role })),
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1
    }
  };
}

export async function adminUpdateSupportConversation(
  adminUserId: string,
  conversationId: string,
  rawInput: unknown
) {
  assertValidObjectId(conversationId, "conversationId");
  if (typeof rawInput !== "object" || rawInput === null || Array.isArray(rawInput)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = rawInput as Record<string, unknown>;
  const conv = await ChatConversation.findById(conversationId);
  if (!conv) throw new RiderError(404, "NOT_FOUND", "Conversation was not found.");
  if (!SUPPORT_CHANNELS.has(conv.channelType) && conv.reportsCount === 0) {
    throw new RiderError(403, "FORBIDDEN", "Only support, direct, or reported conversations can be managed here.");
  }

  const now = new Date();
  const metadata: Record<string, unknown> = { channelType: conv.channelType };

  if ("assignedAdminId" in body) {
    if (body.assignedAdminId === null || body.assignedAdminId === "") {
      conv.assignedAdminId = null;
      metadata.assignedAdminId = null;
    } else if (typeof body.assignedAdminId === "string") {
      assertValidObjectId(body.assignedAdminId, "assignedAdminId");
      const targetAdmin = await User.findOne({
        _id: body.assignedAdminId,
        role: { $in: ["SUPER_ADMIN", "ADMIN"] },
        status: "ACTIVE",
        emailVerified: true
      })
        .select("_id name role customPermissions")
        .lean();
      if (!targetAdmin || !hasPermission(targetAdmin.role as UserRole, "support.manage", targetAdmin.customPermissions ?? undefined)) {
        throw new RiderError(400, "VALIDATION_ERROR", "Selected assignee is not an active support administrator.", ["assignedAdminId"]);
      }
      conv.assignedAdminId = targetAdmin._id;
      if (!conv.participantUserIds.some((id) => id.toString() === targetAdmin._id.toString())) {
        conv.participantUserIds.push(targetAdmin._id);
        conv.participants.push({
          userId: targetAdmin._id,
          role: targetAdmin.role,
          displayName: targetAdmin.name || "BiteWay Support",
          lastReadAt: null,
          lastDeliveredAt: null
        });
      }
      metadata.assignedAdminId = targetAdmin._id.toString();
    } else {
      throw new RiderError(400, "VALIDATION_ERROR", "assignedAdminId must be a user ID or null.", ["assignedAdminId"]);
    }
  }

  if ("status" in body) {
    if (body.status === "CLOSED") {
      conv.status = "CLOSED";
      conv.closedBy = new mongoose.Types.ObjectId(adminUserId);
      conv.closedAt = now;
      metadata.status = "CLOSED";
    } else if (body.status === "OPEN") {
      conv.status = "OPEN";
      conv.closedBy = null;
      conv.closedAt = null;
      conv.reopenedAt = now;
      metadata.status = "OPEN";
    } else {
      throw new RiderError(400, "VALIDATION_ERROR", "status must be OPEN or CLOSED.", ["status"]);
    }
  }

  await conv.save();

  await AdminAuditLog.create({
    administratorId: new mongoose.Types.ObjectId(adminUserId),
    action: "ADMIN_USER_UPDATE",
    entityType: "SUPPORT_TICKET",
    entityId: conv._id.toString(),
    at: now,
    reason: "Updated support conversation assignment/status",
    metadata
  });

  const participantIds = await filterSupportChatParticipantIds(
    conv.channelType,
    conv.participantUserIds.map((id) => id.toString())
  );
  emitChatConversationUpdated(conv._id.toString(), participantIds, {
    conversationId: conv._id.toString(),
    status: conv.status,
    assignedAdminId: conv.assignedAdminId ? conv.assignedAdminId.toString() : null
  });

  return await serializeConversation(conv, adminUserId);
}

export async function closeOrderChatsOnDelivery(orderId: string, closedAt = new Date()): Promise<void> {
  const orderObjectId = new mongoose.Types.ObjectId(orderId);
  const conversations = await ChatConversation.find({
    orderId: orderObjectId,
    channelType: { $in: ORDER_CHAT_CHANNELS },
    status: "OPEN"
  })
    .select("_id participantUserIds")
    .lean();
  if (conversations.length === 0) return;

  await ChatConversation.updateMany(
    { _id: { $in: conversations.map((conversation) => conversation._id) }, status: "OPEN" },
    { $set: { status: "CLOSED", closedAt, closedBy: null } }
  );

  for (const conversation of conversations) {
    emitChatConversationUpdated(
      conversation._id.toString(),
      conversation.participantUserIds.map((participantId) => participantId.toString()),
      { conversationId: conversation._id.toString(), status: "CLOSED", closedAt: closedAt.toISOString() }
    );
  }
}

export async function adminListChatReports(rawQuery: unknown) {
  const qObj = (typeof rawQuery === "object" && rawQuery !== null ? rawQuery : {}) as Record<string, unknown>;
  const { page, limit, skip } = parsePagination(qObj, { page: 1, limit: 25, maxLimit: 50 });
  const statusFilter =
    typeof qObj.status === "string" && (CHAT_REPORT_STATUSES as readonly string[]).includes(qObj.status)
      ? (qObj.status as (typeof CHAT_REPORT_STATUSES)[number])
      : null;

  const filter = statusFilter ? { status: statusFilter } : {};
  const [reports, total] = await Promise.all([
    ChatReport.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    ChatReport.countDocuments(filter)
  ]);

  const msgIds = reports.map((r) => r.messageId).filter(Boolean);
  const messages = msgIds.length
    ? await ChatMessage.find({ _id: { $in: msgIds } }).select("_id body senderName isHiddenByModeration").lean()
    : [];
  const msgMap = new Map(messages.map((m) => [m._id.toString(), m]));

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    reports: reports.map((r) => {
      const msg = r.messageId ? msgMap.get(r.messageId.toString()) : null;
      return {
        id: r._id.toString(),
        conversationId: r.conversationId.toString(),
        messageId: r.messageId ? r.messageId.toString() : null,
        messagePreview: msg ? msg.body : null,
        messageHidden: msg ? Boolean(msg.isHiddenByModeration) : false,
        reporterId: r.reporterId.toString(),
        reporterRole: r.reporterRole,
        reportedUserId: r.reportedUserId ? r.reportedUserId.toString() : null,
        reason: r.reason,
        details: r.details ?? "",
        status: r.status,
        resolutionNote: r.resolutionNote ?? "",
        reviewedAt: r.reviewedAt ?? null,
        createdAt: r.createdAt
      };
    }),
    pagination: { page, limit, total, totalPages, hasNextPage: page < totalPages, hasPreviousPage: page > 1 }
  };
}

export async function adminModerateChatReport(
  adminUserId: string,
  reportId: string,
  rawInput: unknown
) {
  assertValidObjectId(reportId, "reportId");
  if (typeof rawInput !== "object" || rawInput === null || Array.isArray(rawInput)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = rawInput as Record<string, unknown>;
  const status = typeof body.status === "string" ? body.status.trim().toUpperCase() : "";
  if (!["REVIEWED", "ACTION_TAKEN", "DISMISSED"].includes(status)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Invalid report resolution status.", ["status"]);
  }
  const resolutionNote = sanitizePlainText(typeof body.resolutionNote === "string" ? body.resolutionNote : "", 400);
  const hideMessage = Boolean(body.hideMessage);

  const report = await ChatReport.findById(reportId);
  if (!report) throw new RiderError(404, "NOT_FOUND", "Chat report was not found.");

  const now = new Date();
  report.status = status as any;
  report.resolutionNote = resolutionNote;
  report.reviewedBy = new mongoose.Types.ObjectId(adminUserId);
  report.reviewedAt = now;
  await report.save();

  if (hideMessage && report.messageId) {
    await ChatMessage.updateOne(
      { _id: report.messageId },
      {
        $set: {
          isHiddenByModeration: true,
          moderationReason: resolutionNote || "Hidden by moderator",
          moderatedBy: new mongoose.Types.ObjectId(adminUserId)
        }
      }
    );
  }

  await AdminAuditLog.create({
    administratorId: new mongoose.Types.ObjectId(adminUserId),
    action: "ADMIN_USER_UPDATE",
    entityType: "SUPPORT_TICKET",
    entityId: report._id.toString(),
    at: now,
    reason: `Moderated chat report (${status})`,
    metadata: {
      conversationId: report.conversationId.toString(),
      messageId: report.messageId ? report.messageId.toString() : null,
      hideMessage,
      resolutionNote
    }
  });

  return {
    id: report._id.toString(),
    status: report.status,
    resolutionNote: report.resolutionNote,
    reviewedAt: report.reviewedAt
  };
}

export async function adminListChatDirectory(rawQuery: unknown) {
  const qObj = (typeof rawQuery === "object" && rawQuery !== null ? rawQuery : {}) as Record<string, unknown>;
  const search = sanitizePlainText(typeof qObj.q === "string" ? qObj.q : "", 80);
  const roleFilter =
    typeof qObj.role === "string" && ["CUSTOMER", "RESTAURANT_OWNER", "RESTAURANT", "RIDER"].includes(qObj.role)
      ? qObj.role
      : null;

  const filter: Record<string, unknown> = {
    status: "ACTIVE",
    emailVerified: true,
    role: roleFilter ?? { $in: ["CUSTOMER", "RESTAURANT_OWNER", "RESTAURANT", "RIDER"] }
  };
  if (search) {
    filter.name = new RegExp(escapeRegex(search), "i");
  }

  const users = await User.find(filter).sort({ createdAt: -1 }).limit(30).select("_id name role").lean();
  const restaurants = users.length
    ? await Restaurant.find({ ownerId: { $in: users.map((u) => u._id) } }).select("ownerId name").lean()
    : [];
  const restMap = new Map(restaurants.flatMap((r) => r.ownerId ? [[r.ownerId.toString(), r.name] as [string, string]] : []));

  // Never return private fields (email/phone) in directory DTO
  return users.map((u) => ({
    userId: u._id.toString(),
    name: u.name,
    role: u.role,
    restaurantName: restMap.get(u._id.toString()) ?? null
  }));
}
