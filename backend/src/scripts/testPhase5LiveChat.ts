import dotenv from "dotenv";
import mongoose from "mongoose";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { io as connectSocket, type Socket as ClientSocket } from "socket.io-client";
import app from "../app";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { ChatConversation } from "../models/ChatConversation";
import { ChatMessage } from "../models/ChatMessage";
import { Delivery } from "../models/Delivery";
import { Notification } from "../models/Notification";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { SiteSettings } from "../models/SiteSettings";
import { User } from "../models/User";
import { closeNotificationSocket, createNotificationSocket } from "../services/notificationSocket";
import { completeDelivery } from "../services/deliveryExecutionService";
import { setGeminiClientOverride } from "../services/geminiAiService";
import { deleteChatAttachment } from "../utils/chatAttachmentStorage";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

// Valid minimal 1x1 PNG buffer (real PNG header + signature + IHDR + IDAT + IEND)
const VALID_PNG_BYTES = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex"
);

function connectAuthedSocket(baseUrl: string, userId: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const token = createAccessToken(userId, 0);
    const sock = connectSocket(baseUrl, {
      transports: ["websocket"],
      extraHeaders: {
        Cookie: `${ACCESS_COOKIE}=${token}`,
        Origin: "http://localhost:3000"
      },
      reconnection: false
    });
    const timer = setTimeout(() => {
      sock.disconnect();
      reject(new Error("Socket connection timeout"));
    }, 5000);
    sock.once("connect", () => {
      clearTimeout(timer);
      resolve(sock);
    });
    sock.once("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Phase 5 live chat tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Phase 5 live chat tests require local MongoDB.");
  }

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_phase5_chat_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let httpServer: Server | undefined;
  const socketsToClose: ClientSocket[] = [];
  const uploadedKeysToCleanup: string[] = [];
  const previousAiEnabled = process.env.AI_ENABLED;

  try {
    await mongoose.connect(uri, { dbName });
    await SiteSettings.findOneAndUpdate(
      { key: "homepage" },
      { $set: { "featureFlags.liveChatEnabled": true } },
      { upsert: true }
    );

    const suffix = randomBytes(4).toString("hex");
    const [superAdmin, restrictedAdmin, supportAdmin, custA, custB, owner1, owner2, riderUser1, riderUser2] = await Promise.all([
      User.create({ name: "Chat SuperAdmin", email: `c-admin-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Restricted Chat Admin", email: `c-restricted-admin-${suffix}@example.test`, role: "ADMIN", status: "ACTIVE", emailVerified: true, customPermissions: ["platform.dashboard"], tokenVersion: 0 }),
      User.create({ name: "Support Chat Admin", email: `c-support-admin-${suffix}@example.test`, role: "ADMIN", status: "ACTIVE", emailVerified: true, customPermissions: ["support.manage"], tokenVersion: 0 }),
      User.create({ name: "Chat Cust A", email: `c-a-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Chat Cust B", email: `c-b-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Chat Owner 1", email: `c-o1-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Chat Owner 2", email: `c-o2-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Assigned Rider", email: `c-r1-${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Unassigned Rider", email: `c-r2-${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 })
    ]);

    const makeRiderDocument = (kind: "PROFILE_PHOTO" | "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION") => ({
      documentId: randomBytes(16).toString("hex"),
      kind,
      storagePath: `private/${randomBytes(8).toString("hex")}`,
      originalName: "test-document.png",
      mimeType: "image/png",
      size: 12,
      uploadedAt: new Date()
    });
    const [rest1, rest2, riderProfile1] = await Promise.all([
      Restaurant.create({ ownerId: owner1._id, name: "Chat Grill", address: "10 Grill Rd", status: "APPROVED", isAvailable: true }),
      Restaurant.create({ ownerId: owner2._id, name: "Other Kitchen", address: "20 Other Rd", status: "APPROVED", isAvailable: true }),
      RiderProfile.create({
        userId: riderUser1._id,
        name: "Assigned Rider",
        email: riderUser1.email,
        phone: "+15550003333",
        status: "APPROVED",
        availabilityStatus: "ONLINE",
        profilePhoto: makeRiderDocument("PROFILE_PHOTO"),
        cnicFront: makeRiderDocument("CNIC_FRONT"),
        cnicBack: makeRiderDocument("CNIC_BACK"),
        drivingLicenseImage: makeRiderDocument("LICENSE"),
        vehicleRegistrationDocument: makeRiderDocument("VEHICLE_REGISTRATION"),
        licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      }),
      RiderProfile.create({
        userId: riderUser2._id,
        name: "Unassigned Rider",
        email: riderUser2.email,
        phone: "+15550004444",
        status: "APPROVED",
        availabilityStatus: "ONLINE",
        profilePhoto: makeRiderDocument("PROFILE_PHOTO"),
        cnicFront: makeRiderDocument("CNIC_FRONT"),
        cnicBack: makeRiderDocument("CNIC_BACK"),
        drivingLicenseImage: makeRiderDocument("LICENSE"),
        vehicleRegistrationDocument: makeRiderDocument("VEHICLE_REGISTRATION"),
        licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      })
    ]);

    const order1 = await Order.create({
      customerId: custA._id,
      restaurantId: rest1._id,
      type: "DELIVERY",
      items: [{ menuItemId: new mongoose.Types.ObjectId(), itemName: "Spicy Burger", unitPrice: 1200, quantity: 1, lineTotal: 1200 }],
      subtotal: 1200,
      deliveryFee: 200,
      taxCents: 60,
      discountCents: 0,
      paymentMethod: "STRIPE",
      paymentStatus: "UNPAID",
      status: "PREPARING",
      deliveryAddressSnapshot: { streetAddress: "123 Customer Ave", phone: "+15550001111" }
    });

    await Delivery.create({
      orderId: order1._id,
      restaurantId: rest1._id,
      customerId: custA._id,
      assignedRiderId: riderProfile1._id,
      assignmentStatus: "ACCEPTED",
      deliveryStatus: "ACCEPTED"
    });

    httpServer = createServer(app);
    createNotificationSocket(httpServer);
    await new Promise<void>((resolve, reject) => {
      httpServer!.once("listening", resolve);
      httpServer!.once("error", reject);
      httpServer!.listen(0, "127.0.0.1");
    });
    const baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;

    const csrf = randomBytes(32).toString("base64url");
    const headersFor = (userId: string, json = true) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      ...(json ? { "Content-Type": "application/json" } : {})
    });

    // 1. Verify all 6+ communication flows create/open properly
    const openConv = async (userId: string, body: Record<string, unknown>) => {
      const r = await fetch(`${baseUrl}/api/chat/conversations`, {
        method: "POST",
        headers: headersFor(userId),
        body: JSON.stringify(body)
      });
      return { status: r.status, json: (await r.json()) as any };
    };

    const crRes = await openConv(custA.id, { channelType: "CUSTOMER_RESTAURANT", orderId: order1.id });
    assert(crRes.status === 200, "Customer<->Restaurant open failed.");
    const custRestConvId = crRes.json.data.id;

    const cRiderRes = await openConv(custA.id, { channelType: "CUSTOMER_RIDER", orderId: order1.id });
    assert(cRiderRes.status === 200, "Customer<->AssignedRider open failed.");
    const custRiderConvId = cRiderRes.json.data.id;

    const rRestRes = await openConv(riderUser1.id, { channelType: "RIDER_RESTAURANT", orderId: order1.id });
    assert(rRestRes.status === 200, "AssignedRider<->Restaurant open failed.");
    const riderRestConvId = rRestRes.json.data.id;

    const cSupRes = await openConv(custA.id, { channelType: "CUSTOMER_SUPPORT", subject: "Missing napkins" });
    assert(cSupRes.status === 200, "Customer<->Support open failed.");
    const supportConvId = cSupRes.json.data.id;
    await ChatConversation.updateOne(
      { _id: supportConvId },
      {
        $addToSet: { participantUserIds: restrictedAdmin._id },
        $push: {
          participants: {
            userId: restrictedAdmin._id,
            role: "ADMIN",
            displayName: "Restricted Chat Admin",
            lastReadAt: null,
            lastDeliveredAt: null
          }
        }
      }
    );
    await User.updateOne({ _id: superAdmin._id }, { $set: { status: "SUSPENDED" } });
    const fallbackSupport = await openConv(custB.id, { channelType: "CUSTOMER_SUPPORT", subject: "Fallback authorization" });
    await User.updateOne({ _id: superAdmin._id }, { $set: { status: "ACTIVE" } });
    const fallbackSupportConversation = await ChatConversation.findById(fallbackSupport.json.data.id).lean();
    assert(
      fallbackSupport.status === 200 &&
        fallbackSupportConversation !== null &&
        fallbackSupportConversation?.assignedAdminId?.toString() === supportAdmin.id &&
        fallbackSupportConversation.participantUserIds.some((id) => id.toString() === supportAdmin.id) &&
        !fallbackSupportConversation.participantUserIds.some((id) => id.toString() === restrictedAdmin.id),
      "Support fallback must assign only an admin granted support.manage."
    );

    const oSupRes = await openConv(owner1.id, { channelType: "RESTAURANT_SUPPORT", subject: "Menu help" });
    assert(oSupRes.status === 200, "Restaurant<->Support open failed.");

    const riSupRes = await openConv(riderUser1.id, { channelType: "RIDER_SUPPORT", subject: "Delivery question" });
    assert(riSupRes.status === 200, "Rider<->Support open failed.");

    const adminDirectCust = await openConv(superAdmin.id, { channelType: "ADMIN_DIRECT", targetUserId: custA.id });
    assert(adminDirectCust.status === 200, "SuperAdmin->Customer direct failed.");
    const adminDirectOwner = await openConv(superAdmin.id, { channelType: "ADMIN_DIRECT", targetUserId: owner1.id });
    assert(adminDirectOwner.status === 200, "SuperAdmin->Owner direct failed.");
    const adminDirectRider = await openConv(superAdmin.id, { channelType: "ADMIN_DIRECT", targetUserId: riderUser1.id });
    assert(adminDirectRider.status === 200, "SuperAdmin->Rider direct failed.");

    // 2. Authorization & IDOR & Unassigned Rider Checks
    assert((await fetch(`${baseUrl}/api/chat/conversations`)).status === 401, "Guest list conversations must return 401.");
    assert((await openConv(riderUser2.id, { channelType: "CUSTOMER_RIDER", orderId: order1.id })).status === 403, "Unassigned rider MUST be blocked from Customer<->Rider chat!");
    assert((await openConv(riderUser2.id, { channelType: "RIDER_RESTAURANT", orderId: order1.id })).status === 403, "Unassigned rider MUST be blocked from Rider<->Restaurant chat!");
    assert((await openConv(owner2.id, { channelType: "CUSTOMER_RESTAURANT", targetUserId: custA.id })).status === 403, "Unrelated owner MUST NOT message customer!");
    assert((await openConv(custA.id, { channelType: "ADMIN_DIRECT", targetUserId: custB.id })).status === 403, "Non-admin MUST NOT open ADMIN_DIRECT!");

    const custBMsgs = await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages`, { headers: headersFor(custB.id) });
    assert(custBMsgs.status === 403, "Customer B IDOR on Customer A conversation must return 403.");

    const nonAdminInbox = await fetch(`${baseUrl}/api/chat/admin/inbox`, { headers: headersFor(custA.id) });
    assert(nonAdminInbox.status === 403, "Customer accessing admin support inbox must return 403.");
    const restrictedAdminMessages = await fetch(`${baseUrl}/api/chat/conversations/${supportConvId}/messages`, {
      headers: headersFor(restrictedAdmin.id)
    });
    assert(restrictedAdminMessages.status === 403, "Restricted admin must not read support messages, including legacy participant records.");
    const restrictedAdminSend = await fetch(`${baseUrl}/api/chat/conversations/${supportConvId}/messages`, {
      method: "POST",
      headers: headersFor(restrictedAdmin.id),
      body: JSON.stringify({ body: "Unauthorized support message" })
    });
    assert(restrictedAdminSend.status === 403, "Restricted admin must not send support messages.");
    const restrictedAdminList = await fetch(`${baseUrl}/api/chat/conversations`, { headers: headersFor(restrictedAdmin.id) });
    const restrictedAdminListJson = (await restrictedAdminList.json()) as any;
    assert(
      restrictedAdminList.status === 200 &&
        !restrictedAdminListJson.data.conversations.some((conversation: any) => conversation.id === supportConvId),
      "Restricted admin must not list support conversations from legacy participant records."
    );
    const restrictedAdminUnread = await fetch(`${baseUrl}/api/chat/unread-count`, { headers: headersFor(restrictedAdmin.id) });
    assert(((await restrictedAdminUnread.json()) as any).data.unreadCount === 0, "Restricted admin must not receive support conversation unread counts.");
    assert(
      (await fetch(`${baseUrl}/api/chat/admin/inbox`, { headers: headersFor(restrictedAdmin.id) })).status === 403,
      "Restricted admin must not access the support inbox."
    );

    // Verify private emails never leaked
    assert(!JSON.stringify(crRes.json).includes(custA.email) && !JSON.stringify(crRes.json).includes(owner1.email), "Participant emails leaked in chat DTO!");

    // 3. Socket.IO Auth, Room Isolation, Presence, Typing, Real-Time Delivery, Reconnection & Read Receipts
    let unauthSocketFailed = false;
    await new Promise<void>((resolve) => {
      const s = connectSocket(baseUrl, {
        transports: ["websocket"],
        extraHeaders: { Origin: "http://localhost:3000" },
        reconnection: false
      });
      s.once("connect_error", () => {
        unauthSocketFailed = true;
        s.disconnect();
        resolve();
      });
      s.once("connect", () => {
        s.disconnect();
        resolve();
      });
    });
    assert(unauthSocketFailed, "Unauthenticated Socket.IO connection must be rejected.");

    const sockCustA = await connectAuthedSocket(baseUrl, custA.id);
    const sockOwner = await connectAuthedSocket(baseUrl, owner1.id);
    const sockCustB = await connectAuthedSocket(baseUrl, custB.id);
    const sockRestrictedAdmin = await connectAuthedSocket(baseUrl, restrictedAdmin.id);
    const sockSupportAdmin = await connectAuthedSocket(baseUrl, supportAdmin.id);
    socketsToClose.push(sockCustA, sockOwner, sockCustB, sockRestrictedAdmin, sockSupportAdmin);

    // Unauthorized socket join MUST fail
    const joinBlockedAck: any = await new Promise((resolve) => {
      sockCustB.emit("chat:join", { conversationId: custRestConvId }, resolve);
    });
    assert(joinBlockedAck?.ok === false, "Customer B socket join on private conversation must fail.");
    const restrictedAdminJoinAck: any = await new Promise((resolve) => {
      sockRestrictedAdmin.emit("chat:join", { conversationId: supportConvId }, resolve);
    });
    assert(restrictedAdminJoinAck?.ok === false, "Restricted admin must not join a support conversation through Socket.IO.");
    const supportAdminJoinAck: any = await new Promise((resolve) => {
      sockSupportAdmin.emit("chat:join", { conversationId: supportConvId }, resolve);
    });
    assert(supportAdminJoinAck?.ok === true, "Admin explicitly granted support.manage must join support conversations.");

    // Authorized join
    const joinCustAAck: any = await new Promise((resolve) => {
      sockCustA.emit("chat:join", { conversationId: custRestConvId }, resolve);
    });
    const joinOwnerAck: any = await new Promise((resolve) => {
      sockOwner.emit("chat:join", { conversationId: custRestConvId }, resolve);
    });
    assert(joinCustAAck?.ok === true && joinOwnerAck?.ok === true, "Authorized chat:join failed.");
    assert(joinCustAAck.presence.some((p: any) => p.userId === owner1.id && p.online === true), "Online presence missing on join.");

    let restrictedAdminReceivedSupportMessage = false;
    const markRestrictedSupportMessage = () => { restrictedAdminReceivedSupportMessage = true; };
    sockRestrictedAdmin.on("chat:message:new", markRestrictedSupportMessage);
    process.env.AI_ENABLED = "true";
    setGeminiClientOverride({
      async generateContent() {
        return {
          text: JSON.stringify({
            reply: "Please share the order ID and briefly describe the issue.",
            decision: "ASK_FOLLOW_UP"
          })
        };
      }
    });
    const supportMessagePromise = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Authorized support admin did not receive the support message.")), 3000);
      sockSupportAdmin.once("chat:message:new", (message) => {
        clearTimeout(timer);
        resolve(message);
      });
    });
    const supportMessageResponse = await fetch(`${baseUrl}/api/chat/conversations/${supportConvId}/messages`, {
      method: "POST",
      headers: headersFor(custA.id),
      body: JSON.stringify({ body: "Private support update" })
    });
    assert(supportMessageResponse.status === 201, "Customer support message send failed.");
    const supportMessageEvent = await supportMessagePromise;
    await new Promise((resolve) => setTimeout(resolve, 50));
    sockRestrictedAdmin.off("chat:message:new", markRestrictedSupportMessage);
    assert(supportMessageEvent.body === "Private support update", "Authorized support admin received an unexpected message payload.");
    const supportMessageBody = (await supportMessageResponse.json()) as any;
    assert(
      supportMessageBody.data.assistantMessage?.senderRole === "AI_ASSISTANT" &&
        supportMessageBody.data.assistantMessage.senderName === "BiteWay AI Assistant" &&
        supportMessageBody.data.assistantMessage.body.includes("order ID"),
      "Live support chat did not return an AI follow-up reply."
    );
    setGeminiClientOverride(null);
    process.env.AI_ENABLED = "false";
    assert(!restrictedAdminReceivedSupportMessage, "Support message content leaked to a restricted admin Socket.IO connection.");
    const restrictedUnreadAfterMessage = await fetch(`${baseUrl}/api/chat/unread-count`, { headers: headersFor(restrictedAdmin.id) });
    assert(
      ((await restrictedUnreadAfterMessage.json()) as any).data.unreadCount === 0,
      "Restricted admin received an unread count for a support message."
    );
    assert(
      (await fetch(`${baseUrl}/api/chat/conversations/${supportConvId}/messages`, {
        headers: headersFor(supportAdmin.id)
      })).status === 200,
      "Admin explicitly granted support.manage must read support messages."
    );
    assert(
      (await Notification.countDocuments({ recipientId: restrictedAdmin._id, type: "CHAT_MESSAGE" })) === 0,
      "Restricted admin received a support message notification."
    );

    // Typing indicator
    const typingPromise = new Promise<any>((resolve) => {
      sockOwner.once("chat:typing", resolve);
    });
    sockCustA.emit("chat:typing", { conversationId: custRestConvId, isTyping: true });
    const typingEvt = await typingPromise;
    assert(typingEvt.userId === custA.id && typingEvt.isTyping === true, "Real-time typing indicator failed.");

    // Send message with clientMessageId + duplicate prevention + real-time socket receipt
    const realtimeMsgPromise = new Promise<any>((resolve) => {
      sockOwner.once("chat:message:new", resolve);
    });
    const dupKey = `client-msg-${suffix}`;
    const send1 = await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages`, {
      method: "POST",
      headers: headersFor(custA.id),
      body: JSON.stringify({ body: "Hello restaurant, extra sauce please!", clientMessageId: dupKey })
    });
    assert(send1.status === 201, "Message send failed.");
    const realtimeMsg = await realtimeMsgPromise;
    assert(realtimeMsg.body === "Hello restaurant, extra sauce please!", "Socket real-time message delivery failed.");

    // Duplicate send using same clientMessageId
    const sendDup = await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages`, {
      method: "POST",
      headers: headersFor(custA.id),
      body: JSON.stringify({ body: "Hello restaurant, extra sauce please!", clientMessageId: dupKey })
    });
    assert(sendDup.status === 200 && ((await sendDup.json()) as any).data.duplicate === true, "Duplicate clientMessageId was not ignored.");
    assert((await ChatMessage.countDocuments({ conversationId: custRestConvId })) === 1, "Duplicate message created extra DB record.");

    // Unread count + persistent Notification + Read receipt
    const unreadOwner = await fetch(`${baseUrl}/api/chat/unread-count`, { headers: headersFor(owner1.id) });
    assert(((await unreadOwner.json()) as any).data.unreadCount >= 1, "Owner unread count did not increment.");
    assert((await Notification.countDocuments({ recipientId: owner1._id, type: "CHAT_MESSAGE" })) >= 1, "Chat notification not persisted.");

    const receiptPromise = new Promise<any>((resolve) => {
      sockCustA.once("chat:receipt", resolve);
    });
    const markRead = await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/read`, {
      method: "POST",
      headers: headersFor(owner1.id),
      body: "{}"
    });
    assert(markRead.status === 200, "Mark read failed.");
    const receiptEvt = await receiptPromise;
    assert(receiptEvt.kind === "read" && receiptEvt.userId === owner1.id, "Real-time read receipt event failed.");

    // 4. Offline -> Missed Message -> Reconnect Sync + Pagination
    sockOwner.disconnect();
    const afterStamp = new Date(Date.now() - 10).toISOString();
    await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages`, {
      method: "POST",
      headers: headersFor(custA.id),
      body: JSON.stringify({ body: "Message sent while owner offline" })
    });
    await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages`, {
      method: "POST",
      headers: headersFor(custA.id),
      body: JSON.stringify({ body: "Third message for pagination" })
    });
    const sockOwnerReconnected = await connectAuthedSocket(baseUrl, owner1.id);
    socketsToClose.push(sockOwnerReconnected);
    const syncRes = await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages?after=${encodeURIComponent(afterStamp)}`, {
      headers: headersFor(owner1.id)
    });
    const syncJson = (await syncRes.json()) as any;
    assert(syncJson.data.messages.some((m: any) => m.body === "Message sent while owner offline"), "Reconnect catch-up sync failed.");

    const page1 = await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages?limit=2&page=1`, { headers: headersFor(owner1.id) });
    const page2 = await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages?limit=2&page=2`, { headers: headersFor(owner1.id) });
    const p1 = ((await page1.json()) as any).data;
    const p2 = ((await page2.json()) as any).data;
    assert(p1.messages.length === 2 && p1.pagination.hasNextPage === true && p2.messages.length === 1, "Message pagination failed.");

    // 5. Attachment Security (Spoofed file rejection + Valid PNG + Private Auth Download + Cross-user 403)
    const spoofForm = new FormData();
    spoofForm.append("body", "Spoofed attachment");
    spoofForm.append("attachment", new Blob([Buffer.from("NOT_A_REAL_PNG")], { type: "image/png" }), "evil.png");
    const spoofRes = await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages`, {
      method: "POST",
      headers: headersFor(custA.id, false),
      body: spoofForm
    });
    assert(spoofRes.status === 400, "Spoofed attachment signature must be rejected with 400.");

    const validForm = new FormData();
    validForm.append("body", "Order receipt photo");
    validForm.append("attachment", new Blob([VALID_PNG_BYTES], { type: "image/png" }), "receipt.png");
    const attSend = await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages`, {
      method: "POST",
      headers: headersFor(custA.id, false),
      body: validForm
    });
    assert(attSend.status === 201, "Valid PNG attachment upload failed.");
    const attMsg = ((await attSend.json()) as any).data.message;
    assert(attMsg.attachment?.url, "Attachment URL missing.");

    // Track storageKey for cleanup
    const rawMsgDoc = await ChatMessage.findById(attMsg.id).select("+attachment.storageKey").lean();
    if (rawMsgDoc?.attachment?.storageKey) uploadedKeysToCleanup.push(rawMsgDoc.attachment.storageKey);

    const supportAttachmentForm = new FormData();
    supportAttachmentForm.append("body", "Private support attachment");
    supportAttachmentForm.append("attachment", new Blob([VALID_PNG_BYTES], { type: "image/png" }), "support.png");
    const supportAttachmentSend = await fetch(`${baseUrl}/api/chat/conversations/${supportConvId}/messages`, {
      method: "POST",
      headers: headersFor(custA.id, false),
      body: supportAttachmentForm
    });
    assert(supportAttachmentSend.status === 201, "Support attachment upload failed.");
    const supportAttachmentMessage = ((await supportAttachmentSend.json()) as any).data.message;
    const supportAttachmentRecord = await ChatMessage.findById(supportAttachmentMessage.id)
      .select("+attachment.storageKey")
      .lean();
    if (supportAttachmentRecord?.attachment?.storageKey) uploadedKeysToCleanup.push(supportAttachmentRecord.attachment.storageKey);
    assert(
      (await fetch(`${baseUrl}${supportAttachmentMessage.attachment.url}`, {
        headers: headersFor(restrictedAdmin.id)
      })).status === 403,
      "Restricted admin must not download support attachments."
    );

    // Unauthorized download blocked
    assert((await fetch(`${baseUrl}${attMsg.attachment.url}`)).status === 401, "Unauthenticated attachment download must return 401.");
    assert((await fetch(`${baseUrl}${attMsg.attachment.url}`, { headers: headersFor(custB.id) })).status === 403, "Unauthorized user attachment download must return 403.");

    // Authorized download succeeds with nosniff
    const dlRes = await fetch(`${baseUrl}${attMsg.attachment.url}`, { headers: headersFor(owner1.id) });
    assert(dlRes.status === 200 && dlRes.headers.get("x-content-type-options") === "nosniff", "Authorized attachment download failed.");
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    assert(dlBuf.equals(VALID_PNG_BYTES), "Downloaded attachment bytes corrupted.");

    // 6. Admin Support Inbox: Directory, Assign, Close, Reject Closed Send, Reopen, Report & Hide Message
    const dirRes = await fetch(`${baseUrl}/api/chat/admin/directory`, { headers: headersFor(superAdmin.id) });
    const dirJson = (await dirRes.json()) as any;
    assert(dirRes.status === 200 && !JSON.stringify(dirJson).includes(custA.email), "Admin directory leaked private emails!");

    const inboxRes = await fetch(`${baseUrl}/api/chat/admin/inbox?status=OPEN`, { headers: headersFor(superAdmin.id) });
    assert(inboxRes.status === 200 && ((await inboxRes.json()) as any).data.conversations.some((c: any) => c.id === supportConvId), "Support inbox missing customer support thread.");
    const supportAdminInbox = await fetch(`${baseUrl}/api/chat/admin/inbox`, { headers: headersFor(supportAdmin.id) });
    const supportAdminInboxJson = (await supportAdminInbox.json()) as any;
    assert(
      supportAdminInbox.status === 200 &&
        supportAdminInboxJson.data.admins.some((admin: any) => admin.id === supportAdmin.id) &&
        !supportAdminInboxJson.data.admins.some((admin: any) => admin.id === restrictedAdmin.id),
      "Support inbox must list only administrators authorized for support."
    );
    const assignRestrictedAdmin = await fetch(`${baseUrl}/api/chat/admin/conversations/${supportConvId}`, {
      method: "PATCH",
      headers: headersFor(superAdmin.id),
      body: JSON.stringify({ assignedAdminId: restrictedAdmin.id })
    });
    assert(assignRestrictedAdmin.status === 400, "Support conversation must not be assigned to an admin without support.manage.");

    const closeRes = await fetch(`${baseUrl}/api/chat/admin/conversations/${supportConvId}`, {
      method: "PATCH",
      headers: headersFor(superAdmin.id),
      body: JSON.stringify({ assignedAdminId: superAdmin.id, status: "CLOSED" })
    });
    assert(closeRes.status === 200 && ((await closeRes.json()) as any).data.status === "CLOSED", "Admin close conversation failed.");
    const closedCustomerHistory = await fetch(`${baseUrl}/api/chat/conversations/${supportConvId}/messages`, {
      headers: headersFor(custA.id)
    });
    const closedCustomerList = await fetch(`${baseUrl}/api/chat/conversations?status=CLOSED`, {
      headers: headersFor(custA.id)
    });
    const closedAdminHistory = await fetch(`${baseUrl}/api/chat/conversations/${supportConvId}/messages`, {
      headers: headersFor(supportAdmin.id)
    });
    const closedAdminInbox = await fetch(`${baseUrl}/api/chat/admin/inbox?status=CLOSED`, {
      headers: headersFor(supportAdmin.id)
    });
    assert(closedCustomerHistory.status === 404, "Participants must not access a closed support conversation.");
    assert(
      !((await closedCustomerList.json()) as any).data.conversations.some((conversation: any) => conversation.id === supportConvId),
      "Closed support conversations must disappear from participant chat lists."
    );
    assert(closedAdminHistory.status === 200, "Support admins must retain access to closed conversation history.");
    assert(
      ((await closedAdminInbox.json()) as any).data.conversations.some((conversation: any) => conversation.id === supportConvId),
      "Closed support conversations must remain available in the admin inbox."
    );

    const closedSend = await fetch(`${baseUrl}/api/chat/conversations/${supportConvId}/messages`, {
      method: "POST",
      headers: headersFor(custA.id),
      body: JSON.stringify({ body: "Trying to send on closed chat" })
    });
    assert(closedSend.status === 404, "Participants must not send into a closed conversation.");

    const reopenRes = await fetch(`${baseUrl}/api/chat/admin/conversations/${supportConvId}`, {
      method: "PATCH",
      headers: headersFor(superAdmin.id),
      body: JSON.stringify({ status: "OPEN" })
    });
    assert(reopenRes.status === 200 && ((await reopenRes.json()) as any).data.status === "OPEN", "Admin reopen conversation failed.");

    let supportSocketDisconnected = false;
    const supportSocketDisconnectPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Admin socket remained connected after support permission revocation.")), 3000);
      sockSupportAdmin.once("disconnect", () => {
        clearTimeout(timer);
        supportSocketDisconnected = true;
        resolve();
      });
    });
    const revokeSupportPermission = await fetch(`${baseUrl}/api/admin/users/${supportAdmin.id}`, {
      method: "PATCH",
      headers: headersFor(superAdmin.id),
      body: JSON.stringify({ permissions: ["platform.dashboard"] })
    });
    assert(revokeSupportPermission.status === 200, "Super Admin could not revoke the support-admin permission.");
    await supportSocketDisconnectPromise;
    assert(supportSocketDisconnected && !sockSupportAdmin.connected, "Permission revocation must disconnect already-authorized admin sockets.");

    const reconnectedSupportAdmin = await connectAuthedSocket(baseUrl, supportAdmin.id);
    socketsToClose.push(reconnectedSupportAdmin);
    const revokedAdminJoinAck: any = await new Promise((resolve) => {
      reconnectedSupportAdmin.emit("chat:join", { conversationId: supportConvId }, resolve);
    });
    assert(revokedAdminJoinAck?.ok === false, "Admin whose support.manage permission was revoked must not rejoin support conversations.");

    // Report & Moderation
    const ownerMsgRes = await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages`, {
      method: "POST",
      headers: headersFor(owner1.id),
      body: JSON.stringify({ body: "Inappropriate test message" })
    });
    const ownerMsgId = ((await ownerMsgRes.json()) as any).data.message.id;

    const repRes = await fetch(`${baseUrl}/api/chat/reports`, {
      method: "POST",
      headers: headersFor(custA.id),
      body: JSON.stringify({ conversationId: custRestConvId, messageId: ownerMsgId, reason: "INAPPROPRIATE", details: "Test report" })
    });
    assert(repRes.status === 201, "Submit chat report failed.");
    const reportId = ((await repRes.json()) as any).data.id;

    const modRes = await fetch(`${baseUrl}/api/chat/admin/reports/${reportId}/moderate`, {
      method: "POST",
      headers: headersFor(superAdmin.id),
      body: JSON.stringify({ status: "ACTION_TAKEN", hideMessage: true, resolutionNote: "Verified abuse" })
    });
    assert(modRes.status === 200, "Admin chat moderation failed.");

    const afterModMsgs = await fetch(`${baseUrl}/api/chat/conversations/${custRestConvId}/messages`, { headers: headersFor(custA.id) });
    const afterModList = ((await afterModMsgs.json()) as any).data.messages;
    const moderatedMsg = afterModList.find((m: any) => m.id === ownerMsgId);
    assert(moderatedMsg?.isHiddenByModeration === true && moderatedMsg.body === "[Message hidden by moderation]", "Moderated message was not hidden.");

    assert((await AdminAuditLog.countDocuments({ administratorId: superAdmin._id })) >= 3, "Expected AdminAuditLog entries for admin chat actions.");
    assert((await fetch(`${baseUrl}/api/chat/conversations/${custRiderConvId}/messages`, { headers: headersFor(riderUser1.id) })).status === 200, "Assigned rider access check failed.");

    const orderDelivery = await Delivery.findOne({ orderId: order1._id });
    assert(orderDelivery, "Delivery fixture was not found for completion test.");
    await Delivery.updateOne({ _id: orderDelivery._id }, { $set: { deliveryStatus: "OUT_FOR_DELIVERY" } });
    await completeDelivery(riderUser1.id, orderDelivery._id.toString());

    await ChatConversation.updateOne(
      { _id: custRiderConvId },
      { $set: { status: "OPEN", closedAt: null } }
    );
    const staleOrderChatSend = await fetch(`${baseUrl}/api/chat/conversations/${custRiderConvId}/messages`, {
      method: "POST",
      headers: headersFor(custA.id),
      body: JSON.stringify({ body: "Message after this order was delivered" })
    });
    assert(staleOrderChatSend.status === 404, "Stale open chats for delivered orders must not accept messages.");

    const completedOrderChats = await ChatConversation.find({
      _id: { $in: [custRestConvId, custRiderConvId, riderRestConvId] }
    }).select("status").lean();
    assert(
      completedOrderChats.length === 3 && completedOrderChats.every((conversation) => conversation.status === "CLOSED"),
      "Delivery completion must close all order chat channels."
    );
    assert(
      (await fetch(`${baseUrl}/api/chat/conversations/${custRiderConvId}/messages`, { headers: headersFor(custA.id) })).status === 404 &&
        (await fetch(`${baseUrl}/api/chat/conversations/${custRiderConvId}/messages`, { headers: headersFor(riderUser1.id) })).status === 404,
      "Customer and rider must lose access to the order chat after delivery."
    );
    const reopenedDeliveredChat = await openConv(custA.id, { channelType: "CUSTOMER_RIDER", orderId: order1.id });
    assert(reopenedDeliveredChat.status === 409, "Delivered order chats must not be reopened.");

    console.log("Phase 5 live chat integration, Socket.IO, IDOR, attachment security, and moderation tests passed.");
  } finally {
    for (const s of socketsToClose) {
      try { s.disconnect(); } catch { /* ignore */ }
    }
    setGeminiClientOverride(null);
    if (previousAiEnabled === undefined) delete process.env.AI_ENABLED;
    else process.env.AI_ENABLED = previousAiEnabled;
    for (const key of uploadedKeysToCleanup) {
      await deleteChatAttachment(key);
    }
    await closeNotificationSocket();
    await new Promise<void>((resolve) => {
      if (!httpServer) return resolve();
      httpServer.close(() => resolve());
    });
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
