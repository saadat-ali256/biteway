import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { io as connectSocket } from "socket.io-client";
import app from "../app";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { Delivery } from "../models/Delivery";
import { Notification } from "../models/Notification";
import { OrderCancellationHistory } from "../models/OrderCancellationHistory";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { completeDelivery, getCurrentRiderDelivery, pickupDelivery, startDelivery } from "../services/deliveryExecutionService";
import {
  getNotificationSocket,
  closeNotificationSocket,
  createNotificationSocket,
  disconnectNotificationUser
} from "../services/notificationSocket";
import { updateOwnedRestaurantOrderStatus } from "../services/restaurantOrderService";
import { getCustomerOrderTracking } from "../services/customerTrackingService";
import { confirmCodCollection } from "../services/paymentService";
import { cancelOrder } from "../services/orderCancellationService";
import { setRiderDeliveryLocationConsent } from "../services/riderLocationService";
import {
  createNotification,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead
} from "../services/notificationService";
import {
  notifyAssignmentAccepted,
  notifyAssignmentExhausted,
  notifyAssignmentExpired,
  notifyAssignmentRejected,
  notifyCancellation,
  notifyCashReturn,
  notifyDeliveryStatus,
  notifyOrderPlaced,
  notifyPaymentCollection,
  notifyStripePaymentStatus,
  notifyRegistrationForReview,
  notifyRestaurantOrderStatus,
  notifyRiderOffer
} from "../services/notificationEvents";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function responseJson<T>(response: Response): Promise<T> {
  return response.json() as Promise<T>;
}

