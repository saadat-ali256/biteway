import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import mongoose from "mongoose";
import { verifyToken } from "@clerk/backend";
import { CORS_ORIGINS, isAllowedCorsOrigin } from "../config/env";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { RiderProfile } from "../models/RiderProfile";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { ChatConversation } from "../models/ChatConversation";
import type { UserRole } from "../types/auth";
import { ACCESS_COOKIE, getCookie } from "../utils/authCookies";
import { AuthError } from "../utils/authErrors";
import { verifyAccessToken } from "../utils/authTokens";
import { logger } from "../utils/logger";
import { isSupportModerator, SUPPORT_CHANNELS } from "./chatAuthorization";

let io: Server | null = null;
let closing = false;
const pendingRoomSetups = new Set<Promise<void>>();
const onlineUserSockets = new Map<string, Set<string>>();
const userLastSeenAt = new Map<string, Date>();

function roomForUser(userId: string) {
  return `user:${userId}`;
}

function roomForChat(conversationId: string) {
  return `chat:${conversationId}`;
}

function roomForOrder(orderId: string) {
  return `order:${orderId}`;
}

async function canSocketJoinOrder(userId: string, role: UserRole, orderId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(orderId)) return false;
  const order = await Order.findById(orderId).select("customerId restaurantId").lean();
  if (!order) return false;
  if (role === "SUPER_ADMIN" || role === "ADMIN") return true;
  if (order.customerId?.toString() === userId) return true;
  if (role === "RESTAURANT_OWNER" || role === "RESTAURANT") {
    return Boolean(await Restaurant.exists({ _id: order.restaurantId, ownerId: userId }));
  }
  if (role === "RIDER") {
    const profile = await RiderProfile.findOne({ userId }).select("_id").lean();
    if (!profile) return false;
    return Boolean(await Delivery.exists({ orderId: order._id, assignedRiderId: profile._id, isActive: true }));
  }
  return false;
}

export function isChatUserOnline(userId: string): boolean {
  const set = onlineUserSockets.get(userId);
  return Boolean(set && set.size > 0);
}

export function getChatUserLastSeen(userId: string): string | null {
  return userLastSeenAt.get(userId)?.toISOString() ?? null;
}

function collectChatTargets(conversationId: string, participantUserIds: string[]): string[] {
  const targets = new Set<string>([roomForChat(conversationId)]);
  for (const uid of participantUserIds) {
    targets.add(roomForUser(uid));
  }
  return Array.from(targets);
}

export function emitChatMessageNew(conversationId: string, participantUserIds: string[], payload: unknown): void {
  if (!io) return;
  io.to(collectChatTargets(conversationId, participantUserIds)).emit("chat:message:new", payload);
}

export function emitChatReceipt(
  conversationId: string,
  participantUserIds: string[],
  payload: { conversationId: string; userId: string; kind: "delivered" | "read"; messageIds: string[]; at: string }
): void {
  if (!io) return;
  io.to(collectChatTargets(conversationId, participantUserIds)).emit("chat:receipt", payload);
}

export function emitChatConversationUpdated(
  conversationId: string,
  participantUserIds: string[],
  payload: unknown
): void {
  if (!io) return;
  io.to(collectChatTargets(conversationId, participantUserIds)).emit("chat:conversation:updated", payload);
  if (
    typeof payload === "object" &&
    payload !== null &&
    (payload as { status?: unknown }).status === "CLOSED"
  ) {
    io.in(roomForChat(conversationId)).socketsLeave(roomForChat(conversationId));
  }
}

async function canSocketJoinChat(userId: string, role: UserRole, conversationId: string): Promise<{
  allowed: boolean;
  participantIds: string[];
}> {
  if (!mongoose.Types.ObjectId.isValid(conversationId)) {
    return { allowed: false, participantIds: [] };
  }
  const conv = await ChatConversation.findById(conversationId)
    .select("participantUserIds channelType status")
    .lean();
  if (!conv) return { allowed: false, participantIds: [] };

  const participantIds = (conv.participantUserIds ?? []).map((id) => id.toString());
  const isParticipant = participantIds.includes(userId);
  const isModerator = SUPPORT_CHANNELS.has(conv.channelType) && await isSupportModerator(userId, role);
  if (conv.status === "CLOSED" && !isModerator) return { allowed: false, participantIds: [] };
  if (
    isParticipant &&
    SUPPORT_CHANNELS.has(conv.channelType) &&
    (role === "SUPER_ADMIN" || role === "ADMIN") &&
    !isModerator
  ) {
    return { allowed: false, participantIds: [] };
  }
  if (isParticipant || isModerator) return { allowed: true, participantIds };
  return { allowed: false, participantIds: [] };
}

