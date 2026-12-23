import dotenv from "dotenv";
import mongoose from "mongoose";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { io as clientIo } from "socket.io-client";
import app from "../app";
import { createNotificationSocket, closeNotificationSocket } from "../services/notificationSocket";
import { createAccessToken } from "../utils/authTokens";
import { ACCESS_COOKIE } from "../utils/authCookies";
import { User } from "../models/User";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";
import { RiderProfile } from "../models/RiderProfile";
import { CustomerCart } from "../models/CustomerCart";
import { Delivery } from "../models/Delivery";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { createCustomerAddress } from "../services/customerAddressService";
import { createOwnedCustomerOrder } from "../services/customerOrderCreationService";
import { updateOwnedRestaurantOrderStatus, getOwnedRestaurantLiveMap } from "../services/restaurantOrderService";
import { getCustomerOrderTracking } from "../services/customerTrackingService";
import { updateRiderAvailability } from "../services/riderAvailabilityService";
import { getCurrentAssignmentForUser, acceptAssignment, processPendingAssignments } from "../services/assignmentOfferService";
import { pickupDelivery, startDelivery, completeDelivery } from "../services/deliveryExecutionService";
import { confirmCodCollection } from "../services/paymentService";
import { setRiderDeliveryLocationConsent, updateRiderDeliveryLocation } from "../services/riderLocationService";
import { getAdminLiveMap } from "../services/adminOrderService";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function waitForEvent<T>(
  socket: ReturnType<typeof clientIo>,
  eventName: string,
  predicate?: (payload: T) => boolean,
  timeoutMs = 5000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timed out waiting for socket event: ${eventName}`));
    }, timeoutMs);
    const handler = (payload: T) => {
      if (predicate && !predicate(payload)) return;
      clearTimeout(timer);
      socket.off(eventName, handler);
      resolve(payload);
    };
    socket.on(eventName, handler);
  });
}

async function waitForConnection(socket: ReturnType<typeof clientIo>): Promise<void> {
  if (socket.connected) return;
  await waitForEvent(socket, "connect", undefined, 4000);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Live tracking test refuses production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Live tracking test requires local MongoDB.");
  }

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_live_tracking_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let httpServer: Server | undefined;
  const sockets: Array<ReturnType<typeof clientIo>> = [];

  try {
    await mongoose.connect(uri, { dbName });
    httpServer = createServer(app);
    createNotificationSocket(httpServer);
    await new Promise<void>((resolve) => httpServer!.listen(0, "127.0.0.1", () => resolve()));
    const { port } = httpServer.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const suffix = randomBytes(4).toString("hex");
    const [customer, owner, riderUser, admin] = await Promise.all([
      User.create({ name: "Live Customer", email: `live-cust-${suffix}@biteway.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Live Owner", email: `live-owner-${suffix}@biteway.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Live Rider", email: `live-rider-${suffix}@biteway.test`, role: "RIDER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Live Admin", email: `live-admin-${suffix}@biteway.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true })
    ]);

    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: "Gulberg Flame Kitchen",
      address: "100 MM Alam Road, Lahore",
      status: "APPROVED",
      isAvailable: true,
      location: { type: "Point", coordinates: [74.351, 31.512] }
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: "Chicken Karahi Bowl",
      price: 1500,
      isAvailable: true
    });
    const riderProfile = await RiderProfile.create({
      userId: riderUser._id,
      name: "Usman Courier",
      email: `live-rider-${suffix}@biteway.test`,
      phone: "+923001234567",
      address: "Lahore Central",
      vehicleType: "Motorcycle",
      vehicleMake: "Honda",
      vehicleModel: "CD 70",
      vehicleMakeModel: "Honda CD 70",
      vehicleColor: "Black",
      status: "APPROVED",
      availabilityStatus: "OFFLINE",
      licenseExpiryDate: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
      profilePhoto: { documentId: `photo-${suffix}`, kind: "PROFILE_PHOTO", storagePath: `private/photo-${suffix}`, originalName: "photo.png", mimeType: "image/png", size: 100, uploadedAt: new Date() },
      cnicFront: { documentId: `cnic-f-${suffix}`, kind: "CNIC_FRONT", storagePath: `private/cnic-f-${suffix}`, originalName: "cnic-f.png", mimeType: "image/png", size: 100, uploadedAt: new Date() },
      cnicBack: { documentId: `cnic-b-${suffix}`, kind: "CNIC_BACK", storagePath: `private/cnic-b-${suffix}`, originalName: "cnic-b.png", mimeType: "image/png", size: 100, uploadedAt: new Date() },
      drivingLicenseImage: { documentId: `lic-${suffix}`, kind: "LICENSE", storagePath: `private/lic-${suffix}`, originalName: "lic.png", mimeType: "image/png", size: 100, uploadedAt: new Date() },
      vehicleRegistrationDocument: { documentId: `reg-${suffix}`, kind: "VEHICLE_REGISTRATION", storagePath: `private/reg-${suffix}`, originalName: "reg.png", mimeType: "image/png", size: 100, uploadedAt: new Date() }
    });

    const connectUser = async (userId: string) => {
      const token = createAccessToken(userId, 0);
      const sock = clientIo(baseUrl, {
        transports: ["websocket"],
        extraHeaders: { Cookie: `${ACCESS_COOKIE}=${token}` }
      });
      sockets.push(sock);
      await waitForConnection(sock);
      await new Promise((r) => setTimeout(r, 80));
      return sock;
    };

    const [custSocket, ownerSocket, riderSocket, adminSocket] = await Promise.all([
      connectUser(customer.id),
      connectUser(owner.id),
      connectUser(riderUser.id),
      connectUser(admin.id)
    ]);

    // 1. Place order while rider is OFFLINE
    await CustomerCart.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      items: [{ menuItemId: menuItem._id, quantity: 1 }]
    });

    const address = await createCustomerAddress(customer.id, {
      label: "HOME",
      recipientName: "Live Customer",
      phone: "+923001112233",
      country: "Pakistan",
      city: "Lahore",
      area: "Gulberg",
      streetAddress: "45 Main Blvd Gulberg",
      isDefault: true
    });

    const ownerOrderPlacedEvt = waitForEvent<{ orderId: string; event: string }>(
      ownerSocket,
      "restaurant:order-updated",
      (p) => p.event === "ORDER_PLACED"
    );
    const adminOrderPlacedEvt = waitForEvent<{ orderId: string; event: string }>(
      adminSocket,
      "admin:order-updated",
      (p) => p.event === "ORDER_PLACED"
    );
    const createdOrder = await createOwnedCustomerOrder(customer.id, {
      type: "DELIVERY",
      paymentMethod: "COD",
      addressId: address.id,
      deliveryLocation: { latitude: 31.525, longitude: 74.365 },
      idempotencyKey: `live-track-${suffix}`
    });
    assert((await ownerOrderPlacedEvt).orderId === createdOrder.id, "Owner socket did not receive new order event.");
    assert((await adminOrderPlacedEvt).orderId === createdOrder.id, "Admin socket did not receive new order event.");

    // 2. Customer sees restaurant pin & customer pin even before rider accepts
    const preAssignTracking = await getCustomerOrderTracking(customer.id, createdOrder.id);
    assert(preAssignTracking.restaurant?.location?.latitude === 31.512, "Restaurant location missing from tracking.");
    assert(preAssignTracking.deliveryLocation?.latitude === 31.525, "Customer pinned location should show prior to rider acceptance.");

    // 3. Restaurant moves order PLACED -> ACCEPTED -> PREPARING -> READY while rider is still OFFLINE
    await updateOwnedRestaurantOrderStatus(owner.id, createdOrder.id, "ACCEPTED");
    await updateOwnedRestaurantOrderStatus(owner.id, createdOrder.id, "PREPARING");
    const readyStatusCustEvt = waitForEvent<{ orderId: string; orderStatus: string }>(
      custSocket,
      "order:status",
      (p) => p.orderId === createdOrder.id && p.orderStatus === "READY"
    );
    await updateOwnedRestaurantOrderStatus(owner.id, createdOrder.id, "READY");
    assert((await readyStatusCustEvt).orderStatus === "READY", "Customer socket missed READY order status.");

    const waitingDelivery = await Delivery.findOne({ orderId: createdOrder.id }).lean();
    if (!waitingDelivery || waitingDelivery.assignmentStatus !== "PENDING") {
      throw new Error("Expected PENDING assignment while riders are OFFLINE.");
    }

    // 4. Rider goes ONLINE -> waiting READY delivery is automatically offered
    const riderOfferEvt = waitForEvent<{ orderId: string; assignmentStatus: string }>(
      riderSocket,
      "rider:assignment-updated",
      (p) => p.orderId === createdOrder.id && p.assignmentStatus === "OFFERED"
    );
    await updateRiderAvailability(riderUser.id, "ONLINE");
    const pendingRes = await processPendingAssignments();
    assert(pendingRes.length >= 0, "Pending assignment sweep failed.");
    const offerPayload = await riderOfferEvt;
    assert(offerPayload.orderId === createdOrder.id && offerPayload.assignmentStatus === "OFFERED", "Rider did not receive automatic offer after going ONLINE.");

    const currentOffer = await getCurrentAssignmentForUser(riderUser.id);
    if (!currentOffer || currentOffer.orderId !== createdOrder.id) {
      throw new Error("Current assignment missing for online rider.");
    }

    // 5. Rider accepts assignment -> Customer receives order:status & vehicle metadata
    const acceptedCustEvt = waitForEvent<{ orderId: string; assignmentStatus?: string; deliveryStatus?: string }>(
      custSocket,
      "order:status",
      (p) => p.orderId === createdOrder.id && p.assignmentStatus === "ACCEPTED"
    );
    const acceptedOwnerEvt = waitForEvent<{ orderId: string; event?: string }>(
      ownerSocket,
      "restaurant:order-updated",
      (p) => p.orderId === createdOrder.id && p.event === "RIDER_ACCEPTED"
    );
    await acceptAssignment(riderUser.id, currentOffer.assignmentId);
    const custAcc = await acceptedCustEvt;
    assert(custAcc.orderId === createdOrder.id && custAcc.assignmentStatus === "ACCEPTED", "Customer socket missed rider acceptance event.");
    assert((await acceptedOwnerEvt).event === "RIDER_ACCEPTED", "Owner socket missed rider acceptance event.");

    const postAcceptTracking = await getCustomerOrderTracking(customer.id, createdOrder.id);
    assert(postAcceptTracking.rider?.name === "Usman Courier", "Rider name missing after accept.");
    assert(postAcceptTracking.rider?.phone === "+923001234567", "Verified rider phone missing during active delivery.");
    assert(postAcceptTracking.rider?.photoUrl === `/api/orders/${createdOrder.id}/rider-photo`, "Rider profile photo URL missing during active delivery.");
    assert(postAcceptTracking.rider?.vehicleMakeModel === "Honda CD 70", "Rider bike model missing from tracking response.");

    // 6. Rider shares live GPS updates -> Customer, Owner & Admin live maps update in real time
    const deliveryId = waitingDelivery._id.toString();
    await setRiderDeliveryLocationConsent(riderUser.id, deliveryId, true);
    const custLocEvt = waitForEvent<{ orderId: string; latitude: number; longitude: number }>(custSocket, "delivery:location");
    const ownerLocEvt = waitForEvent<{ orderId: string; latitude: number; longitude: number }>(ownerSocket, "owner:delivery-location");
    const adminLocEvt = waitForEvent<{ deliveryId: string; latitude: number; longitude: number }>(adminSocket, "admin:delivery-location");
    await updateRiderDeliveryLocation(riderUser.id, deliveryId, { latitude: 31.515, longitude: 74.354 });

    const [cLoc, oLoc, aLoc] = await Promise.all([custLocEvt, ownerLocEvt, adminLocEvt]);
    assert(cLoc.latitude === 31.515 && oLoc.latitude === 31.515 && aLoc.latitude === 31.515, "Socket location mismatch across customer/owner/admin.");

    const [ownerLiveMap, adminLiveMap] = await Promise.all([
      getOwnedRestaurantLiveMap(owner.id),
      getAdminLiveMap()
    ]);
    assert(ownerLiveMap.activeOrders[0]?.riderLocation?.latitude === 31.515, "Owner live map missing rider coordinates.");
    assert(ownerLiveMap.activeOrders[0]?.deliveryLocation?.latitude === 31.525, "Owner live map missing customer drop-off pin.");
    assert(adminLiveMap.activeDeliveries[0]?.deliveryLocation?.latitude === 31.525, "Admin live map missing customer drop-off pin.");

    // 7. Rider picks up, starts delivery, collects COD, and completes -> location clears everywhere
    await pickupDelivery(riderUser.id, deliveryId);
    await startDelivery(riderUser.id, deliveryId);
    await confirmCodCollection(riderUser.id, deliveryId, { collectedAmount: createdOrder.total });
    const clearedCustEvt = waitForEvent<{ orderId: string }>(custSocket, "delivery:location-cleared");
    await completeDelivery(riderUser.id, deliveryId);
    assert((await clearedCustEvt).orderId === createdOrder.id, "Customer socket missed delivery:location-cleared on completion.");

    const completedTracking = await getCustomerOrderTracking(customer.id, createdOrder.id);
    assert(completedTracking.orderStatus === "DELIVERED" && completedTracking.riderLocation === null && completedTracking.deliveryLocation === null, "Completed order did not clear live coordinates.");
    assert(!completedTracking.rider?.phone && !completedTracking.rider?.photoUrl, "Rider phone or photo remained exposed after delivery completion.");
    assert(!(await CustomerDeliveryLocation.exists({ orderId: createdOrder.id })), "CustomerDeliveryLocation was not removed.");
    assert((await RiderProfile.findById(riderProfile._id).lean())?.availabilityStatus === "ONLINE", "Rider did not return ONLINE after completion.");

    console.log("PASS: End-to-end live tracking, auto-assignment, socket sync, and map data checks succeeded.");
  } finally {
    for (const s of sockets) s.disconnect();
    await closeNotificationSocket().catch(() => undefined);
    if (httpServer) await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect().catch(() => undefined);
  }
}

run().catch((err) => {
  console.error("Live tracking workflow test failed:", err);
  process.exit(1);
});
