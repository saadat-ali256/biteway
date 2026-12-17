import dotenv from "dotenv";
import mongoose from "mongoose";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomBytes } from "node:crypto";
import app from "../app";
import { User } from "../models/User";
import { RiderProfile } from "../models/RiderProfile";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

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
  const dbName = `food_delivery_rider_test_${process.pid}_${suffix}`;
  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const previousStorageRoot = process.env.PRIVATE_DOCUMENT_STORAGE_ROOT;
  const storageRoot = await mkdtemp(path.join(os.tmpdir(), "food-delivery-admin-rider-"));
  process.env.PRIVATE_DOCUMENT_STORAGE_ROOT = storageRoot;
  let server: Server | undefined;
  const storageDir = path.join(storageRoot, "rider-documents");
  const documentId = new mongoose.Types.ObjectId().toString();
  const testFile = path.join(storageDir, `rider-test-${suffix}.png`);
  const document = (
    kind: "CNIC_FRONT" | "CNIC_BACK" | "PROFILE_PHOTO" | "LICENSE" | "VEHICLE_REGISTRATION",
    originalName: string,
    id = new mongoose.Types.ObjectId().toString()
  ) => ({
    documentId: id,
    kind,
    storagePath: path.basename(testFile),
    originalName,
    mimeType: "image/png",
    size: 11,
    uploadedAt: new Date()
  });

  try {
    await mongoose.connect(uri, { dbName });
    await mkdir(storageDir, { recursive: true });
    await writeFile(testFile, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]));

    const admin = await User.create({ name: "Rider Test Admin", email: `rider-admin-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const customer = await User.create({ name: "Rider Test Customer", email: `rider-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const riderUser = await User.create({ name: "Rider Test Driver", email: `rider-${suffix}@example.test`, phone: "+15550001111", role: "RIDER", status: "PENDING", emailVerified: true, tokenVersion: 0 });
    const rider = await RiderProfile.create({
      userId: riderUser._id,
      name: "Rider Test Driver",
      email: riderUser.email,
      phone: "+15550001111",
      address: "100 Rider Test Lane",
      cnicNumber: "12345-1234567-1",
      cnicMasked: "*******4567",
      cnicFront: document("CNIC_FRONT", "cnic-front.png", documentId),
      cnicBack: document("CNIC_BACK", "cnic-back.png"),
      profilePhoto: document("PROFILE_PHOTO", "profile.png"),
      drivingLicenseImage: document("LICENSE", "license.png"),
      licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      vehicleType: "Motorbike",
      vehicleMakeModel: "Test 125",
      vehicleRegistrationNumber: "TEST-1234",
      vehicleRegistrationMasked: "****1234",
      vehicleRegistrationDocument: document("VEHICLE_REGISTRATION", "registration.png"),
      vehicleColor: "Red",
      status: "PENDING"
    });
    const incompleteUser = await User.create({
      name: "Incomplete Rider",
      email: `incomplete-rider-${suffix}@example.test`,
      role: "RIDER",
      status: "PENDING",
      emailVerified: true,
      tokenVersion: 0
    });
    const incompleteRider = await RiderProfile.create({
      userId: incompleteUser._id,
      name: incompleteUser.name,
      email: incompleteUser.email,
      phone: "+15550002222",
      address: "200 Incomplete Rider Lane",
      status: "PENDING"
    });

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => { server!.once("listening", resolve); server!.once("error", reject); });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const csrf = randomBytes(32).toString("base64url");
    const headers = (userId: string) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json"
    });

    let response = await fetch(`${baseUrl}/api/admin/riders`);
    assert(response.status === 401, "Unauthenticated rider list did not return 401.");

    response = await fetch(`${baseUrl}/api/admin/riders`, { headers: headers(customer.id) });
    assert(response.status === 403, "Customer rider list did not return 403.");

    response = await fetch(`${baseUrl}/api/admin/riders?page=1&limit=10&search=Test Driver&status=PENDING`, { headers: headers(admin.id) });
    assert(response.status === 200, "Admin rider list did not return 200.");
    const listPayload = await response.json() as any;
    assert(listPayload.data.length === 1 && listPayload.pagination.total === 1, "Rider search/filter/pagination failed.");
    assert(!JSON.stringify(listPayload).match(/cnicNumber|drivingLicenseNumber|vehicleRegistrationNumber|passwordHash|otp|secret/i), "Rider list leaked sensitive fields.");

    response = await fetch(`${baseUrl}/api/admin/riders?status=%24ne`, { headers: headers(admin.id) });
    assert(response.status === 400, "Invalid status filter did not return 400.");

    response = await fetch(`${baseUrl}/api/admin/riders/not-an-id`, { headers: headers(admin.id) });
    assert(response.status === 400, "Invalid rider ID did not return 400.");

    response = await fetch(`${baseUrl}/api/admin/riders/${rider.id}`, { headers: headers(admin.id) });
    assert(response.status === 200, "Rider detail did not return 200.");
    const detail = await response.json() as any;
    assert(detail.data.cnicMasked === "*******4567" && detail.data.documents.cnicFront.documentId === documentId, "Rider details or masked CNIC failed.");
    assert(!JSON.stringify(detail).includes("12345-1234567-1"), "Full CNIC was exposed.");

    response = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/documents/${documentId}`, { headers: headers(customer.id) });
    assert(response.status === 403, "Customer document access did not return 403.");

    response = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/documents/${documentId}`);
    assert(response.status === 401, "Unauthenticated document access did not return 401.");

    response = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/documents/${documentId}`, { headers: headers(admin.id) });
    assert(response.status === 200 && response.headers.get("content-type") === "image/png", "Admin document access failed.");

    response = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/reject`, { method: "POST", headers: headers(admin.id), body: JSON.stringify({}) });
    assert(response.status === 400, "Missing rejection reason did not return 400.");

    response = await fetch(`${baseUrl}/api/admin/riders/${incompleteRider.id}/approve`, { method: "POST", headers: headers(admin.id), body: JSON.stringify({}) });
    assert(response.status === 409, "Rider with incomplete verification was approved.");

    response = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/approve`, { method: "POST", headers: headers(admin.id), body: JSON.stringify({ notes: "Identity fields reviewed." }) });
    if (response.status !== 200) {
      throw new Error(`Rider approval failed: HTTP ${response.status} ${JSON.stringify(await response.json())}`);
    }

    response = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/approve`, { method: "POST", headers: headers(admin.id), body: JSON.stringify({}) });
    assert(response.status === 409, "Duplicate approval did not return 409.");

    response = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/suspend`, { method: "POST", headers: headers(admin.id), body: JSON.stringify({ reason: "Safety review required." }) });
    assert(response.status === 200, "Rider suspension failed.");

    response = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/reactivate`, { method: "POST", headers: headers(admin.id), body: JSON.stringify({ notes: "Safety review cleared." }) });
    assert(response.status === 200, "Rider reactivation failed.");

    response = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/reject`, { method: "POST", headers: headers(admin.id), body: JSON.stringify({ reason: "Identity details do not match." }) });
    assert(response.status === 409, "Reject after approval/reactivation should be invalid.");

    response = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/history`, { headers: headers(admin.id) });
    assert(response.status === 200, "Rider history did not return 200.");
    const history = await response.json() as any;
    assert(history.data.length >= 3, "Review history audit entries are missing.");
    assert(await AdminAuditLog.countDocuments({ entityId: rider.id.toString() }) >= 3, "Rider review audit log entries are missing.");
    assert(await AdminAuditLog.countDocuments({ action: "RIDER_DOCUMENT_VIEW", entityId: documentId }) === 1, "Document access audit log entry is missing.");

    const missingDocument = await fetch(`${baseUrl}/api/admin/riders/${rider.id}/documents/${new mongoose.Types.ObjectId().toString()}`, { headers: headers(admin.id) });
    assert(missingDocument.status === 404, "Missing document did not return 404.");

    console.log("Admin rider integration checks passed: auth, privacy, list/search/filter, details, secure document access, approval, rejection validation, suspension, reactivation, history, and audit log.");
  } finally {
    await rm(testFile, { force: true }).catch(() => undefined);
    if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
    if (previousStorageRoot === undefined) delete process.env.PRIVATE_DOCUMENT_STORAGE_ROOT;
    else process.env.PRIVATE_DOCUMENT_STORAGE_ROOT = previousStorageRoot;
    await rm(storageRoot, { recursive: true, force: true });
  }
}

run().catch((error: unknown) => {
  console.error("Admin rider integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