function waitFor<T>(
  event: "connect" | "connect_error" | "notification:new" | "order:status" | "delivery:location" | "delivery:location-cleared" | "rider:customer-location-cleared",
  socket: ReturnType<typeof connectSocket>,
  timeout = 5000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Socket event ${event} timed out.`));
    }, timeout);
    const handler = (value: T) => {
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(value);
    };
    socket.once(event, handler);
  });
}

function waitForConnection(socket: ReturnType<typeof connectSocket>, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("connect", onConnect);
      socket.off("connect_error", onError);
      reject(new Error(`Socket connection timed out (${label}).`));
    }, 5000);
    const onConnect = () => {
      clearTimeout(timer);
      socket.off("connect_error", onError);
      resolve();
    };
    const onError = (error: Error) => {
      clearTimeout(timer);
      socket.off("connect", onConnect);
      reject(new Error(`Socket connection failed (${label}): ${error.message}`));
    };
    socket.once("connect", onConnect);
    socket.once("connect_error", onError);
  });
}

async function waitForRoom(socket: { rooms: Set<string> }, room: string): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!socket.rooms.has(room) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert(socket.rooms.has(room), `Authenticated socket did not join the authorized ${room} room.`);
}

async function waitForWebSocket(socket: ReturnType<typeof connectSocket>): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (socket.connected && socket.io.engine?.transport.name === "websocket") return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Authenticated Socket.IO connection did not upgrade to WebSocket.");
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Notification tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");
  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");

  const dbName = `food_delivery_notification_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  const httpServer = createServer(app);
  let listening = false;
  const sockets: ReturnType<typeof connectSocket>[] = [];
  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([
      Notification.init(), Order.init(), Delivery.init(), CustomerDeliveryLocation.init(), AssignmentHistory.init(),
      PaymentHistory.init(), OrderCancellationHistory.init()
    ]);

    const suffix = randomBytes(5).toString("hex");
    const createUser = (role: "CUSTOMER" | "RESTAURANT_OWNER" | "RIDER" | "SUPER_ADMIN", label: string) => User.create({
      name: label,
      email: `notification-${label.toLowerCase().replace(/\s/g, "-")}-${suffix}@example.test`,
      role,
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const [customer, otherCustomer, owner, riderUser, admin] = await Promise.all([
      createUser("CUSTOMER", "Notify Customer"),
      createUser("CUSTOMER", "Other Customer"),
      createUser("RESTAURANT_OWNER", "Notify Owner"),
      createUser("RIDER", "Notify Rider"),
      createUser("SUPER_ADMIN", "Notify Admin")
    ]);
    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: `Notification Kitchen ${suffix}`,
      address: "Private address must not appear in notifications",
      status: "ACTIVE"
    });
    const makeRiderDocument = (kind: "PROFILE_PHOTO" | "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION") => ({
      documentId: randomBytes(16).toString("hex"),
      kind,
      storagePath: `private/${randomBytes(8).toString("hex")}`,
      originalName: "test-document.png",
      mimeType: "image/png",
      size: 12,
      uploadedAt: new Date()
    });
    const rider = await RiderProfile.create({
      userId: riderUser._id,
      name: riderUser.name,
      email: riderUser.email,
      phone: "+15551112222",
      status: "APPROVED",
      availabilityStatus: "ONLINE",
      profilePhoto: makeRiderDocument("PROFILE_PHOTO"),
      cnicFront: makeRiderDocument("CNIC_FRONT"),
      cnicBack: makeRiderDocument("CNIC_BACK"),
      drivingLicenseImage: makeRiderDocument("LICENSE"),
      vehicleRegistrationDocument: makeRiderDocument("VEHICLE_REGISTRATION"),
      licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    });
    const otherRiderUser = await createUser("RIDER", "Other Notify Rider");
    const otherRider = await RiderProfile.create({
      userId: otherRiderUser._id,
      name: otherRiderUser.name,
      email: otherRiderUser.email,
      phone: "+15551112223",
      status: "APPROVED",
      availabilityStatus: "BUSY",
      profilePhoto: makeRiderDocument("PROFILE_PHOTO"),
      cnicFront: makeRiderDocument("CNIC_FRONT"),
      cnicBack: makeRiderDocument("CNIC_BACK"),
      drivingLicenseImage: makeRiderDocument("LICENSE"),
      vehicleRegistrationDocument: makeRiderDocument("VEHICLE_REGISTRATION"),
      licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    });
    const order = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "DELIVERY",
      status: "READY",
      items: [{ itemName: "Notification meal", unitPrice: 1250, quantity: 1 }],
      subtotal: 1250,
      deliveryFee: 0,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.UNPAID
    });
    const delivery = await Delivery.create({
      orderId: order._id,
      restaurantId: restaurant._id,
      customerId: customer._id,
      assignmentStatus: ASSIGNMENT_STATUS.OFFERED,
      deliveryStatus: DELIVERY_STATUS.OFFERED,
      assignmentExpiresAt: new Date(Date.now() + 60_000)
    });
    const assignment = await AssignmentHistory.create({
      deliveryId: delivery._id,
      orderId: order._id,
      riderId: rider._id,
      attemptNumber: 1,
      status: ASSIGNMENT_STATUS.OFFERED,
      expiresAt: new Date(Date.now() + 60_000),
      assignmentSource: "AUTO"
    });

    await notifyOrderPlaced(order._id);
    await notifyOrderPlaced(order._id);
    assert(await Notification.countDocuments({ recipientId: customer._id, dedupeKey: `order:${order.id}:placed` }) === 1, "Duplicate event created duplicate customer notifications.");
    assert(await Notification.countDocuments({ recipientId: owner._id, dedupeKey: `order:${order.id}:placed` }) === 1, "New order was not delivered to its restaurant owner.");
    assert(await Notification.countDocuments({ recipientId: admin._id, dedupeKey: `order:${order.id}:placed` }) === 1, "New order was not delivered to an active administrator.");
    assert(await Notification.countDocuments({ recipientId: otherCustomer._id }) === 0, "Order notification leaked to another customer.");
    const placed = await Notification.findOne({ recipientId: customer._id, dedupeKey: `order:${order.id}:placed` }).lean();
    assert(placed && !JSON.stringify(placed).includes("Private address"), "Notification included private order address details.");

    await notifyRestaurantOrderStatus(order._id, "ACCEPTED");
    await notifyRestaurantOrderStatus(order._id, "PREPARING");
    await notifyRestaurantOrderStatus(order._id, "READY");
    await notifyRiderOffer(assignment._id);
    assert(await Notification.countDocuments({ recipientId: riderUser._id, dedupeKey: `assignment:${assignment.id}:offered` }) === 1, "Rider offer was not targeted to the assigned rider.");
    assert(await Notification.countDocuments({ recipientId: otherCustomer._id, relatedOrderId: order._id }) === 0, "A different customer received a private order notification.");

    await AssignmentHistory.collection.updateOne(
      { _id: assignment._id },
      { $set: { status: ASSIGNMENT_STATUS.ACCEPTED, acceptedAt: new Date() } }
    );
    await notifyAssignmentAccepted(assignment._id);
    assert(await Notification.countDocuments({ recipientId: riderUser._id, dedupeKey: `assignment:${assignment.id}:accepted` }) === 1, "Rider did not receive confirmation of its accepted assignment.");
    await AssignmentHistory.collection.updateOne(
      { _id: assignment._id },
      { $set: { status: ASSIGNMENT_STATUS.REJECTED, rejectedAt: new Date() } }
    );
    await notifyAssignmentRejected(assignment._id);
    await AssignmentHistory.collection.updateOne(
      { _id: assignment._id },
      { $set: { status: ASSIGNMENT_STATUS.TIMED_OUT, timeoutAt: new Date() } }
    );
    await notifyAssignmentExpired(assignment._id);
    await notifyAssignmentExhausted(delivery._id);
    await notifyDeliveryStatus(delivery._id, DELIVERY_STATUS.PICKED_UP);
    await notifyDeliveryStatus(delivery._id, DELIVERY_STATUS.OUT_FOR_DELIVERY);
    await notifyDeliveryStatus(delivery._id, DELIVERY_STATUS.DELIVERED);
    await notifyDeliveryStatus(delivery._id, DELIVERY_STATUS.FAILED, "Road is temporarily closed.");
    assert(await Notification.countDocuments({ recipientId: admin._id, relatedOrderId: order._id }) > 0, "Super Admin did not receive relevant delivery failure or assignment alerts.");

    await PaymentHistory.create({
      orderId: order._id,
      restaurantId: restaurant._id,
      orderReference: order.id.slice(-8).toUpperCase(),
      amount: 1250,
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.COD,
      eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED,
      previousStatus: PAYMENT_STATUS.UNPAID,
      newStatus: PAYMENT_STATUS.PAID,
      occurredAt: new Date(),
      actorId: riderUser._id,
      actorRole: "RIDER",
      idempotencyKey: `notification-collection-${order.id}`
    });
    await notifyPaymentCollection(order._id, PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED);
    const stripeOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "PLACED",
      items: [{ itemName: "Stripe notification meal", unitPrice: 1000, quantity: 1 }],
      subtotal: 1000,
      paymentMethod: PAYMENT_METHOD.STRIPE,
      paymentStatus: PAYMENT_STATUS.PENDING
    });
    await notifyStripePaymentStatus(stripeOrder._id, PAYMENT_STATUS.FAILED, "cs_test_notification_failed");
    await notifyStripePaymentStatus(stripeOrder._id, PAYMENT_STATUS.PAID, "cs_test_notification_paid");
    assert(await Notification.countDocuments({
      recipientId: customer._id,
      type: "PAYMENT_FAILED",
      relatedOrderId: stripeOrder._id
    }) === 1, "Stripe payment failure was not delivered to its customer.");
    assert(await Notification.countDocuments({
      recipientId: customer._id,
      type: "PAYMENT_CONFIRMED",
      relatedOrderId: stripeOrder._id
    }) === 1, "Stripe payment success was not delivered to its customer.");
    const pickupOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "READY",
      items: [{ itemName: "Pickup meal", unitPrice: 800, quantity: 1 }],
      subtotal: 800,
      deliveryFee: 0,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.PAID
    });
    await PaymentHistory.create({
      orderId: pickupOrder._id,
      restaurantId: restaurant._id,
      orderReference: pickupOrder.id.slice(-8).toUpperCase(),
      amount: 800,
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.COD,
      eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED,
      previousStatus: PAYMENT_STATUS.UNPAID,
      newStatus: PAYMENT_STATUS.PAID,
      occurredAt: new Date(),
      actorId: owner._id,
      actorRole: "RESTAURANT_OWNER",
      idempotencyKey: `notification-pickup-collection-${pickupOrder.id}`
    });
    await notifyPaymentCollection(pickupOrder._id, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED);
    assert(await Notification.countDocuments({ recipientId: owner._id, dedupeKey: `payment:${pickupOrder.id}:${PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED}` }) === 1, "Pickup payment event was not sent to its restaurant owner.");
    await PaymentHistory.create({
      orderId: order._id,
      restaurantId: restaurant._id,
      orderReference: order.id.slice(-8).toUpperCase(),
      amount: 1250,
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.COD,
      eventType: PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED,
      previousStatus: PAYMENT_STATUS.PAID,
      newStatus: PAYMENT_STATUS.REFUNDED,
      occurredAt: new Date(),
      actorId: admin._id,
      actorRole: "SUPER_ADMIN",
      reason: "Test return confirmation",
      idempotencyKey: `notification-return-${order.id}`
    });
    await notifyCashReturn(order._id, admin.id);

    const cancellationAt = new Date();
    await AssignmentHistory.collection.updateOne(
      { _id: assignment._id },
      { $set: { status: ASSIGNMENT_STATUS.CANCELLED, cancelledAt: cancellationAt } }
    );
    await OrderCancellationHistory.create({
      orderId: order._id,
      orderReference: order.id.slice(-8).toUpperCase(),
      restaurantId: restaurant._id,
      previousOrderStatus: "READY",
      newOrderStatus: "CANCELLED",
      actorId: owner._id,
      actorRole: "RESTAURANT_OWNER",
      reason: "Notification test cancellation",
      occurredAt: cancellationAt,
      deliveryId: delivery._id,
      deliveryStatusAtCancellation: DELIVERY_STATUS.OFFERED,
      assignmentStatusAtCancellation: ASSIGNMENT_STATUS.OFFERED,
      assignedRiderId: rider._id,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatusAtCancellation: PAYMENT_STATUS.PAID,
      cashReturnStatusAtCancellation: "RETURN_DUE"
    });
    await notifyCancellation(order._id, owner.id);
    assert(await Notification.countDocuments({ recipientId: riderUser._id, dedupeKey: `assignment:${assignment.id}:cancelled` }) === 1, "Cancelled assignment was not delivered to its rider.");
    assert(await Notification.countDocuments({ recipientId: admin._id, dedupeKey: `order:${order.id}:cancelled` }) === 1, "Relevant cancellation was not sent to the Super Admin.");

    const pendingRestaurant = await Restaurant.create({
      ownerId: owner._id,
      name: `Pending Notification Restaurant ${suffix}`,
      address: "Application address",
      status: "PENDING"
    });
    const pendingRiderUser = await createUser("RIDER", "Pending Review Rider");
    const pendingRider = await RiderProfile.create({
      userId: pendingRiderUser._id,
      name: pendingRiderUser.name,
      email: pendingRiderUser.email,
      phone: "+15551113333"
    });
    await notifyRegistrationForReview("RESTAURANT", pendingRestaurant._id);
    await notifyRegistrationForReview("RIDER", pendingRider._id);
    assert(await Notification.countDocuments({ recipientId: admin._id, dedupeKey: `review:restaurant:${pendingRestaurant.id}:created` }) === 1, "Pending restaurant review was not targeted to the Super Admin.");
    assert(await Notification.countDocuments({ recipientId: admin._id, dedupeKey: `review:rider:${pendingRider.id}:created` }) === 1, "Pending rider review was not targeted to the Super Admin.");

    const csrf = randomBytes(32).toString("base64url");
    const authHeaders = (userId: string) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json"
    });
    await new Promise<void>((resolve, reject) => {
      httpServer.once("error", reject);
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    listening = true;
    createNotificationSocket(httpServer);
    const engineCookiePresence: boolean[] = [];
    getNotificationSocket()?.engine.on("connection", (engineSocket) => {
      engineCookiePresence.push(Boolean(engineSocket.request.headers.cookie?.includes(`${ACCESS_COOKIE}=`)));
    });
    const baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;

    const customerListResponse = await fetch(`${baseUrl}/api/notifications?page=1&limit=2`, { headers: authHeaders(customer.id) });
    assert(customerListResponse.status === 200, "Authenticated customer notification listing failed.");
    const customerList = await responseJson<{ data: Array<{ id: string; relatedOrderId: string | null }>; unreadCount: number; pagination: { limit: number; hasNextPage: boolean } }>(customerListResponse);
    assert(customerList.data.length === 2 && customerList.pagination.limit === 2 && customerList.pagination.hasNextPage, "Notification pagination was incorrect.");
    assert(customerList.unreadCount > 0, "Unread count was not computed.");
    const customerNotificationId = customerList.data[0].id;
    const crossRead = await fetch(`${baseUrl}/api/notifications/${customerNotificationId}/read`, {
      method: "PATCH",
      headers: authHeaders(otherCustomer.id),
      body: JSON.stringify({})
    });
    assert(crossRead.status === 404, "Another user accessed a notification through its ID.");
    const invalidQuery = await fetch(`${baseUrl}/api/notifications?read=maybe`, { headers: authHeaders(customer.id) });
    assert(invalidQuery.status === 400, "Invalid notification filter was accepted.");
    const missingCsrf = await fetch(`${baseUrl}/api/notifications/read-all`, {
      method: "POST",
      headers: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(customer.id, 0)}`, "Content-Type": "application/json" },
      body: JSON.stringify({})
    });
    assert(missingCsrf.status === 403, "Notification mutation succeeded without CSRF protection.");
    const unauthenticated = await fetch(`${baseUrl}/api/notifications`);
    assert(unauthenticated.status === 401, "Unauthenticated notification listing was allowed.");

    const readResponse = await fetch(`${baseUrl}/api/notifications/${customerNotificationId}/read`, {
      method: "PATCH",
      headers: authHeaders(customer.id),
      body: JSON.stringify({})
    });
    assert(readResponse.status === 200, "Recipient could not mark a notification as read.");
    const readPayload = await responseJson<{ data: { isRead: boolean; readAt: string | null }; unreadCount: number }>(readResponse);
    assert(readPayload.data.isRead && readPayload.data.readAt && readPayload.unreadCount === customerList.unreadCount - 1, "Read state or unread counter was incorrect.");
    const markAllResponse = await fetch(`${baseUrl}/api/notifications/read-all`, {
      method: "POST",
      headers: authHeaders(customer.id),
      body: JSON.stringify({})
    });
    assert(markAllResponse.status === 200 && (await responseJson<{ data: { unreadCount: number } }>(markAllResponse)).data.unreadCount === 0, "Mark all as read failed.");
    assert((await listNotifications(customer.id, {})).unreadCount === 0, "Mark all as read was not persisted.");

    await createNotification({
      recipientId: customer._id,
      recipientRole: "CUSTOMER",
      type: "ORDER_STATUS",
      title: "Offline notification",
      message: "This event happened while the customer was offline.",
      relatedEntityType: "ORDER",
      relatedEntityId: order._id,
      relatedOrderId: order._id,
      link: `/orders/${order.id}`,
      dedupeKey: `notification-offline:${order.id}`
    });
    const offlineFallback = await fetch(`${baseUrl}/api/notifications?limit=1`, { headers: authHeaders(customer.id) });
    assert(offlineFallback.status === 200 && (await responseJson<{ data: Array<{ title: string }> }>(offlineFallback)).data[0].title === "Offline notification", "Offline notification was not retrievable from persistent history.");

    let customerSocket = connectSocket(baseUrl, {
      autoConnect: false,
      withCredentials: true,
      transports: ["polling", "websocket"],
      reconnection: false,
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(customer.id, 0)}` }
    });
    sockets.push(customerSocket);
    const customerConnected = waitForConnection(customerSocket, "customer initial");
    customerSocket.connect();
    await customerConnected;
    await waitForWebSocket(customerSocket);
    const serverSocket = getNotificationSocket()?.sockets.sockets.get(customerSocket.id!);
    assert(serverSocket?.rooms.has(`user:${customer.id}`), "Authenticated socket did not join its server-derived user room.");
    assert(serverSocket?.rooms.has("role:CUSTOMER"), "Authenticated socket did not join its server-derived role room.");
    assert(!serverSocket?.rooms.has(`user:${otherCustomer.id}`), "Socket was assigned to another user's room.");
    customerSocket.emit("join-room", `user:${otherCustomer.id}`);
    customerSocket.emit("join-room", "role:SUPER_ADMIN");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert(!serverSocket?.rooms.has(`user:${otherCustomer.id}`), "Client could join an arbitrary private room.");
    assert(!serverSocket?.rooms.has("role:SUPER_ADMIN"), "Client could join an arbitrary role room.");

    const otherCustomerSocket = connectSocket(baseUrl, {
      autoConnect: false,
      withCredentials: true,
      transports: ["polling", "websocket"],
      reconnection: false,
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(otherCustomer.id, 0)}` }
    });
    sockets.push(otherCustomerSocket);
    const otherConnected = waitForConnection(otherCustomerSocket, "other customer");
    otherCustomerSocket.connect();
    await otherConnected;
    await waitForWebSocket(otherCustomerSocket);
    let crossRecipientEventReceived = false;
    otherCustomerSocket.on("notification:new", () => { crossRecipientEventReceived = true; });

    const ownerSocket = connectSocket(baseUrl, {
      autoConnect: false,
      withCredentials: true,
      transports: ["polling", "websocket"],
      reconnection: false,
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(owner.id, 0)}` }
    });
    sockets.push(ownerSocket);
    const ownerConnected = waitForConnection(ownerSocket, "restaurant owner");
    ownerSocket.connect();
    await ownerConnected;
    await waitForWebSocket(ownerSocket);
    const ownerServerSocket = getNotificationSocket()?.sockets.sockets.get(ownerSocket.id!);
    assert(ownerServerSocket, "Restaurant owner socket was not registered.");
    await waitForRoom(ownerServerSocket, `restaurant:${restaurant.id}`);

    const riderSocket = connectSocket(baseUrl, {
      autoConnect: false,
      withCredentials: true,
      transports: ["polling", "websocket"],
      reconnection: false,
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(riderUser.id, 0)}` }
    });
    sockets.push(riderSocket);
    const riderConnected = waitForConnection(riderSocket, "rider");
    riderSocket.connect();
    await riderConnected;
    await waitForWebSocket(riderSocket);
    const riderServerSocket = getNotificationSocket()?.sockets.sockets.get(riderSocket.id!);
    assert(riderServerSocket, "Rider socket was not registered.");
    await waitForRoom(riderServerSocket, `rider:${rider.id}`);

    const riderSecondSocket = connectSocket(baseUrl, {
      autoConnect: false,
      withCredentials: true,
      transports: ["polling", "websocket"],
      reconnection: false,
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(riderUser.id, 0)}` }
    });
    sockets.push(riderSecondSocket);
    const riderSecondConnected = waitForConnection(riderSecondSocket, "rider second session");
    riderSecondSocket.connect();
    await riderSecondConnected;
    await waitForWebSocket(riderSecondSocket);

    const otherRiderSocket = connectSocket(baseUrl, {
      autoConnect: false,
      withCredentials: true,
      transports: ["polling", "websocket"],
      reconnection: false,
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(otherRiderUser.id, 0)}` }
    });
    sockets.push(otherRiderSocket);
    const otherRiderConnected = waitForConnection(otherRiderSocket, "unrelated rider");
    otherRiderSocket.connect();
    await otherRiderConnected;
    await waitForWebSocket(otherRiderSocket);

    const adminSocket = connectSocket(baseUrl, {
      autoConnect: false,
      withCredentials: true,
      transports: ["polling", "websocket"],
      reconnection: false,
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(admin.id, 0)}` }
    });
    sockets.push(adminSocket);
    const adminConnected = waitForConnection(adminSocket, "admin");
    adminSocket.connect();
    await adminConnected;
    await waitForWebSocket(adminSocket);
    const adminServerSocket = getNotificationSocket()?.sockets.sockets.get(adminSocket.id!);
    assert(adminServerSocket?.rooms.has("role:SUPER_ADMIN"), "Verified Super Admin was not assigned its role room.");

    const realtimeOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "DELIVERY",
      status: "PLACED",
      items: [{ itemName: "WebSocket order meal", unitPrice: 1100, quantity: 1 }],
      subtotal: 1100,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.UNPAID
    });
    const ownerOrderEvent = waitFor<{ type: string }>("notification:new", ownerSocket);
    const adminOrderEvent = waitFor<{ type: string }>("notification:new", adminSocket);
    await notifyOrderPlaced(realtimeOrder._id);
    assert((await ownerOrderEvent).type === "ORDER_PLACED", "Restaurant owner did not receive a live new-order notification.");
    assert((await adminOrderEvent).type === "ORDER_PLACED", "Administrator did not receive a live new-order notification.");

    const riderDelivery = await Delivery.create({
      orderId: realtimeOrder._id,
      restaurantId: restaurant._id,
      customerId: customer._id,
      assignmentStatus: ASSIGNMENT_STATUS.OFFERED,
      deliveryStatus: DELIVERY_STATUS.OFFERED,
      assignmentExpiresAt: new Date(Date.now() + 60_000)
    });
    const riderAssignment = await AssignmentHistory.create({
      deliveryId: riderDelivery._id,
      orderId: realtimeOrder._id,
      riderId: rider._id,
      attemptNumber: 1,
      status: ASSIGNMENT_STATUS.OFFERED,
      expiresAt: new Date(Date.now() + 60_000),
      assignmentSource: "AUTO"
    });
    const riderAssignmentEvent = waitFor<{ type: string; relatedEntityId: string }>("notification:new", riderSocket);
    await notifyRiderOffer(riderAssignment._id);
    const liveAssignment = await riderAssignmentEvent;
    assert(liveAssignment.type === "RIDER_ASSIGNMENT" && liveAssignment.relatedEntityId === riderAssignment.id, "Rider did not receive its live assignment notification.");

    const trackedOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "DELIVERY",
      status: "PLACED",
      items: [{ itemName: "Live status meal", unitPrice: 900, quantity: 1 }],
      subtotal: 900,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.UNPAID
    });
    const trackedDelivery = await Delivery.create({
      orderId: trackedOrder._id,
      restaurantId: restaurant._id,
      customerId: customer._id,
      assignmentStatus: ASSIGNMENT_STATUS.PENDING,
      deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
      isActive: true
    });
    const orderStatusEvent = waitFor<{ orderId: string; orderStatus: string }>("order:status", customerSocket);
    await updateOwnedRestaurantOrderStatus(owner.id, trackedOrder.id, "ACCEPTED");
    const statusPayload = await orderStatusEvent;
    assert(statusPayload.orderId === trackedOrder.id && statusPayload.orderStatus === "ACCEPTED", "Customer order status was not streamed after the restaurant transition.");
    assert((await Order.findById(trackedOrder.id).lean())?.status === "ACCEPTED", "Streamed order status did not match persisted order state.");
    let crossRecipientStatusReceived = false;
    let crossRecipientLocationReceived = false;
    otherCustomerSocket.on("order:status", () => { crossRecipientStatusReceived = true; });
    otherCustomerSocket.on("delivery:location", () => { crossRecipientLocationReceived = true; });
    const locationEvent = waitFor<{ orderId: string; latitude: number; longitude: number }>("delivery:location", customerSocket);
    const availabilityConsentResponse = await fetch(`${baseUrl}/api/rider/location-consent`, {
      method: "PATCH",
      headers: authHeaders(riderUser.id),
      body: JSON.stringify({ enabled: true })
    });
    assert(availabilityConsentResponse.status === 200, "Online rider could not separately consent to availability location.");
    const availabilityLocationResponse = await fetch(`${baseUrl}/api/rider/availability/location`, {
      method: "POST",
      headers: authHeaders(riderUser.id),
      body: JSON.stringify({ latitude: 40.7128, longitude: -74.006 })
    });
    assert(availabilityLocationResponse.status === 200, "Consenting rider could not update dispatch availability location.");
    await RiderProfile.updateOne(
      { _id: rider._id },
      { $set: { availabilityStatus: "BUSY" }, $unset: { availabilityLocation: "" } }
    );
    await Delivery.collection.updateOne({ _id: trackedDelivery._id }, {
      $set: { assignedRiderId: rider._id, assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED, deliveryStatus: DELIVERY_STATUS.ACCEPTED }
    });
    const consentResponse = await fetch(`${baseUrl}/api/rider/deliveries/${trackedDelivery.id}/location-consent`, {
      method: "PATCH",
      headers: authHeaders(riderUser.id),
      body: JSON.stringify({ enabled: true })
    });
    assert(consentResponse.status === 200, "Assigned rider could not separately consent to customer order tracking.");
    const unauthorizedOrderConsent = await fetch(`${baseUrl}/api/rider/deliveries/${trackedDelivery.id}/location-consent`, {
      method: "PATCH",
      headers: authHeaders(otherRiderUser.id),
      body: JSON.stringify({ enabled: true })
    });
    assert(unauthorizedOrderConsent.status === 404, "A different rider enabled location sharing for another rider's delivery.");
    const locationResponse = await fetch(`${baseUrl}/api/rider/deliveries/${trackedDelivery.id}/location`, {
      method: "POST",
      headers: authHeaders(riderUser.id),
      body: JSON.stringify({ latitude: 40.7128, longitude: -74.006 })
    });
    assert(locationResponse.status === 200, "Authenticated rider location update was rejected.");
    const locationPayload = await locationEvent;
    assert(locationPayload.orderId === trackedOrder.id && locationPayload.latitude === 40.7128 && locationPayload.longitude === -74.006, "Consented rider location was not streamed for the assigned delivery.");
    const trackingSnapshot = await getCustomerOrderTracking(customer.id, trackedOrder.id);
    assert(
      trackingSnapshot.riderLocation?.latitude === locationPayload.latitude
        && trackingSnapshot.riderLocation.longitude === locationPayload.longitude
        && trackingSnapshot.riderLocation.updatedAt instanceof Date,
      "Customer tracking API did not return the fresh persisted rider location."
    );
    const consentRevocationClear = waitFor<{ orderId: string }>("delivery:location-cleared", customerSocket);
    const revokeConsentResponse = await fetch(`${baseUrl}/api/rider/deliveries/${trackedDelivery.id}/location-consent`, {
      method: "PATCH",
      headers: authHeaders(riderUser.id),
      body: JSON.stringify({ enabled: false })
    });
    assert(revokeConsentResponse.status === 200, "Rider could not revoke order-specific location consent.");
    assert((await consentRevocationClear).orderId === trackedOrder.id, "Consent revocation did not clear the matching customer's location.");
    assert((await getCustomerOrderTracking(customer.id, trackedOrder.id)).riderLocation === null, "Customer tracking retained location after consent revocation.");
    let revokedLocationEvents = 0;
    const observeRevokedLocation = () => { revokedLocationEvents += 1; };
    customerSocket.on("delivery:location", observeRevokedLocation);
    const revokedLocationResponse = await fetch(`${baseUrl}/api/rider/deliveries/${trackedDelivery.id}/location`, {
      method: "POST",
      headers: authHeaders(riderUser.id),
      body: JSON.stringify({ latitude: 40.7128, longitude: -74.006 })
    });
    assert(revokedLocationResponse.status === 403, "Location updates continued after order-specific consent was revoked.");
    await new Promise((resolve) => setTimeout(resolve, 50));
    customerSocket.off("delivery:location", observeRevokedLocation);
    assert(revokedLocationEvents === 0, "A location event was broadcast after order-specific consent revocation.");
    const renewConsentResponse = await fetch(`${baseUrl}/api/rider/deliveries/${trackedDelivery.id}/location-consent`, {
      method: "PATCH",
      headers: authHeaders(riderUser.id),
      body: JSON.stringify({ enabled: true })
    });
    assert(renewConsentResponse.status === 200, "Rider could not renew order-specific location consent.");
    await CustomerDeliveryLocation.create({
      orderId: trackedOrder._id,
      customerId: customer._id,
      location: { type: "Point", coordinates: [-73.9857, 40.7484] },
      consentedAt: new Date(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    });
    const currentDeliveryBeforeWithdrawal = await fetch(`${baseUrl}/api/rider/deliveries/current`, {
      headers: authHeaders(riderUser.id)
    });
    const currentDeliveryBeforePayload = await responseJson<{ data: { orderId: string; destinationLocation: { latitude: number; longitude: number } | null } }>(currentDeliveryBeforeWithdrawal);
    assert(
      currentDeliveryBeforeWithdrawal.status === 200 &&
      currentDeliveryBeforePayload.data.orderId === trackedOrder.id &&
      currentDeliveryBeforePayload.data.destinationLocation?.latitude === 40.7484 &&
      currentDeliveryBeforePayload.data.destinationLocation.longitude === -73.9857,
      "Assigned rider could not retrieve a consented customer destination before withdrawal."
    );
    const unrelatedRiderCurrent = await fetch(`${baseUrl}/api/rider/deliveries/current`, {
      headers: authHeaders(otherRiderUser.id)
    });
    assert(
      unrelatedRiderCurrent.status === 200 &&
      (await responseJson<{ data: unknown }>(unrelatedRiderCurrent)).data === null,
      "An unrelated rider received another rider's current delivery."
    );
    const deniedWithdrawal = await fetch(`${baseUrl}/api/orders/${trackedOrder.id}/delivery-location`, {
      method: "DELETE",
      headers: authHeaders(otherCustomer.id)
    });
    assert(deniedWithdrawal.status === 404, "An unrelated customer withdrew another customer's delivery location.");
    assert(await CustomerDeliveryLocation.exists({ orderId: trackedOrder._id }), "Unauthorized withdrawal deleted the customer's delivery location.");

    let unrelatedLocationClears = 0;
    const countUnrelatedLocationClear = () => { unrelatedLocationClears += 1; };
    for (const socket of [customerSocket, otherCustomerSocket, ownerSocket, otherRiderSocket, adminSocket]) {
      socket.on("rider:customer-location-cleared", countUnrelatedLocationClear);
    }
    const firstRiderClear = waitFor<{ orderId: string; updatedAt: string }>("rider:customer-location-cleared", riderSocket);
    const secondRiderClear = waitFor<{ orderId: string; updatedAt: string }>("rider:customer-location-cleared", riderSecondSocket);
    const withdrawalResponse = await fetch(`${baseUrl}/api/orders/${trackedOrder.id}/delivery-location`, {
      method: "DELETE",
      headers: authHeaders(customer.id)
    });
    assert(withdrawalResponse.status === 200, "Customer could not withdraw delivery-location consent.");
    const [firstClear, secondClear] = await Promise.all([firstRiderClear, secondRiderClear]);
    for (const clearEvent of [firstClear, secondClear]) {
      assert(
        clearEvent.orderId === trackedOrder.id &&
        !Number.isNaN(Date.parse(clearEvent.updatedAt)) &&
        !("latitude" in clearEvent) &&
        !("longitude" in clearEvent),
        "Assigned rider location-clear event had invalid data or included coordinates."
      );
    }
    assert(!(await CustomerDeliveryLocation.exists({ orderId: trackedOrder._id })), "Customer withdrawal left stored destination coordinates.");
    const currentDeliveryAfterWithdrawal = await fetch(`${baseUrl}/api/rider/deliveries/current`, {
      headers: authHeaders(riderUser.id)
    });
    const currentDeliveryAfterPayload = await responseJson<{ data: { orderId: string; destinationLocation: unknown } }>(currentDeliveryAfterWithdrawal);
    assert(
      currentDeliveryAfterWithdrawal.status === 200 &&
      currentDeliveryAfterPayload.data.orderId === trackedOrder.id &&
      currentDeliveryAfterPayload.data.destinationLocation === null,
      "Rider's authoritative current-delivery response retained withdrawn coordinates."
    );
    await new Promise((resolve) => setTimeout(resolve, 75));
    for (const socket of [customerSocket, otherCustomerSocket, ownerSocket, otherRiderSocket, adminSocket]) {
      socket.off("rider:customer-location-cleared", countUnrelatedLocationClear);
    }
    assert(unrelatedLocationClears === 0, "Customer-location withdrawal was broadcast to an unrelated socket.");

    await CustomerDeliveryLocation.create({
      orderId: trackedOrder._id,
      customerId: customer._id,
      location: { type: "Point", coordinates: [-73.9857, 40.7484] },
      consentedAt: new Date(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    });
    riderSecondSocket.io
      .reconnection(true)
      .reconnectionAttempts(3)
      .reconnectionDelay(500)
      .reconnectionDelayMax(500);
    riderSecondSocket.io.opts.extraHeaders = {
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(riderUser.id, 0)}`
    };
    const secondSessionDisconnected = new Promise<void>((resolve) => riderSecondSocket.once("disconnect", () => resolve()));
    const riderSessionReconnect = waitForConnection(riderSecondSocket, "rider session after customer withdrawal");
    const currentRiderSecondSocket = getNotificationSocket()?.sockets.sockets.get(riderSecondSocket.id!);
    assert(currentRiderSecondSocket, "Rider second session was missing before simulated network interruption.");
    currentRiderSecondSocket.conn.close();
    await secondSessionDisconnected;
    const disconnectedSessionClear = waitFor<{ orderId: string }>("rider:customer-location-cleared", riderSocket);
    const secondWithdrawalResponse = await fetch(`${baseUrl}/api/orders/${trackedOrder.id}/delivery-location`, {
      method: "DELETE",
      headers: authHeaders(customer.id)
    });
    assert(secondWithdrawalResponse.status === 200, "Customer could not withdraw location while a rider session was disconnected.");
    assert((await disconnectedSessionClear).orderId === trackedOrder.id, "Connected rider session missed the withdrawal event.");
    await riderSessionReconnect;
    await waitForWebSocket(riderSecondSocket);
    const riderReconnectedServerSocket = getNotificationSocket()?.sockets.sockets.get(riderSecondSocket.id!);
    assert(riderReconnectedServerSocket?.rooms.has(`user:${riderUser.id}`), "Reconnected rider did not join the authenticated user room.");
    const reconnectCurrentDelivery = await fetch(`${baseUrl}/api/rider/deliveries/current`, {
      headers: authHeaders(riderUser.id)
    });
    const reconnectDeliveryPayload = await responseJson<{ data: { destinationLocation: unknown } }>(reconnectCurrentDelivery);
    assert(
      reconnectCurrentDelivery.status === 200 &&
      reconnectDeliveryPayload.data.destinationLocation === null,
      "Reconnected rider session retrieved withdrawn destination coordinates."
    );
    const crossCustomerTracking = await fetch(`${baseUrl}/api/orders/${trackedOrder.id}/delivery`, {
      headers: authHeaders(otherCustomer.id)
    });
    assert(crossCustomerTracking.status === 404, "Another customer accessed the rider location for an unrelated order.");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert(!crossRecipientStatusReceived, "Order status was broadcast to a different customer.");
    assert(!crossRecipientLocationReceived, "Rider location was broadcast to a different customer.");

    const realtimeEvent = waitFor<{ id: string }>("notification:new", customerSocket);
    await createNotification({
      recipientId: customer._id,
      recipientRole: "CUSTOMER",
      type: "ORDER_STATUS",
      title: "Live notification",
      message: "Socket update contains only this recipient's notification.",
      relatedEntityType: "ORDER",
      relatedEntityId: order._id,
      relatedOrderId: order._id,
      link: `/orders/${order.id}`,
      dedupeKey: `notification-live:${order.id}`
    });
    const livePayload = await realtimeEvent;
    assert(typeof livePayload.id === "string", "Realtime event did not include a persisted notification.");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert(!crossRecipientEventReceived, "Realtime event was broadcast to a different customer.");

    let duplicateEventCount = 0;
    const observeDuplicate = (notification: { title: string }) => {
      if (notification.title === "Reconnect dedupe event") duplicateEventCount += 1;
    };
    customerSocket.on("notification:new", observeDuplicate);
    const dedupedNotification = {
      recipientId: customer._id,
      recipientRole: "CUSTOMER" as const,
      type: "ORDER_STATUS" as const,
      title: "Reconnect dedupe event",
      message: "Only the first durable event should be emitted.",
      relatedEntityType: "ORDER" as const,
      relatedEntityId: trackedOrder._id,
      relatedOrderId: trackedOrder._id,
      link: `/orders/${trackedOrder.id}`,
      dedupeKey: `notification-reconnect-dedupe:${trackedOrder.id}`
    };
    const firstDelivery = waitFor<{ id: string }>("notification:new", customerSocket);
    const firstRecord = await createNotification(dedupedNotification);
    assert((await firstDelivery).id === firstRecord.id, "New notification was not emitted to its authenticated socket.");
    const duplicateRecord = await createNotification(dedupedNotification);
    await new Promise((resolve) => setTimeout(resolve, 50));
    customerSocket.off("notification:new", observeDuplicate);
    assert(duplicateRecord.id === firstRecord.id && duplicateEventCount === 1, "Duplicate notification creation emitted a second socket event.");

    const previousSocketId = customerSocket.id;
    customerSocket.io
      .reconnection(true)
      .reconnectionAttempts(3)
      .reconnectionDelay(50)
      .reconnectionDelayMax(100);
    customerSocket.io.opts.extraHeaders = {
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(customer.id, 0)}`
    };
    const transportClosed = new Promise<void>((resolve) => customerSocket.once("disconnect", () => resolve()));
    const reconnecting = waitForConnection(customerSocket, "customer automatic reconnect after network interruption");
    const currentServerSocket = getNotificationSocket()?.sockets.sockets.get(customerSocket.id!);
    assert(currentServerSocket, "Connected customer socket was missing from the server before interruption.");
    currentServerSocket.conn.close();
    await transportClosed;
    try {
      await reconnecting;
    } catch (error) {
      console.error("Socket reconnect cookie-presence diagnostic:", JSON.stringify(engineCookiePresence));
      throw error;
    }
    await waitForWebSocket(customerSocket);
    assert(customerSocket.id !== previousSocketId, "Socket transport interruption did not establish a new authenticated session.");
    const reconnectedServerSocket = getNotificationSocket()?.sockets.sockets.get(customerSocket.id!);
    assert(reconnectedServerSocket?.rooms.has(`user:${customer.id}`), "Automatically reconnected WebSocket did not rejoin its authenticated user room.");
    assert(!reconnectedServerSocket?.rooms.has(`user:${otherCustomer.id}`), "Automatically reconnected WebSocket joined another customer's room.");
    const resumedOrderStatus = waitFor<{ orderId: string; orderStatus: string }>("order:status", customerSocket);
    await updateOwnedRestaurantOrderStatus(owner.id, trackedOrder.id, "PREPARING");
    const resumedStatusPayload = await resumedOrderStatus;
    assert(resumedStatusPayload.orderId === trackedOrder.id && resumedStatusPayload.orderStatus === "PREPARING", "Order-specific status event did not resume after authenticated reconnection.");
    assert((await Order.findById(trackedOrder.id).lean())?.status === "PREPARING", "Reconnected order-status event did not match persisted order state.");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert(!crossRecipientStatusReceived, "Order-specific status event reached an unrelated customer's socket after reconnection.");
    const afterReconnectEvent = waitFor<{ id: string }>("notification:new", customerSocket);
    const afterReconnectRecord = await createNotification({
      ...dedupedNotification,
      title: "After reconnect",
      message: "The authenticated customer socket remained usable after reconnect.",
      dedupeKey: `notification-after-reconnect:${trackedOrder.id}`
    });
    assert((await afterReconnectEvent).id === afterReconnectRecord.id, "Customer did not receive notifications after automatic WebSocket reconnection.");

    await Delivery.updateOne({ _id: trackedDelivery._id }, { $unset: { riderLocation: "" } });
    const resumedLocationEvent = waitFor<{
      orderId: string;
      latitude: number;
      longitude: number;
      updatedAt: string;
    }>("delivery:location", customerSocket);
    const resumedLocationResponse = await fetch(`${baseUrl}/api/rider/deliveries/${trackedDelivery.id}/location`, {
      method: "POST",
      headers: authHeaders(riderUser.id),
      body: JSON.stringify({ latitude: 40.7128, longitude: -74.006 })
    });
    assert(resumedLocationResponse.status === 200, "Authenticated rider location update failed after reconnect.");
    const resumedLocation = await resumedLocationEvent;
    assert(
      resumedLocation.orderId === trackedOrder.id &&
      resumedLocation.latitude === 40.7128 &&
      resumedLocation.longitude === -74.006 &&
      !Number.isNaN(Date.parse(resumedLocation.updatedAt)),
      "Location event after reconnect did not match the rider's active order."
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert(!crossRecipientLocationReceived, "Reconnected location event reached another customer's socket.");

    await updateOwnedRestaurantOrderStatus(owner.id, trackedOrder.id, "READY");
    await pickupDelivery(riderUser.id, trackedDelivery.id);
    await startDelivery(riderUser.id, trackedDelivery.id);
    await CustomerDeliveryLocation.create({
      orderId: trackedOrder._id,
      customerId: customer._id,
      location: { type: "Point", coordinates: [-73.9857, 40.7484] },
      consentedAt: new Date(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    });
    await confirmCodCollection(riderUser.id, trackedDelivery.id, { collectedAmount: trackedOrder.subtotal });
    let postCompletionLocationEvents = 0;
    const observePostCompletionLocation = () => { postCompletionLocationEvents += 1; };
    customerSocket.on("delivery:location", observePostCompletionLocation);
    const clearedLocationEvent = waitFor<{ orderId: string; updatedAt: string }>("delivery:location-cleared", customerSocket);
    const completedDelivery = await completeDelivery(riderUser.id, trackedDelivery.id);
    assert(completedDelivery.deliveryStatus === DELIVERY_STATUS.DELIVERED, "Test-only COD delivery did not complete.");
    const clearedLocation = await clearedLocationEvent;
    assert(clearedLocation.orderId === trackedOrder.id && !Number.isNaN(Date.parse(clearedLocation.updatedAt)), "Delivery completion did not clear the matching customer's live location.");
    assert(
      !(await Delivery.findById(trackedDelivery.id).select("+riderLocation").lean())?.riderLocation &&
      !(await CustomerDeliveryLocation.exists({ orderId: trackedOrder._id })),
      "Completing delivery did not clear stored order-scoped rider and customer locations."
    );
    assert(
      await getCurrentRiderDelivery(riderUser.id) === null,
      "Completed delivery remained available through the rider's current-delivery API."
    );
    const postCompletionLocationResponse = await fetch(`${baseUrl}/api/rider/location`, {
      method: "POST",
      headers: authHeaders(riderUser.id),
      body: JSON.stringify({ latitude: 40.7128, longitude: -74.006 })
    });
    assert(postCompletionLocationResponse.status === 200, "Online rider's post-delivery availability location was unexpectedly rejected.");
    await new Promise((resolve) => setTimeout(resolve, 100));
    customerSocket.off("delivery:location", observePostCompletionLocation);
    assert(postCompletionLocationEvents === 0, "Rider location was broadcast for a completed delivery.");
    assert(!(await CustomerDeliveryLocation.exists({ orderId: trackedOrder._id })), "Post-delivery update recreated customer delivery location.");
    assert(
      Boolean((await RiderProfile.findById(rider._id).select("+availabilityLocation").lean())?.availabilityLocation?.updatedAt),
      "Post-completion availability update did not persist in its dispatch-only location field."
    );
    assert(
      !(await Delivery.findById(trackedDelivery.id).select("+riderLocation").lean())?.riderLocation,
      "Post-completion availability updates repopulated the completed delivery's customer location."
    );
    assert(!crossRecipientLocationReceived, "Another customer's socket received a location event after delivery completion.");
    const completedTracking = await getCustomerOrderTracking(customer.id, trackedOrder.id);
    assert(
      completedTracking.orderStatus === "DELIVERED" &&
      completedTracking.riderLocation === null &&
      completedTracking.deliveryLocation === null,
      "Customer tracking exposed location after delivery completion."
    );

    const cancellationOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "DELIVERY",
      status: "ACCEPTED",
      items: [{ itemName: "Cancellation tracking meal", unitPrice: 100, quantity: 1 }],
      subtotal: 100,
      deliveryFee: 0,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.UNPAID
    });
    await RiderProfile.updateOne(
      { _id: rider._id },
      { $set: { availabilityStatus: "BUSY" }, $unset: { availabilityLocation: "" } }
    );
    const cancellationDelivery = await Delivery.create({
      orderId: cancellationOrder._id,
      restaurantId: restaurant._id,
      customerId: customer._id,
      assignedRiderId: rider._id,
      deliveryStatus: DELIVERY_STATUS.ACCEPTED,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      acceptedAt: new Date()
    });
    await setRiderDeliveryLocationConsent(riderUser.id, cancellationDelivery.id, true);
    const cancellationLocationEvent = waitFor<{ orderId: string }>("delivery:location", customerSocket);
    const cancellationLocationResponse = await fetch(`${baseUrl}/api/rider/deliveries/${cancellationDelivery.id}/location`, {
      method: "POST",
      headers: authHeaders(riderUser.id),
      body: JSON.stringify({ latitude: 40.7128, longitude: -74.006 })
    });
    assert(cancellationLocationResponse.status === 200, "Rider could not publish the pre-cancellation delivery location.");
    assert((await cancellationLocationEvent).orderId === cancellationOrder.id, "Pre-cancellation location event was not order-scoped.");
    await CustomerDeliveryLocation.create({
      orderId: cancellationOrder._id,
      customerId: customer._id,
      location: { type: "Point", coordinates: [-73.9857, 40.7484] },
      consentedAt: new Date(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    });
    const preCancellationCurrentDelivery = await getCurrentRiderDelivery(riderUser.id);
    assert(
      preCancellationCurrentDelivery !== null &&
      preCancellationCurrentDelivery.orderId === cancellationOrder.id &&
      preCancellationCurrentDelivery.destinationLocation?.latitude === 40.7484,
      "Rider did not receive consented destination coordinates before cancellation."
    );
    const cancellationLocationCleared = waitFor<{ orderId: string }>("delivery:location-cleared", customerSocket);
    await cancelOrder(owner.id, "RESTAURANT_OWNER", cancellationOrder.id, {
      reason: "Restaurant cancelled before rider pickup"
    });
    assert((await cancellationLocationCleared).orderId === cancellationOrder.id, "Delivery cancellation did not clear the matching customer's location.");
    const cancelledDeliverySnapshot = await Delivery.findById(cancellationDelivery.id).select("+riderLocation").lean();
    assert(
      cancelledDeliverySnapshot?.isActive === false
        && !cancelledDeliverySnapshot.riderLocation
        && cancelledDeliverySnapshot.riderLocationSharingEnabled === false
        && cancelledDeliverySnapshot.riderLocationConsentAt === null,
      "Cancellation did not clear order-scoped rider coordinates and consent."
    );
    assert(
      (await getCustomerOrderTracking(customer.id, cancellationOrder.id)).riderLocation === null,
      "Customer tracking exposed a cancelled delivery's rider location."
    );
    assert(
      !(await CustomerDeliveryLocation.exists({ orderId: cancellationOrder._id })) &&
      await getCurrentRiderDelivery(riderUser.id) === null,
      "Cancelled delivery retained destination coordinates or remained available to the rider."
    );
    let postCancellationLocationEvents = 0;
    const observePostCancellationLocation = () => { postCancellationLocationEvents += 1; };
    customerSocket.on("delivery:location", observePostCancellationLocation);
    const postCancellationLocationResponse = await fetch(`${baseUrl}/api/rider/deliveries/${cancellationDelivery.id}/location`, {
      method: "POST",
      headers: authHeaders(riderUser.id),
      body: JSON.stringify({ latitude: 40.7128, longitude: -74.006 })
    });
    assert(postCancellationLocationResponse.status !== 200, "Rider location submission succeeded after delivery cancellation.");
    await new Promise((resolve) => setTimeout(resolve, 100));
    customerSocket.off("delivery:location", observePostCancellationLocation);
    assert(postCancellationLocationEvents === 0, "A cancelled delivery emitted a subsequent customer location event.");
    assert(!crossRecipientLocationReceived, "An unrelated customer's socket received a location event for the cancelled delivery.");

    const disconnected = new Promise<void>((resolve) => customerSocket.once("disconnect", () => resolve()));
    disconnectNotificationUser(customer.id);
    await disconnected;
    const logoutSocket = connectSocket(baseUrl, {
      autoConnect: false,
      withCredentials: true,
      transports: ["polling", "websocket"],
      reconnection: false,
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(customer.id, 0)}` }
    });
    sockets.push(logoutSocket);
    const logoutSocketConnected = waitForConnection(logoutSocket, "customer reconnect before logout");
    logoutSocket.connect();
    await logoutSocketConnected;
    await waitForWebSocket(logoutSocket);
    customerSocket = logoutSocket;
    const loggedOutDisconnect = new Promise<void>((resolve) => customerSocket.once("disconnect", () => resolve()));
    const logoutResponse = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: authHeaders(customer.id),
      body: JSON.stringify({})
    });
    assert(logoutResponse.status === 200, "Authenticated customer could not log out.");
    await loggedOutDisconnect;
    const revokedSessionSocket = connectSocket(baseUrl, {
      autoConnect: false,
      withCredentials: true,
      transports: ["polling", "websocket"],
      reconnection: false,
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(customer.id, 0)}` }
    });
    sockets.push(revokedSessionSocket);
    const revokedSessionFailure = waitFor<Error>("connect_error", revokedSessionSocket);
    revokedSessionSocket.connect();
    await revokedSessionFailure;
    assert(!revokedSessionSocket.connected, "Socket connected with a session revoked by logout.");

    const unauthorizedSocket = connectSocket(baseUrl, {
      autoConnect: false,
      withCredentials: true,
      transports: ["polling", "websocket"],
      reconnection: false
    });
    sockets.push(unauthorizedSocket);
    const authFailure = waitFor<Error>("connect_error", unauthorizedSocket);
    unauthorizedSocket.connect();
    await authFailure;
    assert(!unauthorizedSocket.connected, "Socket connected without a valid authenticated cookie.");

    const adminNotifications = await listNotifications(admin.id, {});
    assert(adminNotifications.notifications.some((item) => item.type === "RESTAURANT_REVIEW"), "Admin notification history omitted a registration review alert.");
    const ownerNotifications = await listNotifications(owner.id, {});
    assert(ownerNotifications.notifications.some((item) => item.type === "ORDER_PLACED"), "Owner notification history omitted its own restaurant order.");
    const riderNotifications = await listNotifications(riderUser.id, {});
    assert(riderNotifications.notifications.some((item) => item.type === "RIDER_ASSIGNMENT"), "Rider notification history omitted assignment events.");
    const suspensionDisconnect = new Promise<void>((resolve) => riderSocket.once("disconnect", () => resolve()));
    const suspensionResponse = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/suspend`, {
      method: "POST",
      headers: authHeaders(admin.id),
      body: JSON.stringify({ reason: "Notification security test suspension." })
    });
    assert(suspensionResponse.status === 200, "Admin could not suspend the synthetic rider through the API.");
    await suspensionDisconnect;
    const suspendedRiderAccount = await User.findById(riderUser._id).select("+tokenVersion").lean();
    assert(suspendedRiderAccount?.tokenVersion === 1, "Rider suspension did not revoke the socket session version.");
    const suspendedRiderSocket = connectSocket(baseUrl, {
      autoConnect: false,
      withCredentials: true,
      transports: ["websocket"],
      reconnection: false,
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(riderUser.id, suspendedRiderAccount.tokenVersion)}` }
    });
    sockets.push(suspendedRiderSocket);
    const suspendedSocketFailure = waitFor<Error>("connect_error", suspendedRiderSocket);
    suspendedRiderSocket.connect();
    await suspendedSocketFailure;
    assert(!suspendedRiderSocket.connected, "A suspended rider established a new notification socket.");
    await Promise.all([
      Notification.updateOne({ recipientId: customer._id }, { $set: { message: "tampered" } }).then(() => { throw new Error("Notification content was mutable."); }, () => undefined),
      Notification.deleteOne({ recipientId: customer._id }).then(() => { throw new Error("Notifications could be deleted."); }, () => undefined)
    ]);
    assert((await markNotificationRead(customer.id, (await Notification.findOne({ recipientId: customer._id }).select("_id").lean())!._id.toString())).notification.isRead, "Notification service mark-read failed.");
    assert((await markAllNotificationsRead(customer.id)).unreadCount === 0, "Notification service mark-all failed.");

    console.log("Notification integration checks passed: persistence/idempotency, role and ownership targeting, REST authorization/CSRF/pagination/read state, Socket.IO authentication/private rooms/recipient-only delivery/session revocation/suspended-rider denial, offline fallback, and immutable notification content.");
  } finally {
    for (const socket of sockets) socket.disconnect();
    await closeNotificationSocket();
    if (listening && httpServer.listening) await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Notification integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