function socketRequestCookie(request: { headers: { cookie?: string } }, name: string) {
  return getCookie({ headers: request.headers } as import("express").Request, name);
}

export function getNotificationSocket(): Server | null {
  return io;
}

export function emitNotificationCreated(recipientId: string, notification: unknown): void {
  io?.to(roomForUser(recipientId)).emit("notification:new", notification);
}

export function emitCommunityNotificationCreated(recipientId: string, notification: unknown): void {
  io?.to(roomForUser(recipientId)).emit("community:notification:new", notification);
}

export function emitCustomerOrderStatus(recipientId: string, update: {
  orderId: string;
  orderStatus?: string;
  deliveryStatus?: string;
  assignmentStatus?: string;
  updatedAt?: string;
}): void {
  io?.to([roomForUser(recipientId), roomForOrder(update.orderId)]).emit("order:status", update);
}

export function emitOrderDeliveryLocation(orderId: string, update: {
  orderId: string;
  deliveryId?: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  recordedAt?: string;
  updatedAt: string;
}): void {
  io?.to(roomForOrder(orderId)).emit("order:location-updated", update);
}

export function emitOrderDeliveryLocationCleared(orderId: string, update: {
  orderId: string;
  deliveryId?: string;
  updatedAt: string;
}): void {
  io?.to(roomForOrder(orderId)).emit("order:location-cleared", update);
}

export function emitRestaurantOrderUpdate(
  restaurantId: string,
  ownerId: string | null | undefined,
  update: {
    orderId: string;
    deliveryId?: string;
    orderStatus?: string;
    deliveryStatus?: string;
    assignmentStatus?: string;
    event?: string;
    updatedAt?: string;
  }
): void {
  io?.to(`restaurant:${restaurantId}`).emit("restaurant:order-updated", update);
  if (ownerId) {
    io?.to(roomForUser(ownerId)).emit("restaurant:order-updated", update);
  }
}

export function emitAdminLiveUpdate(update: {
  orderId: string;
  deliveryId?: string;
  orderStatus?: string;
  deliveryStatus?: string;
  assignmentStatus?: string;
  event?: string;
  updatedAt?: string;
}): void {
  io?.to("admin:live-map").emit("admin:order-updated", update);
}

export function emitRiderAssignmentUpdate(
  riderUserId: string,
  update: {
    orderId: string;
    deliveryId: string;
    assignmentStatus?: string;
    deliveryStatus?: string;
    event?: string;
    updatedAt?: string;
  }
): void {
  io?.to(roomForUser(riderUserId)).emit("rider:assignment-updated", update);
}

export function emitRiderRequestPoolUpdate(update: {
  deliveryId: string;
  event: "OPENED" | "CLAIMED";
  updatedAt: string;
}): void {
  io?.to("role:RIDER").emit("rider:open-requests-updated", update);
}

export function emitCustomerDeliveryLocation(recipientId: string, update: {
  orderId: string;
  latitude: number;
  longitude: number;
  updatedAt: string;
}): void {
  io?.to(roomForUser(recipientId)).emit("delivery:location", update);
}

export function emitCustomerDeliveryLocationCleared(recipientId: string, update: {
  orderId: string;
  updatedAt: string;
}): void {
  io?.to(roomForUser(recipientId)).emit("delivery:location-cleared", update);
}

export function emitRiderCustomerDeliveryLocationCleared(recipientId: string, update: {
  orderId: string;
  updatedAt: string;
}): void {
  io?.to(roomForUser(recipientId)).emit("rider:customer-location-cleared", update);
}

export function emitOwnerDeliveryLocation(ownerId: string, update: {
  orderId: string;
  deliveryId: string;
  latitude: number;
  longitude: number;
  updatedAt: string;
}): void {
  io?.to(roomForUser(ownerId)).emit("owner:delivery-location", update);
}

export function emitOwnerDeliveryLocationCleared(ownerId: string, update: {
  orderId: string;
  deliveryId: string;
  updatedAt: string;
}): void {
  io?.to(roomForUser(ownerId)).emit("owner:delivery-location-cleared", update);
}

export function emitAdminDeliveryLocation(update: {
  orderId: string;
  deliveryId: string;
  latitude: number;
  longitude: number;
  updatedAt: string;
}): void {
  io?.to("admin:live-map").emit("admin:delivery-location", update);
}

export function emitAdminDeliveryLocationCleared(update: {
  orderId: string;
  deliveryId: string;
  updatedAt: string;
}): void {
  io?.to("admin:live-map").emit("admin:delivery-location-cleared", update);
}

