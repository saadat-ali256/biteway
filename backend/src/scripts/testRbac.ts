import dotenv from "dotenv";
import mongoose from "mongoose";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import app from "../app";
import { User } from "../models/User";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { accessTokenTtlSeconds, createAccessToken, verifyAccessToken } from "../utils/authTokens";
import { hashPassword } from "../utils/password";
import { requireResourceOwnership, requireRestaurantOwnership, requireRiderOwnership } from "../middleware/ownership";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function invokeMiddleware(middleware: any, req: any): Promise<{ status: number | null }> {
  return new Promise((resolve) => {
    let settled = false;
    const next = (error?: unknown) => {
      if (settled) return;
      settled = true;
      resolve({ status: error && typeof error === "object" && "status" in error ? Number((error as any).status) : null });
    };
    Promise.resolve(middleware(req, {} as any, next)).catch(next);
  });
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("RBAC integration tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("RBAC integration tests require local MongoDB.");

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_rbac_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let server: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    const suffix = randomBytes(4).toString("hex");
    const superAdmin = await User.create({ name: "RBAC Test Admin", email: `rbac-admin-${suffix}@example.test`, passwordHash: await hashPassword("Session-Test1!"), role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const customer = await User.create({ name: "RBAC Test Customer", email: `rbac-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const owner = await User.create({ name: "RBAC Test Owner", email: `rbac-owner-${suffix}@example.test`, passwordHash: await hashPassword("Session-Test1!"), role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const otherOwner = await User.create({ name: "RBAC Test Other Owner", email: `rbac-owner-other-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const riderUser = await User.create({ name: "RBAC Test Rider", email: `rbac-rider-${suffix}@example.test`, phone: "+923001234567", passwordHash: await hashPassword("Session-Test1!"), role: "RIDER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const otherRiderUser = await User.create({ name: "RBAC Test Other Rider", email: `rbac-rider-other-${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const sessionUser = await User.create({
      name: "RBAC Session User",
      email: `rbac-session-${suffix}@example.test`,
      passwordHash: await hashPassword("Session-Test1!"),
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const legacyEmail = `RBAC-Legacy-${suffix}@example.test`;
    await User.collection.insertOne({
      name: "RBAC Legacy Email User",
      email: legacyEmail,
      passwordHash: await hashPassword("Session-Test1!"),
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    const loginRider = await User.create({
      name: "RBAC Login Rider",
      email: `rbac-login-rider-${suffix}@example.test`,
      passwordHash: await hashPassword("Session-Test1!"),
      role: "RIDER",
      status: "PENDING",
      emailVerified: true,
      tokenVersion: 0
    });
    const unverifiedCustomer = await User.create({
      name: "RBAC Unverified Customer",
      email: `rbac-unverified-customer-${suffix}@example.test`,
      passwordHash: await hashPassword("Session-Test1!"),
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: false,
      tokenVersion: 0
    });
    const unverifiedRider = await User.create({
      name: "RBAC Unverified Rider",
      email: `rbac-unverified-rider-${suffix}@example.test`,
      passwordHash: await hashPassword("Session-Test1!"),
      role: "RIDER",
      status: "PENDING",
      emailVerified: false,
      tokenVersion: 0
    });
    const restaurant = await Restaurant.create({ ownerId: owner._id, name: "RBAC Restaurant", address: "Test Address", status: "ACTIVE" });
    const riderProfile = await RiderProfile.create({ userId: riderUser._id, name: "RBAC Test Rider", email: riderUser.email, phone: "+15550002222", status: "APPROVED" });

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => { server!.once("listening", resolve); server!.once("error", reject); });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    let response: Response;
    for (const origin of ["http://localhost:3000", "http://192.168.18.182:3000"]) {
      response = await fetch(`${baseUrl}/api/auth/csrf`, { headers: { Origin: origin } });
      assert(
        response.status === 200 &&
          response.headers.get("access-control-allow-origin") === origin &&
          response.headers.get("access-control-allow-credentials") === "true",
        `Credentialed CORS was not enabled for ${origin}.`
      );
    }
    const csrf = randomBytes(32).toString("base64url");
    const loginHeaders = {
      Cookie: `${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json"
    };
    const headers = (userId: string) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json"
    });

    response = await fetch(`${baseUrl}/api/admin/dashboard/summary`);
    assert(response.status === 401, "Unauthenticated Super Admin endpoint did not return 401.");

    response = await fetch(`${baseUrl}/api/admin/dashboard/summary`, { headers: headers(customer.id) });
    assert(response.status === 403, "Customer access to Super Admin endpoint did not return 403.");

    response = await fetch(`${baseUrl}/api/admin/dashboard/summary`, { headers: headers(superAdmin.id) });
    assert(response.status === 200, "Super Admin dashboard did not return 200.");

    response = await fetch(`${baseUrl}/api/auth/rbac`);
    assert(response.status === 401, "Unauthenticated RBAC context did not return 401.");

    response = await fetch(`${baseUrl}/api/auth/rbac`, { headers: headers(customer.id) });
    assert(response.status === 200, "Customer RBAC context failed.");
    const customerContext = await response.json() as any;
    assert(customerContext.data.role === "CUSTOMER" && customerContext.data.permissions.includes("orders.view_own"), "Customer permission context is incorrect.");

    response = await fetch(`${baseUrl}/api/auth/rbac`, { headers: headers(owner.id) });
    const ownerContext = await response.json() as any;
    assert(ownerContext.data.role === "RESTAURANT" && ownerContext.data.permissions.includes("restaurant.menu.manage"), "Restaurant alias permissions are incorrect.");

    response = await fetch(`${baseUrl}/api/auth/rbac`, { headers: headers(riderUser.id) });
    const riderContext = await response.json() as any;
    assert(riderContext.data.role === "RIDER" && riderContext.data.permissions.includes("rider.deliveries.manage"), "Rider permissions are incorrect.");

    response = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ name: "Role Injection", email: `injected-${suffix}@example.test`, password: "Strong-Password1!", role: "SUPER_ADMIN" })
    });
    if (response.status !== 403) {
      throw new Error(`Registration role validation failed: HTTP ${response.status} ${JSON.stringify(await response.json())}`);
    }

    response = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ name: "Invalid Role", email: `invalid-${suffix}@example.test`, password: "Strong-Password1!", status: "ACTIVE" })
    });
    assert(response.status === 400, "Registration accepted an unsupported account-status field.");

    const customerOwned = await invokeMiddleware(requireResourceOwnership("customerId"), {
      authenticatedUserId: customer._id,
      params: { customerId: customer.id }
    });
    assert(customerOwned.status === null, "Customer ownership check rejected the same customer.");

    const customerCrossOwner = await invokeMiddleware(requireResourceOwnership("customerId"), {
      authenticatedUserId: customer._id,
      params: { customerId: superAdmin.id }
    });
    assert(customerCrossOwner.status === 403, "Customer cross-account ownership check did not return 403.");

    const restaurantOwn = await invokeMiddleware(requireRestaurantOwnership(async (req) => req.params.restaurantOwnerId === owner.id ? owner.id : null), {
      authenticatedUserId: owner._id,
      params: { restaurantOwnerId: owner.id }
    });
    assert(restaurantOwn.status === null, "Restaurant ownership check rejected the owner.");

    const restaurantCross = await invokeMiddleware(requireRestaurantOwnership(async (req) => req.params.restaurantOwnerId === otherOwner.id ? otherOwner.id : null), {
      authenticatedUserId: owner._id,
      params: { restaurantOwnerId: otherOwner.id }
    });
    assert(restaurantCross.status === 403, "Restaurant cross-owner check did not return 403.");

    const riderOwn = await invokeMiddleware(requireRiderOwnership(async (req) => req.params.riderUserId === riderUser.id ? riderUser.id : null), {
      authenticatedUserId: riderUser._id,
      params: { riderUserId: riderUser.id }
    });
    assert(riderOwn.status === null, "Rider ownership check rejected the rider.");

    const riderCross = await invokeMiddleware(requireRiderOwnership(async (req) => req.params.riderUserId === otherRiderUser.id ? otherRiderUser.id : null), {
      authenticatedUserId: riderUser._id,
      params: { riderUserId: otherRiderUser.id }
    });
    assert(riderCross.status === 403, "Rider cross-owner check did not return 403.");

    response = await fetch(`${baseUrl}/api/admin/restaurants`, { headers: headers(superAdmin.id) });
    assert(response.status === 200, "Existing restaurant management route regressed.");

    response = await fetch(`${baseUrl}/api/admin/riders`, { headers: headers(superAdmin.id) });
    assert(response.status === 200, "Existing rider management route regressed.");

    response = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: loginHeaders,
      body: JSON.stringify({ emailOrPhone: sessionUser.email, password: "Session-Test1!", rememberMe: false })
    });
    assert(response.status === 200, "Browser-session login failed.");
    const customerLogin = await response.json() as any;
    assert(customerLogin.data.user.role === "CUSTOMER", "Customer login returned the wrong role.");
    const sessionLoginCookie = response.headers.get("set-cookie") ?? "";
    assert(sessionLoginCookie.startsWith(`${ACCESS_COOKIE}=`) && !/max-age=/i.test(sessionLoginCookie), "Default login cookie is not browser-session scoped.");
    assert(/httponly/i.test(sessionLoginCookie) && /samesite=lax/i.test(sessionLoginCookie) && !/domain=/i.test(sessionLoginCookie), "Development session cookie security or host-only scope changed.");
    const sessionLoginToken = decodeURIComponent(sessionLoginCookie.split(";", 1)[0].slice(ACCESS_COOKIE.length + 1));
    assert(verifyAccessToken(sessionLoginToken).rememberMe === false, "Default login token was incorrectly marked persistent.");

    response = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Cookie: `${ACCESS_COOKIE}=${createAccessToken(sessionUser.id, 0, 60, false)}`
      }
    });
    assert(response.status === 200, "Browser-session access token renewal failed.");
    const renewedCookie = response.headers.get("set-cookie") ?? "";
    assert(renewedCookie.startsWith(`${ACCESS_COOKIE}=`) && !/max-age=/i.test(renewedCookie), "Renewed session cookie was not browser-session scoped.");
    const renewedToken = decodeURIComponent(renewedCookie.split(";", 1)[0].slice(ACCESS_COOKIE.length + 1));
    const renewedPayload = verifyAccessToken(renewedToken);
    assert(
      renewedPayload.rememberMe === false &&
      renewedPayload.exp! - renewedPayload.iat! === accessTokenTtlSeconds(),
      "Renewed browser-session token did not receive the expected rolling lifetime."
    );

    response = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: loginHeaders,
      body: JSON.stringify({ emailOrPhone: sessionUser.email, password: "Session-Test1!", rememberMe: true })
    });
    assert(response.status === 200, "Remember-me login failed.");
    const rememberCookie = response.headers.get("set-cookie") ?? "";
    assert(rememberCookie.startsWith(`${ACCESS_COOKIE}=`) && /max-age=604800/i.test(rememberCookie), "Remember-me cookie did not persist for seven days.");
    const rememberToken = decodeURIComponent(rememberCookie.split(";", 1)[0].slice(ACCESS_COOKIE.length + 1));
    assert(verifyAccessToken(rememberToken).rememberMe === true, "Remember-me token was not marked persistent.");
    response = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(sessionUser.id, 0, 60, true)}` }
    });
    const renewedRememberCookie = response.headers.get("set-cookie") ?? "";
    assert(
      response.status === 200 &&
        renewedRememberCookie.startsWith(`${ACCESS_COOKIE}=`) &&
        /max-age=604800/i.test(renewedRememberCookie) &&
        verifyAccessToken(decodeURIComponent(renewedRememberCookie.split(";", 1)[0].slice(ACCESS_COOKIE.length + 1))).rememberMe === true,
      "Remember-me access token did not renew as a persistent session."
    );

    const loginAccounts = [
      { user: sessionUser, expectedRole: "CUSTOMER", identifier: sessionUser.email },
      { user: { id: "legacy-email" }, expectedRole: "CUSTOMER", identifier: legacyEmail.toUpperCase() },
      { user: owner, expectedRole: "RESTAURANT_OWNER", identifier: owner.email },
      { user: riderUser, expectedRole: "RIDER", identifier: "0300 1234567" },
      { user: superAdmin, expectedRole: "SUPER_ADMIN", identifier: superAdmin.email }
    ];
    for (const account of loginAccounts) {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        response = await fetch(`${baseUrl}/api/auth/login`, {
          method: "POST",
          headers: loginHeaders,
          body: JSON.stringify({ emailOrPhone: account.identifier, password: "Session-Test1!" })
        });
        const loginResult = await response.json() as any;
        assert(
          response.status === 200 && loginResult.data.user.role === account.expectedRole,
          `Repeated ${account.expectedRole} login ${attempt + 1} failed.`
        );
      }
    }

    response = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: loginHeaders,
      body: JSON.stringify({ emailOrPhone: sessionUser.email, password: "Wrong-Password1!" })
    });
    const invalidPassword = await response.json() as any;
    assert(
      response.status === 401 &&
        invalidPassword.error.code === "INVALID_CREDENTIALS" &&
        invalidPassword.message.includes("password"),
      "Incorrect password did not return the dedicated credentials error."
    );

    response = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(sessionUser.id, 0, -1, false)}` }
    });
    assert(response.status === 401, "Expired access token was not rejected.");

    response = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: loginHeaders,
      body: JSON.stringify({ emailOrPhone: sessionUser.email, password: "Session-Test1!" })
    });
    assert(response.status === 200, "Login before logout/re-login test failed.");
    const logoutCookie = response.headers.get("set-cookie") ?? "";
    const logoutToken = decodeURIComponent(logoutCookie.split(";", 1)[0].slice(ACCESS_COOKIE.length + 1));
    response = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: {
        Cookie: `${ACCESS_COOKIE}=${logoutToken}; ${CSRF_COOKIE}=${csrf}`,
        "X-CSRF-Token": csrf,
        "Content-Type": "application/json"
      },
      body: "{}"
    });
    assert(response.status === 200, "Logout failed.");
    response = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: `${ACCESS_COOKIE}=${logoutToken}` } });
    assert(response.status === 401, "Logout did not revoke the previous session.");
    response = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: loginHeaders,
      body: JSON.stringify({ emailOrPhone: sessionUser.email, password: "Session-Test1!" })
    });
    assert(response.status === 200, "Login after logout failed.");

    response = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: loginHeaders,
      body: JSON.stringify({ emailOrPhone: loginRider.email, password: "Session-Test1!" })
    });
    const riderLogin = await response.json() as any;
    assert(response.status === 200 && riderLogin.data.user.role === "RIDER", "Pending, email-verified rider login failed.");

    for (const account of [unverifiedCustomer, unverifiedRider]) {
      response = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: loginHeaders,
        body: JSON.stringify({ emailOrPhone: account.email, password: "Session-Test1!" })
      });
      const loginError = await response.json() as any;
      assert(
        response.status === 403 &&
          loginError.error.code === "EMAIL_NOT_VERIFIED" &&
          loginError.message.includes("verify your email"),
        `Unverified ${account.role} login did not explain the verification requirement.`
      );
    }

    assert(await User.countDocuments({ role: "SUPER_ADMIN" }) === 1, "Disposable test created or removed a Super Admin unexpectedly.");
    assert(await Restaurant.countDocuments({ _id: restaurant._id }) === 1, "Disposable restaurant fixture was not preserved.");
    assert(await RiderProfile.countDocuments({ _id: riderProfile._id }) === 1, "Disposable rider fixture was not preserved.");

    console.log("RBAC integration checks passed: authentication, role permissions, privileged registration rejection, ownership checks, Super Admin access, and admin-route regressions.");
  } finally {
    if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("RBAC integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
