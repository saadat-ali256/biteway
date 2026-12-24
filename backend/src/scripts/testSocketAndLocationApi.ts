import dotenv from "dotenv";
import http from "node:http";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { io as clientIo } from "socket.io-client";
import app from "../app";
import { createNotificationSocket, closeNotificationSocket } from "../services/notificationSocket";
import { User } from "../models/User";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";
import { CustomerAddress } from "../models/CustomerAddress";
import { CustomerCart } from "../models/CustomerCart";
import { Order } from "../models/Order";
import { Delivery } from "../models/Delivery";
import { RiderProfile } from "../models/RiderProfile";
import { ACCESS_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";
import { ASSIGNMENT_STATUS } from "../constants/deliveryStatus";

dotenv.config();

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27018/biteway_test";
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Local MongoDB URI required.");
  }
  const dbName = `biteway_socket_api_test_${Date.now()}_${randomBytes(3).toString("hex")}`;
  await mongoose.connect(uri, { dbName });

  const server = http.createServer(app);
  createNotificationSocket(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addressInfo = server.address();
  assert(addressInfo && typeof addressInfo !== "string", "HTTP server failed to bind.");
  const baseUrl = `http://127.0.0.1:${addressInfo.port}`;

  try {
    await Promise.all([User.init(), Restaurant.init(), MenuItem.init(), CustomerAddress.init(), CustomerCart.init(), Order.init(), Delivery.init(), RiderProfile.init()]);

    const customer = await User.create({
      name: "Socket Customer",
      email: `cust-${randomBytes(3).toString("hex")}@test.local`,
      phone: "+15551000001",
      passwordHash: "Password123!",
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true
    });
    const intruder = await User.create({
      name: "Socket Intruder",
      email: `intr-${randomBytes(3).toString("hex")}@test.local`,
      phone: "+15551000002",
      passwordHash: "Password123!",
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true
    });
    const owner = await User.create({
      name: "Socket Owner",
      email: `own-${randomBytes(3).toString("hex")}@test.local`,
      phone: "+15551000003",
      passwordHash: "Password123!",
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true
    });
    const restNear = await Restaurant.create({
      ownerId: owner._id,
      name: "API Grill",
      address: "Gulberg Lahore",
      status: "ACTIVE",
      isAvailable: true,
      deliveryCoverageKm: 5,
      location: { type: "Point", coordinates: [74.36, 31.522] }
    });
    const restFar = await Restaurant.create({
      ownerId: owner._id,
      name: "Far Away Diner",
      address: "Multan Road",
      status: "ACTIVE",
      isAvailable: true,
      deliveryCoverageKm: 5,
      location: { type: "Point", coordinates: [74.1, 31.4] }
    });
    const order = await Order.create({
      customerId: customer._id,
      restaurantId: restNear._id,
      branchName: "API Grill",
      branchAddress: "Gulberg Lahore",
      branchLocation: { latitude: 31.522, longitude: 74.36 },
      type: "DELIVERY",
      items: [{ itemName: "Grill Plate", unitPrice: 1000, quantity: 1 }],
      subtotal: 1000,
      deliveryFee: 200,
      paymentMethod: "COD",
      paymentStatus: "UNPAID",
      deliveryAddressSnapshot: {
        label: "HOME",
        recipientName: customer.name,
        phone: customer.phone,
        streetAddress: "Street 1",
        latitude: 31.5204,
        longitude: 74.3587
      }
    });

    // 1. Test HTTP geospatial restaurant filtering API
    const restRes = await fetch(`${baseUrl}/api/restaurants?latitude=31.5204&longitude=74.3587`);
    assert(restRes.status === 200, "GET /api/restaurants failed.");
    const restJson = await restRes.json() as any;
    assert(restJson.success && restJson.data.length === 1 && restJson.data[0]._id === restNear.id, "HTTP /api/restaurants 5 km filter failed.");

    // 2. Test partial coordinate rejection
    const badRes = await fetch(`${baseUrl}/api/restaurants?latitude=31.5204`);
    assert(badRes.status === 400, "Partial coordinates were not rejected by API.");

    // 3. Test HTTP /api/locations/reverse input validation (returns 400 on invalid coords)
    const badRev = await fetch(`${baseUrl}/api/locations/reverse?latitude=999&longitude=74.3`);
    assert(badRev.status === 400, "Invalid reverse geocoding coords were not rejected.");

    // 4. Test Socket.IO auth & authorized order room join + live event
    const customerToken = createAccessToken(customer.id, 0);
    const intruderToken = createAccessToken(intruder.id, 0);

    const custSocket = clientIo(baseUrl, { extraHeaders: { cookie: `${ACCESS_COOKIE}=${customerToken}` }, transports: ["websocket"] });
    const intrSocket = clientIo(baseUrl, { extraHeaders: { cookie: `${ACCESS_COOKIE}=${intruderToken}` }, transports: ["websocket"] });
    const unauthSocket = clientIo(baseUrl, { transports: ["websocket"] });
    await new Promise<void>((res, rej) => {
      unauthSocket.once("connect_error", () => res());
      unauthSocket.once("connect", () => rej(new Error("Unauthenticated socket connected!")));
    });
    unauthSocket.disconnect();

    await Promise.all([
      new Promise<void>((res, rej) => { custSocket.on("connect", () => res()); custSocket.on("connect_error", rej); }),
      new Promise<void>((res, rej) => { intrSocket.on("connect", () => res()); intrSocket.on("connect_error", rej); })
    ]);

    const custJoin = await new Promise<{ ok: boolean }>((res) => custSocket.emit("order:join", { orderId: order.id }, res));
    assert(custJoin.ok === true, "Customer could not join their own order socket room.");

    const intrJoin = await new Promise<{ ok: boolean; error?: string }>((res) => intrSocket.emit("order:join", { orderId: order.id }, res));
    assert(intrJoin.ok === false && intrJoin.error === "FORBIDDEN", "Intruder was not blocked from joining another customer's order room.");

    // Emit location update into order room and verify only customer receives it
    let intruderReceived = false;
    intrSocket.on("order:location-updated", () => { intruderReceived = true; });
    const receivedPromise = new Promise<any>((res) => custSocket.once("order:location-updated", res));
    const { emitOrderDeliveryLocation } = await import("../services/notificationSocket");
    emitOrderDeliveryLocation(order.id, {
      orderId: order.id,
      latitude: 31.521,
      longitude: 74.359,
      accuracy: 8,
      updatedAt: new Date().toISOString()
    });
    const received = await receivedPromise;
    assert(received.orderId === order.id && received.latitude === 31.521 && received.accuracy === 8, "Customer socket missed order:location-updated payload.");
    await new Promise((r) => setTimeout(r, 100));
    assert(!intruderReceived, "Unauthorized intruder received order tracking GPS update!");

    custSocket.disconnect();
    intrSocket.disconnect();
    void restFar;
    void Delivery;
    void ASSIGNMENT_STATUS;
    console.log("ALL HTTP API & SOCKET.IO ORDER ROOM AUTHORIZATION TESTS PASSED.");
  } finally {
    await closeNotificationSocket();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((err) => {
  console.error("HTTP & Socket API test failed:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