export function createNotificationSocket(httpServer: HttpServer): Server {
  if (io || closing) throw new Error("Notification Socket.IO server has already been initialized or is shutting down.");
  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => callback(null, isAllowedCorsOrigin(origin)),
      credentials: true
    },
    allowRequest: (request, callback) => {
      const origin = request.headers.origin;
      callback(null, isAllowedCorsOrigin(origin));
    },
    maxHttpBufferSize: 64 * 1024
  });

  io.use(async (socket, next) => {
    try {
      const legacyToken = socketRequestCookie(socket.request, ACCESS_COOKIE);
      let user;
      let expiresAt: number;
      if (legacyToken) {
        const payload = verifyAccessToken(legacyToken);
        if (!payload.sub || !mongoose.Types.ObjectId.isValid(payload.sub) || payload.exp === undefined) {
          throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
        }
        user = await User.findById(payload.sub).select("+tokenVersion role status emailVerified").lean();
        if (!user || user.tokenVersion !== payload.ver) {
          throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
        }
        expiresAt = payload.exp * 1000;
      } else {
        const authToken = socket.handshake.auth?.token;
        const secretKey = process.env.CLERK_SECRET_KEY;
        if (typeof authToken !== "string" || !secretKey) {
          throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
        }
        const verification = await verifyToken(authToken, {
          secretKey,
          authorizedParties: CORS_ORIGINS
        });
        const payload = verification.data;
        if (verification.errors || !payload || typeof payload.sub !== "string" ||
          typeof payload.exp !== "number" || payload.exp <= Math.floor(Date.now() / 1000)) {
          throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
        }
        user = await User.findOne({ clerkUserId: payload.sub }).select("role status emailVerified").lean();
        if (!user) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
        expiresAt = payload.exp * 1000;
      }
      const restrictedRole = user?.role === "RESTAURANT_OWNER" || user?.role === "RESTAURANT" || user?.role === "RIDER";
      const allowedStatus = user?.status === "PENDING" || user?.status === "REJECTED" || user?.status === "SUSPENDED" || user?.status === "ACTIVE";
      if (!user || user.emailVerified !== true || (!restrictedRole ? user.status !== "ACTIVE" : !allowedStatus)) {
        throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      if (user.role === "RIDER") {
        const profile = await RiderProfile.findOne({ userId: user._id }).select("status").lean();
        if (user.status !== "ACTIVE" || profile?.status !== "APPROVED") {
          throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
        }
      }
      const role = user.role as UserRole;
      socket.data.userId = user._id.toString();
      socket.data.role = role;
      socket.data.status = user.status;
      socket.data.authExpiresAt = expiresAt;
      next();
    } catch {
      next(new Error("Authentication required."));
    }
  });

  io.on("connection", (socket) => {
    if (closing) {
      socket.disconnect(true);
      return;
    }
    const userId = socket.data.userId as string;
    const role = socket.data.role as UserRole;
    socket.join(roomForUser(userId));
    socket.join(`role:${role}`);
    if (role === "SUPER_ADMIN") {
      socket.join("admin:live-map");
    }

    let userSockets = onlineUserSockets.get(userId);
    const becameOnline = !userSockets || userSockets.size === 0;
    if (!userSockets) {
      userSockets = new Set<string>();
      onlineUserSockets.set(userId, userSockets);
    }
    userSockets.add(socket.id);

    const expiresIn = Math.max(0, (socket.data.authExpiresAt as number) - Date.now());
    const authExpiry = setTimeout(() => socket.disconnect(true), expiresIn);

    socket.on("order:join", async (payload: unknown, ack?: (result: { ok: boolean; error?: string }) => void) => {
      try {
        const orderId =
          typeof payload === "object" && payload !== null && typeof (payload as any).orderId === "string"
            ? (payload as any).orderId.trim()
            : typeof payload === "string"
              ? payload.trim()
              : "";
        const allowed = await canSocketJoinOrder(userId, role, orderId);
        if (!allowed) {
          socket.emit("order:error", { code: "FORBIDDEN", message: "Not authorized to join this order tracking room." });
          if (typeof ack === "function") ack({ ok: false, error: "FORBIDDEN" });
          return;
        }
        await socket.join(roomForOrder(orderId));
        if (typeof ack === "function") ack({ ok: true });
      } catch {
        socket.emit("order:error", { code: "INTERNAL_SERVER_ERROR", message: "Unable to join order tracking room." });
        if (typeof ack === "function") ack({ ok: false, error: "INTERNAL_SERVER_ERROR" });
      }
    });

    socket.on("order:leave", (payload: unknown) => {
      const orderId =
        typeof payload === "object" && payload !== null && typeof (payload as any).orderId === "string"
          ? (payload as any).orderId.trim()
          : typeof payload === "string"
            ? payload.trim()
            : "";
      if (mongoose.Types.ObjectId.isValid(orderId)) {
        void socket.leave(roomForOrder(orderId));
      }
    });

    socket.on("chat:join", async (payload: unknown, ack?: (resp: unknown) => void) => {
      try {
        const conversationId =
          typeof payload === "object" && payload !== null && typeof (payload as any).conversationId === "string"
            ? (payload as any).conversationId.trim()
            : "";
        const access = await canSocketJoinChat(userId, role, conversationId);
        if (!access.allowed) {
          socket.emit("chat:error", { code: "FORBIDDEN", message: "Access denied to conversation." });
          if (typeof ack === "function") ack({ ok: false, error: "FORBIDDEN" });
          return;
        }
        const room = roomForChat(conversationId);
        await socket.join(room);
        const presence = access.participantIds.map((pid) => ({
          userId: pid,
          online: isChatUserOnline(pid),
          lastSeenAt: getChatUserLastSeen(pid)
        }));
        socket.to(room).emit("chat:presence", {
          conversationId,
          userId,
          online: true,
          lastSeenAt: null
        });
        if (typeof ack === "function") ack({ ok: true, presence });
      } catch {
        socket.emit("chat:error", { code: "INTERNAL_SERVER_ERROR", message: "Unable to join chat room." });
        if (typeof ack === "function") ack({ ok: false });
      }
    });

    socket.on("chat:leave", (payload: unknown) => {
      const conversationId =
        typeof payload === "object" && payload !== null && typeof (payload as any).conversationId === "string"
          ? (payload as any).conversationId.trim()
          : "";
      if (mongoose.Types.ObjectId.isValid(conversationId)) {
        void socket.leave(roomForChat(conversationId));
      }
    });

    let lastTypingAt = 0;
    socket.on("chat:typing", (payload: unknown) => {
      const conversationId =
        typeof payload === "object" && payload !== null && typeof (payload as any).conversationId === "string"
          ? (payload as any).conversationId.trim()
          : "";
      const isTyping = Boolean(typeof payload === "object" && payload !== null && (payload as any).isTyping);
      if (!mongoose.Types.ObjectId.isValid(conversationId)) return;
      const room = roomForChat(conversationId);
      if (!socket.rooms.has(room)) return;
      const now = Date.now();
      if (isTyping && now - lastTypingAt < 350) return;
      lastTypingAt = now;
      socket.to(room).emit("chat:typing", { conversationId, userId, isTyping });
    });

    socket.once("disconnect", () => {
      clearTimeout(authExpiry);
      const active = onlineUserSockets.get(userId);
      if (active) {
        active.delete(socket.id);
        if (active.size === 0) {
          onlineUserSockets.delete(userId);
          const now = new Date();
          userLastSeenAt.set(userId, now);
          ChatConversation.find({ participantUserIds: userId })
            .select("_id")
            .limit(40)
            .lean()
            .then((convs) => {
              for (const c of convs) {
                const cid = c._id.toString();
                io?.to(roomForChat(cid)).emit("chat:presence", {
                  conversationId: cid,
                  userId,
                  online: false,
                  lastSeenAt: now.toISOString()
                });
              }
            })
            .catch(() => undefined);
        }
      }
    });

    if (becameOnline) {
      ChatConversation.find({ participantUserIds: userId })
        .select("_id")
        .limit(40)
        .lean()
        .then((convs) => {
          for (const c of convs) {
            const cid = c._id.toString();
            socket.to(roomForChat(cid)).emit("chat:presence", {
              conversationId: cid,
              userId,
              online: true,
              lastSeenAt: null
            });
          }
        })
        .catch(() => undefined);
    }
    socket.on("error", (error) => logger.error("notification.socket_error", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    }));
    const roomSetup = (async () => {
      if (role === "RESTAURANT_OWNER" || role === "RESTAURANT") {
        const restaurant = await Restaurant.findOne({ ownerId: userId }).select("_id").lean();
        if (restaurant) socket.join(`restaurant:${restaurant._id.toString()}`);
      }
      if (role === "RIDER") {
        const profile = await RiderProfile.findOne({ userId }).select("_id").lean();
        if (profile) socket.join(`rider:${profile._id.toString()}`);
      }
    })()
      .catch((error: unknown) => logger.error("notification.socket_room_setup_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError"
      }))
      .finally(() => pendingRoomSetups.delete(roomSetup));
    pendingRoomSetups.add(roomSetup);
  });

  return io;
}

export function disconnectNotificationUser(userId: string): void {
  io?.in(roomForUser(userId)).disconnectSockets(true);
}

export async function closeNotificationSocket(): Promise<void> {
  if (!io) return;
  closing = true;
  const current = io;
  io = null;
  try {
    await new Promise<void>((resolve, reject) => {
      current.close((error) => {
        if (error && !("code" in error && error.code === "ERR_SERVER_NOT_RUNNING")) reject(error);
        else resolve();
      });
    });
    await Promise.all(pendingRoomSetups);
  } finally {
    closing = false;
  }
}
