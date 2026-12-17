import dotenv from "dotenv";
import mongoose from "mongoose";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import app from "../app";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { CustomerAddress } from "../models/CustomerAddress";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";
import { hashPassword } from "../utils/password";
import { closeNotificationSocket, createNotificationSocket } from "../services/notificationSocket";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Refuses production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  const suffix = randomBytes(6).toString("hex");
  const dbName = `food_delivery_customer_test_${process.pid}_${suffix}`;
  const adminPassword = randomBytes(32).toString("base64url");
  const customerPassword = "CustomerTest!234";
  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  let server: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    const [adminPasswordHash, customerPasswordHash] = await Promise.all([
      hashPassword(adminPassword),
      hashPassword(customerPassword)
    ]);
    const admin = await User.create({
      name: "Disposable Customer Admin",
      email: `customer-admin-${suffix}@example.test`,
      passwordHash: adminPasswordHash,
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const customer = await User.create({
      name: "Avery Customer",
      email: `avery-customer-${suffix}@example.test`,
      phone: "+15551112222",
      passwordHash: customerPasswordHash,
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const otherCustomer = await User.create({
      name: "Jordan Example",
      email: `jordan-${suffix}@example.test`,
      phone: "+15553334444",
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: false,
      tokenVersion: 0
    });
    const nonCustomer = await User.create({
      name: "Disposable Restaurant Owner",
      email: `owner-${suffix}@example.test`,
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    await User.insertMany(Array.from({ length: 11 }, (_, index) => ({
      name: `Pagination Customer ${String(index + 1).padStart(2, "0")}`,
      email: `pagination-${index + 1}-${suffix}@example.test`,
      role: "CUSTOMER",
      status: "PENDING",
      emailVerified: false,
      tokenVersion: 0
    })));
    const restaurant = await Restaurant.create({
      ownerId: nonCustomer._id,
      name: "Disposable Test Kitchen",
      address: "100 Test Street",
      status: "ACTIVE"
    });
    await CustomerAddress.create({
      customerId: customer._id,
      label: "HOME",
      recipientName: "Avery Customer",
      phone: "+15551112222",
      country: "United States",
      city: "Test City",
      streetAddress: "1 Disposable Lane",
      deliveryInstructions: "Do not include in admin response.",
      isDefault: true
    });
    await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "COMPLETED",
      items: [{ itemName: "Test Meal", unitPrice: 1250, quantity: 2, lineTotal: 2500 }],
      subtotal: 2500,
      deliveryFee: 0,
      paymentMethod: "COD",
      paymentStatus: "PENDING"
    });
    await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "CANCELLED",
      items: [{ itemName: "Another Test Meal", unitPrice: 600, quantity: 1, lineTotal: 600 }],
      subtotal: 600,
      deliveryFee: 0,
      paymentMethod: "COD",
      paymentStatus: "PENDING"
    });

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => { server!.once("listening", resolve); server!.once("error", reject); });
    createNotificationSocket(server);
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const csrf = randomBytes(32).toString("base64url");
    const headers = (userId: mongoose.Types.ObjectId, tokenVersion = 0) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId.toString(), tokenVersion)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json"
    });

    let response = await fetch(`${baseUrl}/api/admin/customers`);
    assert(response.status === 401, "Unauthenticated customer list did not return 401.");
    response = await fetch(`${baseUrl}/api/admin/customers`, { headers: headers(customer._id) });
    assert(response.status === 403, "Customer access to the admin customer list did not return 403.");

    response = await fetch(`${baseUrl}/api/admin/customers?page=1&limit=1&search=Avery%20Customer&sortBy=name&sortOrder=asc`, { headers: headers(admin._id) });
    assert(response.status === 200, "Admin customer list did not return 200.");
    const list = await response.json() as any;
    assert(list.data.length === 1 && list.pagination.total === 1 && list.pagination.hasNextPage === false, "Customer name search or pagination failed.");
    assert(list.data[0].orderCount === 2 && list.data[0].totalOrderValueCents === 3100, "Customer order totals are not accurate.");
    assert(!JSON.stringify(list).match(/passwordHash|OtpHash|tokenVersion|secret/i), "Customer list exposed private authentication fields.");
    response = await fetch(`${baseUrl}/api/admin/customers?page=1&limit=10`, { headers: headers(admin._id) });
    const firstPage = await response.json() as any;
    response = await fetch(`${baseUrl}/api/admin/customers?page=2&limit=10`, { headers: headers(admin._id) });
    const secondPage = await response.json() as any;
    assert(firstPage.data.length === 10 && firstPage.pagination.total === 13 && firstPage.pagination.hasNextPage, "Customer first-page results or pagination metadata are incorrect.");
    assert(secondPage.data.length === 3 && secondPage.pagination.hasPreviousPage, "Customer second-page results or pagination metadata are incorrect.");

    for (const search of [customer.email, customer.phone ?? ""]) {
      response = await fetch(`${baseUrl}/api/admin/customers?search=${encodeURIComponent(search)}`, { headers: headers(admin._id) });
      assert(response.status === 200 && (await response.json() as any).pagination.total === 1, `Customer search by ${search === customer.email ? "email" : "phone"} failed.`);
    }

    response = await fetch(`${baseUrl}/api/admin/customers?status=ACTIVE&emailVerified=true&fromDate=2020-01-01&toDate=2099-12-31`, { headers: headers(admin._id) });
    assert(response.status === 200 && (await response.json() as any).pagination.total === 1, "Customer filters did not match the database records.");
    response = await fetch(`${baseUrl}/api/admin/customers?sortBy=passwordHash`, { headers: headers(admin._id) });
    assert(response.status === 400, "Unsupported customer sort field did not return 400.");
    response = await fetch(`${baseUrl}/api/admin/customers/${customer.id}/status`, {
      method: "PATCH",
      headers: headers(admin._id),
      body: JSON.stringify({ status: "SUSPENDED", role: "SUPER_ADMIN", reason: "Unauthorized mass assignment." })
    });
    assert(response.status === 400, "Customer status endpoint accepted mass-assignment fields.");

    response = await fetch(`${baseUrl}/api/admin/customers/${customer.id}`, { headers: headers(admin._id) });
    assert(response.status === 200, "Customer details did not return 200.");
    const details = await response.json() as any;
    assert(details.data.addresses.length === 1 && details.data.orderSummary.orderCount === 2, "Customer addresses or order summary are missing.");
    assert(!JSON.stringify(details).includes("Do not include in admin response."), "Private delivery instructions were exposed.");
    assert(!JSON.stringify(details).match(/passwordHash|OtpHash|tokenVersion|secret/i), "Customer details exposed private authentication fields.");

    response = await fetch(`${baseUrl}/api/admin/customers/${customer.id}/orders?page=1&limit=10`, { headers: headers(admin._id) });
    const orders = await response.json() as any;
    assert(response.status === 200 && orders.data.length === 2 && orders.data.reduce((sum: number, order: { totalCents: number }) => sum + order.totalCents, 0) === 3100, "Customer order history or accurate totals failed.");
    response = await fetch(`${baseUrl}/api/admin/customers/${nonCustomer.id}`, { headers: headers(admin._id) });
    assert(response.status === 404, "Non-customer account was accessible via customer detail API.");

    response = await fetch(`${baseUrl}/api/admin/customers/${customer.id}/status`, {
      method: "PATCH",
      headers: headers(admin._id),
      body: JSON.stringify({ status: "SUSPENDED", reason: "Disposable account security test." })
    });
    assert(response.status === 200, "Customer suspension failed.");
    const suspended = await response.json() as any;
    assert(suspended.data.status === "SUSPENDED", "Customer status response is incorrect.");
    const storedSuspended = await User.findById(customer._id).select("+tokenVersion").lean();
    assert(storedSuspended?.status === "SUSPENDED" && storedSuspended.tokenVersion === 1, "Suspension did not invalidate existing access tokens.");

    response = await fetch(`${baseUrl}/api/orders`, { headers: headers(customer._id) });
    assert(response.status === 401, "A previously-issued customer token remained usable after suspension.");
    response = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { Cookie: `${CSRF_COOKIE}=${csrf}`, "X-CSRF-Token": csrf, "Content-Type": "application/json" },
      body: JSON.stringify({ email: customer.email, password: customerPassword })
    });
    const suspendedLogin = await response.json() as any;
    assert(
      response.status === 403 && suspendedLogin.error?.code === "FORBIDDEN",
      "Suspended customer login must be denied with the account status authorization error."
    );

    response = await fetch(`${baseUrl}/api/admin/customers/${customer.id}/status`, {
      method: "PATCH",
      headers: headers(admin._id),
      body: JSON.stringify({ status: "ACTIVE" })
    });
    assert(response.status === 200, "Customer reactivation failed.");
    response = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { Cookie: `${CSRF_COOKIE}=${csrf}`, "X-CSRF-Token": csrf, "Content-Type": "application/json" },
      body: JSON.stringify({ email: customer.email, password: customerPassword })
    });
    assert(response.status === 200, "Reactivated customer could not log in.");

    const audit = await AdminAuditLog.find({ entityId: customer.id, entityType: "CUSTOMER" }).sort({ at: 1 }).lean();
    assert(audit.length === 2 && audit[0].action === "CUSTOMER_SUSPEND" && audit[1].action === "CUSTOMER_REACTIVATE", "Customer status audit records are missing.");
    assert(audit[0].reason === "Disposable account security test.", "Suspension reason was not audited.");
    assert(await User.countDocuments({ role: "CUSTOMER" }) === 13, "Test unexpectedly changed the customer count.");
    console.log("Admin customer integration checks passed: RBAC, search, filters, pagination, safe fields, addresses, order totals, suspension, session invalidation, login enforcement, reactivation, and audit records.");

    if (process.argv.includes("--serve")) {
      console.log(`Disposable browser test admin: customer-admin-${suffix}@example.test`);
      console.log(`Disposable backend API: ${baseUrl}`);
      console.log(`Disposable browser test database: ${dbName}`);
      console.log("Browser-test database is isolated and will be dropped on SIGINT/SIGTERM.");
      await new Promise<void>((resolve) => {
        process.once("SIGINT", resolve);
        process.once("SIGTERM", resolve);
      });
    }
  } finally {
    await closeNotificationSocket();
    if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

async function cleanupBySuffix(suffix: string): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Refuses production.");
  if (!/^[a-f\d]{12}$/i.test(suffix)) throw new Error("A valid disposable test suffix is required.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  await mongoose.connect(uri);
  try {
    const database = mongoose.connection.db;
    if (!database) throw new Error("MongoDB connection is unavailable.");
    const listed = await database.admin().listDatabases();
    const pattern = new RegExp(`^food_delivery_customer_test_\\d+_${suffix}$`);
    const targets = listed.databases.map((item) => item.name).filter((name) => pattern.test(name));
    for (const name of targets) {
      await mongoose.connection.useDb(name, { useCache: false }).dropDatabase();
      console.log(`Dropped disposable customer test database: ${name}`);
    }
    if (targets.length === 0) console.log("No matching disposable customer test database remained.");
  } finally {
    await mongoose.disconnect();
  }
}

const cleanupIndex = process.argv.indexOf("--cleanup");
const execution = cleanupIndex >= 0
  ? cleanupBySuffix(process.argv[cleanupIndex + 1] ?? "")
  : run();

execution.catch((error: unknown) => {
  console.error("Admin customer integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
