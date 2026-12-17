import dotenv from "dotenv";
import mongoose from "mongoose";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import app from "../app";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";
import { hashPassword } from "../utils/password";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Rider availability tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_rider_availability_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let server: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    const suffix = randomBytes(5).toString("hex");
    const testPassword = "Rider-Availability-Test!2026";
    const testPasswordHash = await hashPassword(testPassword);
    const createUser = (
      role: "SUPER_ADMIN" | "CUSTOMER" | "RESTAURANT_OWNER" | "RIDER",
      status: "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED" = "ACTIVE",
      emailVerified = true
    ) => User.create({
      name: `${role} Availability Test`,
      email: `${role.toLowerCase()}-${randomBytes(5).toString("hex")}-${suffix}@example.test`,
      phone: "+15550001234",
      passwordHash: testPasswordHash,
      role,
      status,
      emailVerified,
      tokenVersion: 0
    });
    const admin = await createUser("SUPER_ADMIN");
    const customer = await createUser("CUSTOMER");
    const restaurantOwner = await createUser("RESTAURANT_OWNER");

    const document = () => ({
      documentId: randomBytes(16).toString("hex"),
      kind: "PROFILE_PHOTO" as const,
      storagePath: "test-private-document",
      originalName: "test.png",
      mimeType: "image/png",
      size: 12,
      uploadedAt: new Date()
    });
    const createRider = async (options: {
      status?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
      accountStatus?: "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";
      emailVerified?: boolean;
      availabilityStatus?: "OFFLINE" | "ONLINE" | "BUSY";
      completeDocuments?: boolean;
    } = {}) => {
      const profileStatus = options.status ?? "PENDING";
      const user = await createUser("RIDER", options.accountStatus ?? (profileStatus === "APPROVED" ? "ACTIVE" : profileStatus), options.emailVerified ?? true);
      const completeDocuments = options.completeDocuments ?? true;
      const profile = await RiderProfile.create({
        userId: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone ?? "+15550001234",
        status: profileStatus,
        ...(options.availabilityStatus ? { availabilityStatus: options.availabilityStatus } : {}),
        ...(completeDocuments ? {
          profilePhoto: document(),
          cnicFront: document(),
          cnicBack: document(),
          drivingLicenseImage: document(),
          vehicleRegistrationDocument: document(),
          licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
        } : {})
      });
      return { user, profile };
    };

    const pending = await createRider();
    const rejected = await createRider({ status: "REJECTED", accountStatus: "REJECTED" });
    const suspended = await createRider({ status: "SUSPENDED", accountStatus: "SUSPENDED" });
    const inactive = await createRider({ status: "APPROVED", accountStatus: "SUSPENDED", availabilityStatus: "OFFLINE" });
    const unverified = await createRider({ status: "APPROVED", accountStatus: "ACTIVE", emailVerified: false });
    const missingDocuments = await createRider({ status: "APPROVED", accountStatus: "ACTIVE", completeDocuments: false });
    const incompleteOnline = await createRider({ status: "APPROVED", accountStatus: "ACTIVE", availabilityStatus: "ONLINE", completeDocuments: false });
    const approved = await createRider({ status: "APPROVED", accountStatus: "ACTIVE" });
    const busy = await createRider({ status: "APPROVED", accountStatus: "ACTIVE", availabilityStatus: "BUSY" });
    const suspendAfterOnline = await createRider({ status: "PENDING", accountStatus: "PENDING" });

    assert(pending.profile.availabilityStatus === "OFFLINE", "New rider did not default to OFFLINE.");
    assert(inactive.profile.availabilityStatus === "OFFLINE", "Inactive rider fixture did not start offline.");

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => { server!.once("listening", resolve); server!.once("error", reject); });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const initialCsrfResponse = await fetch(`${baseUrl}/api/auth/csrf`);
    const initialCsrfBody = await initialCsrfResponse.json() as { data?: { csrfToken?: unknown } };
    const initialCsrfToken = initialCsrfBody.data?.csrfToken;
    assert(typeof initialCsrfToken === "string" && initialCsrfToken.length === 43, "CSRF endpoint did not issue a valid token.");
    const existingCsrfCookie = `${CSRF_COOKIE}=${initialCsrfToken}`;
    const [csrfResponseA, csrfResponseB] = await Promise.all([
      fetch(`${baseUrl}/api/auth/csrf`, { headers: { Cookie: existingCsrfCookie } }),
      fetch(`${baseUrl}/api/auth/csrf`, { headers: { Cookie: existingCsrfCookie } })
    ]);
    const [csrfBodyA, csrfBodyB] = await Promise.all([
      csrfResponseA.json() as Promise<{ data?: { csrfToken?: unknown } }>,
      csrfResponseB.json() as Promise<{ data?: { csrfToken?: unknown } }>
    ]);
    assert(csrfBodyA.data?.csrfToken === initialCsrfToken && csrfBodyB.data?.csrfToken === initialCsrfToken, "Concurrent CSRF requests rotated an existing token.");
    assert(!csrfResponseA.headers.get("set-cookie") && !csrfResponseB.headers.get("set-cookie"), "CSRF endpoint reset a valid cookie.");

    const csrf = randomBytes(32).toString("base64url");
    const headers = (userId: string, tokenVersion = 0) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, tokenVersion)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json"
    });
    const request = (path: string, userId?: string, method = "GET", body?: unknown, tokenVersion = 0) => fetch(`${baseUrl}${path}`, {
      method,
      ...(userId ? { headers: headers(userId, tokenVersion) } : {}),
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });

    let response = await request("/api/rider/availability");
    assert(response.status === 401, "Unauthenticated availability GET was not rejected.");
    response = await request("/api/rider/availability", undefined, "PATCH", { availabilityStatus: "ONLINE" });
    assert(response.status === 401, "Unauthenticated availability PATCH was not rejected.");

    for (const user of [customer, restaurantOwner]) {
      response = await request("/api/rider/availability", user.id);
      assert(response.status === 403, `${user.role} accessed rider availability.`);
      response = await request("/api/rider/availability", user.id, "PATCH", { availabilityStatus: "ONLINE" });
      assert(response.status === 403, `${user.role} modified rider availability.`);
    }

    response = await request("/api/rider/availability", pending.user.id, "PATCH", { availabilityStatus: "ONLINE" });
    assert(response.status === 403, "Pending rider went online.");
    response = await request("/api/rider/availability", rejected.user.id, "PATCH", { availabilityStatus: "ONLINE" });
    assert(response.status === 401, "Rejected rider was authenticated for availability changes.");
    response = await request("/api/rider/availability", suspended.user.id, "PATCH", { availabilityStatus: "ONLINE" });
    assert(response.status === 401, "Suspended rider was authenticated for availability changes.");
    for (const rider of [rejected, suspended]) {
      response = await request("/api/auth/login", admin.id, "POST", { email: rider.user.email, password: testPassword });
      const loginError = await response.json() as any;
      assert(
        response.status === 403 && loginError.error?.code === "FORBIDDEN",
        `Rider with ${rider.user.status} status did not receive the disabled-account response.`
      );
    }
    response = await request("/api/auth/login", admin.id, "POST", { email: pending.user.email, password: testPassword });
    assert(response.status === 200, "Pending rider could not log in to continue onboarding.");
    response = await request("/api/rider/availability", inactive.user.id, "PATCH", { availabilityStatus: "ONLINE" });
    assert(response.status === 401, "Inactive rider was authenticated for availability changes.");
    response = await request("/api/rider/availability", unverified.user.id, "PATCH", { availabilityStatus: "ONLINE" });
    assert(response.status === 401, "Unverified rider accessed the availability API.");
    response = await request("/api/rider/availability", missingDocuments.user.id, "PATCH", { availabilityStatus: "ONLINE" });
    assert(response.status === 403, "Rider with incomplete documents went online.");
    response = await request("/api/rider/availability", incompleteOnline.user.id);
    assert(response.status === 200, "Rider with incomplete verification could not read availability.");
    const incompleteAvailability = await response.json() as any;
    const incompleteOnlineProfile = await RiderProfile.findById(incompleteOnline.profile.id).lean();
    assert(
      incompleteAvailability.data.availabilityStatus === "OFFLINE" && incompleteOnlineProfile?.availabilityStatus === "OFFLINE",
      "Rider with incomplete verification remained online after availability refresh."
    );

    response = await request("/api/rider/availability", approved.user.id);
    assert(response.status === 200, "Approved rider could not read own availability.");
    const initialAvailability = await response.json() as any;
    assert(initialAvailability.data.availabilityStatus === "OFFLINE", "Approved rider did not start offline.");
    assert(
      initialAvailability.data.availabilityLocationSharingEnabled === false
      && initialAvailability.data.locationSharingEnabled === false,
      "Availability response did not expose separate consent while preserving the compatibility field."
    );

    response = await request("/api/rider/availability", approved.user.id, "PATCH", { availabilityStatus: "BUSY" });
    assert(response.status === 400, "Rider was allowed to manually select BUSY.");
    for (const body of [
      { availabilityStatus: "ONLINE", riderId: suspendAfterOnline.profile.id },
      { availabilityStatus: "ONLINE", userId: suspendAfterOnline.user.id },
      { availabilityStatus: "ONLINE", role: "SUPER_ADMIN" },
      { availabilityStatus: "ONLINE", approvalStatus: "APPROVED" },
      { availabilityStatus: "ONLINE", accountStatus: "ACTIVE" },
      { availabilityStatus: "ONLINE", isVerified: true }
    ]) {
      response = await request("/api/rider/availability", approved.user.id, "PATCH", body);
      assert(response.status === 400, "Availability update accepted an unauthorized field.");
    }
    assert((await RiderProfile.findById(suspendAfterOnline.profile.id).lean())?.availabilityStatus === "OFFLINE", "A supplied riderId changed another rider's status.");

    response = await request("/api/rider/availability", approved.user.id, "PATCH", { availabilityStatus: "ONLINE" });
    assert(response.status === 200, "Approved active verified rider could not go online.");
    let updated = await RiderProfile.findById(approved.profile.id).lean();
    assert(updated?.availabilityStatus === "ONLINE" && updated.lastOnlineAt instanceof Date, "Online state or lastOnlineAt was not persisted.");

    response = await request("/api/rider/location-consent", approved.user.id, "PATCH", { enabled: true });
    assert(response.status === 200, "Online rider could not explicitly enable availability location sharing.");
    const enabledConsent = await response.json() as any;
    assert(
      enabledConsent.data.availabilityLocationSharingEnabled === true,
      "Location consent response did not expose the new availability scope."
    );
    response = await request("/api/rider/availability/location", approved.user.id, "POST", { latitude: 40.7128, longitude: -74.006 });
    assert(response.status === 200, "Consenting online rider could not update their availability location.");
    assert(
      (await RiderProfile.findById(approved.profile.id).select("+availabilityLocation").lean())?.availabilityLocation?.updatedAt instanceof Date,
      "Availability location was not persisted in its dedicated field."
    );
    response = await request("/api/rider/location", approved.user.id, "POST", { latitude: 40.7128, longitude: -74.006 });
    assert(response.status === 200, "Legacy location endpoint did not adapt to the rider's availability scope.");
    response = await request("/api/rider/location", approved.user.id, "POST", { latitude: 91, longitude: -74.006 });
    assert(response.status === 400, "Rider location endpoint accepted an out-of-range latitude.");

    response = await request("/api/rider/availability", approved.user.id, "PATCH", { availabilityStatus: "OFFLINE" });
    assert(response.status === 200, "Approved rider could not go offline.");
    updated = await RiderProfile.findById(approved.profile.id).lean();
    assert(updated?.availabilityStatus === "OFFLINE" && updated.lastOfflineAt instanceof Date, "Offline state or lastOfflineAt was not persisted.");
    const offlineProfile = await RiderProfile.findById(approved.profile.id).select("+availabilityLocation").lean();
    assert(
      offlineProfile?.availabilityLocationSharingEnabled === false
      && !offlineProfile.availabilityLocation
      && offlineProfile.locationSharingEnabled === false,
      "Going offline did not revoke availability consent and clear its coordinates."
    );

    response = await request("/api/rider/availability", inactive.user.id);
    assert(response.status === 401, "Suspended rider was authenticated to read availability.");

    response = await request("/api/admin/riders/availability");
    assert(response.status === 401, "Unauthenticated admin availability request was not rejected.");
    response = await request("/api/admin/riders/availability", customer.id);
    assert(response.status === 403, "Non-admin accessed admin rider availability.");
    response = await request("/api/rider/availability", admin.id);
    assert(response.status === 403, "Super Admin could impersonate a rider through rider availability.");
    response = await request("/api/admin/riders/availability", admin.id);
    assert(response.status === 200, "Super Admin could not view rider availability.");
    const adminList = await response.json() as any;
    assert(adminList.data.some((rider: any) => rider._id === approved.profile.id && rider.availabilityStatus === "OFFLINE"), "Admin availability list did not include availability details.");
    assert(adminList.summary.availability.online === 0, "Admin availability summary returned an incorrect online count.");
    assert(adminList.summary.availability.busy === 1, "Admin availability summary omitted BUSY riders.");
    assert(!JSON.stringify(adminList).match(/cnicNumber|drivingLicenseNumber|vehicleRegistrationNumber|storagePath|passwordHash/i), "Admin availability list exposed private rider information.");
    response = await request("/api/admin/riders/availability?availability=ONLINE", admin.id);
    assert(response.status === 200 && (await response.json() as any).data.length === 0, "Admin availability filtering did not apply.");
    response = await request("/api/admin/riders/availability?availability=BUSY", admin.id);
    assert(response.status === 200 && (await response.json() as any).data.some((rider: any) => rider._id === busy.profile.id), "Admin BUSY availability filter did not apply.");

    response = await request(`/api/admin/riders/${suspendAfterOnline.profile.id}/approve`, admin.id, "POST", {});
    assert(response.status === 200, "Existing rider approval functionality regressed.");
    response = await request("/api/rider/availability", suspendAfterOnline.user.id, "PATCH", { availabilityStatus: "ONLINE" });
    assert(response.status === 200, "Approved test rider could not go online before suspension.");
    response = await request(`/api/admin/riders/${suspendAfterOnline.profile.id}/suspend`, admin.id, "POST", { reason: "Availability integration test." });
    assert(response.status === 200, "Existing rider suspension functionality regressed.");
    updated = await RiderProfile.findById(suspendAfterOnline.profile.id).lean();
    assert(updated?.status === "SUSPENDED" && updated.availabilityStatus === "OFFLINE", "Suspending an online rider did not force availability offline.");
    const suspendedAccount = await User.findById(suspendAfterOnline.user.id).select("+tokenVersion").lean();
    assert(suspendedAccount?.tokenVersion === 1, "Suspension did not increment the rider token version.");
    response = await request("/api/rider/deliveries/current", suspendAfterOnline.user.id);
    assert(response.status === 401, "Suspension did not revoke the rider's existing access token.");
    response = await request("/api/rider/deliveries/current", suspendAfterOnline.user.id, "GET", undefined, 1);
    assert(response.status === 401, "A suspended rider session accessed delivery details.");
    response = await request(`/api/admin/riders/${suspendAfterOnline.profile.id}/reactivate`, admin.id, "POST", {});
    assert(response.status === 200, "A suspended rider could not be reactivated.");
    const reactivatedAccount = await User.findById(suspendAfterOnline.user.id).select("+tokenVersion").lean();
    assert(reactivatedAccount?.tokenVersion === 2, "Reactivation did not revoke sessions created during suspension.");
    response = await request("/api/rider/deliveries/current", suspendAfterOnline.user.id, "GET", undefined, 1);
    assert(response.status === 401, "A session created during suspension became active after reactivation.");

    const pendingToReject = await createRider();
    response = await request(`/api/admin/riders/${pendingToReject.profile.id}/reject`, admin.id, "POST", { reason: "Availability test rejection." });
    assert(response.status === 200, "Existing rider rejection functionality regressed.");
    updated = await RiderProfile.findById(pendingToReject.profile.id).lean();
    assert(updated?.status === "REJECTED" && updated.availabilityStatus === "OFFLINE", "Rejecting a rider did not preserve offline availability.");

    console.log("Rider availability integration checks passed: authentication/RBAC, eligibility, protected transitions, location consent/privacy, admin monitoring, suspension/revocation/reactivation.");
  } finally {
    if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Rider availability integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
