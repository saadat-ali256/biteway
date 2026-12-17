import dotenv from "dotenv";
import mongoose from "mongoose";
import net from "node:net";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import app from "../app";
import { User } from "../models/User";
import { RiderProfile } from "../models/RiderProfile";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Rider onboarding tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  let smtpServer: net.Server | undefined;
  let smtpPort = 0;
  const captured: string[] = [];
  smtpServer = net.createServer((socket) => {
    let body = "";
    let inData = false;
    socket.write("220 localhost ESMTP test\r\n");
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      if (inData) {
        body += chunk;
        if (body.includes("\r\n.\r\n")) {
          captured.push(body.split("\r\n.\r\n")[0]);
          body = "";
          inData = false;
          socket.write("250 captured\r\n");
        }
      } else {
        for (const line of chunk.toString().split(/\r?\n/)) {
          if (/^EHLO|^HELO/i.test(line)) socket.write("250-localhost\r\n250 AUTH LOGIN\r\n");
          else if (/^MAIL FROM|^RCPT TO/i.test(line)) socket.write("250 ok\r\n");
          else if (/^DATA/i.test(line)) { inData = true; body = ""; socket.write("354 end data\r\n"); }
          else if (/^QUIT/i.test(line)) socket.end("221 bye\r\n");
        }
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    smtpServer!.once("error", reject);
    smtpServer!.listen(0, "127.0.0.1", () => { smtpPort = (smtpServer!.address() as AddressInfo).port; resolve(); });
  });
  process.env.SMTP_HOST = "127.0.0.1";
  process.env.SMTP_PORT = String(smtpPort);
  process.env.SMTP_SECURE = "false";
  process.env.SMTP_FROM = "test@biteway.local";
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASSWORD;

  const dbName = `food_delivery_rider_onboarding_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  const previousStorageRoot = process.env.PRIVATE_DOCUMENT_STORAGE_ROOT;
  const storageRoot = await mkdtemp(path.join(os.tmpdir(), "food-delivery-rider-docs-"));
  process.env.PRIVATE_DOCUMENT_STORAGE_ROOT = storageRoot;
  let server: Server | undefined;
  try {
    await mongoose.connect(process.env.MONGODB_URI!, { dbName });
    const suffix = randomBytes(5).toString("hex");
    const admin = await User.create({ name: "Rider Onboarding Admin", email: `rider-onboarding-admin-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const customer = await User.create({ name: "Rider Onboarding Customer", email: `rider-onboarding-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => { server!.once("listening", resolve); server!.once("error", reject); });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const csrf = randomBytes(32).toString("base64url");
    const headers = (userId: string, tokenVersion = 0) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, tokenVersion)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json"
    });

    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB", "base64").toString("base64");
    const pdf = Buffer.from("%PDF-1.4 test document").toString("base64");
    const riderEmail = `rider-onboarding-${suffix}@example.test`;
    const body = {
      name: "Rider Onboarding Test",
      email: riderEmail,
      phone: "+15550004001",
      password: "Rider-Onboarding1!",
      confirmPassword: "Rider-Onboarding1!",
      address: "400 Rider Test Lane",
      dateOfBirth: "1995-05-20",
      cnicNumber: "12345-1234567-1",
      drivingLicenseNumber: "DL-123456",
      licenseExpiryDate: "2035-12-31",
      vehicleType: "Motorbike",
      vehicleMake: "Test Make",
      vehicleModel: "Test Model",
      vehicleColor: "Black",
      vehicleRegistrationNumber: "RIDER-1234",
      documents: {
        cnicFront: { fileName: "cnic-front.png", mimeType: "image/png", base64: png },
        cnicBack: { fileName: "cnic-back.png", mimeType: "image/png", base64: png },
        profilePhoto: { fileName: "profile.png", mimeType: "image/png", base64: png },
        drivingLicense: { fileName: "license.pdf", mimeType: "application/pdf", base64: pdf },
        vehicleRegistration: { fileName: "registration.png", mimeType: "image/png", base64: png }
      }
    };

    let response = await fetch(`${baseUrl}/api/auth/rider/register`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify(body)
    });
    assert(response.status === 201, "Rider registration did not return 201.");

    response = await fetch(`${baseUrl}/api/auth/rider/register`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify(body)
    });
    assert(response.status === 409, "Duplicate rider registration did not return 409.");

    response = await fetch(`${baseUrl}/api/auth/rider/register`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ ...body, email: `injected-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", password: "weak" })
    });
    assert(response.status === 400, "Privileged role, status or weak-password injection was accepted.");

    response = await fetch(`${baseUrl}/api/auth/rider/register`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ ...body, email: `invalid-doc-${suffix}@example.test`, documents: { ...body.documents, cnicFront: { fileName: "bad.exe", mimeType: "application/x-msdownload", base64: "TVpUZXN0" } } })
    });
    assert(response.status === 400, "Executable or unsupported rider document was accepted.");

    response = await fetch(`${baseUrl}/api/auth/rider/register`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({
        ...body,
        email: `oversized-${suffix}@example.test`,
        documents: { ...body.documents, cnicFront: { fileName: "oversized.png", mimeType: "image/png", base64: "A".repeat(14_000_001) } }
      })
    });
    assert(response.status === 400, "Oversized rider document was accepted.");

    const user = await User.findOne({ email: riderEmail }).lean();
    const profile = await RiderProfile.findOne({ userId: user!._id }).lean();
    assert(user?.role === "RIDER" && user.status === "PENDING" && user.emailVerified === false, "Rider account state is incorrect.");
    assert(profile?.status === "PENDING" && profile.availabilityStatus === "OFFLINE" && profile.cnicFront && profile.cnicBack && profile.profilePhoto && profile.drivingLicenseImage && profile.vehicleRegistrationDocument, "Rider profile, default availability, or documents are incomplete.");
    assert(!JSON.stringify(profile).includes("12345-1234567-1"), "Full CNIC appeared in public rider profile.");

    await new Promise((resolve) => setTimeout(resolve, 500));
    const email = captured.find((text) => text.includes(riderEmail));
    assert(Boolean(email), "OTP email was not captured.");
    const otpMatch = email!.match(/code is\s*([0-9]{6})/i) ?? email!.match(/>([0-9]{6})</);
    assert(Boolean(otpMatch), "Captured OTP email did not contain a code.");
    let otp = otpMatch![1];

    response = await fetch(`${baseUrl}/api/auth/rider/verify-email`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ email: riderEmail, otp: "000000" })
    });
    assert(response.status === 400, "Invalid OTP did not return 400.");

    await User.updateOne({ email: riderEmail }, { $set: { emailVerificationOtpExpiresAt: new Date(Date.now() - 1000) } });
    response = await fetch(`${baseUrl}/api/auth/rider/verify-email`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ email: riderEmail, otp })
    });
    assert(response.status === 400, "Expired rider OTP did not return 400.");

    await User.updateOne({ email: riderEmail }, { $set: { emailVerificationOtpSentAt: new Date(Date.now() - 60_000) } });
    response = await fetch(`${baseUrl}/api/auth/resend-otp`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ email: riderEmail, purpose: "verification" })
    });
    assert(response.status === 200, "Rider OTP resend after expiry did not return 200.");
    await new Promise((resolve) => setTimeout(resolve, 300));
    const resentEmail = captured[captured.length - 1];
    const resentOtpMatch = resentEmail?.match(/code is\s*([0-9]{6})/i) ?? resentEmail?.match(/>([0-9]{6})</);
    assert(Boolean(resentOtpMatch), "Resent OTP email did not contain a code.");
    otp = resentOtpMatch![1];

    await User.updateOne({ email: riderEmail }, { $set: { emailVerificationOtpExpiresAt: new Date(Date.now() + 10 * 60 * 1000), emailVerificationOtpAttempts: 5 } });
    response = await fetch(`${baseUrl}/api/auth/rider/verify-email`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ email: riderEmail, otp })
    });
    assert(response.status === 400, "Rider OTP attempt limit did not return 400.");
    await User.updateOne({ email: riderEmail }, { $set: { emailVerificationOtpAttempts: 0 } });

    response = await fetch(`${baseUrl}/api/auth/resend-otp`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ email: riderEmail, purpose: "verification" })
    });
    assert(response.status === 429, "Rider resend-cooldown did not return 429 RATE_LIMITED.");

    response = await fetch(`${baseUrl}/api/auth/rider/verify-email`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ email: riderEmail, otp })
    });
    if (response.status !== 200) {
      throw new Error(`Rider OTP verification failed: HTTP ${response.status} ${JSON.stringify(await response.json())}`);
    }
    const verifiedUser = await User.findById(user!._id).lean();
    assert(verifiedUser?.emailVerified === true && verifiedUser.status === "PENDING", "Verified rider account state is incorrect.");

    const riderHeaders = headers(user!._id.toString());
    response = await fetch(`${baseUrl}/api/rider/dashboard`, { headers: riderHeaders });
    if (response.status !== 200) {
      throw new Error(`Pending rider dashboard failed: HTTP ${response.status} ${JSON.stringify(await response.json())}`);
    }
    const dashboard = await response.json() as any;
    assert(dashboard.data.profile.status === "PENDING", "Pending rider dashboard status is incorrect.");

    response = await fetch(`${baseUrl}/api/rider/deliveries`, { headers: riderHeaders });
    assert(response.status === 403, "Pending rider delivery access did not return 403.");

    const documentId = profile!.cnicFront.documentId;
    response = await fetch(`${baseUrl}/api/rider/documents/${documentId}`, { headers: headers(customer.id) });
    assert(response.status === 403, "Customer rider document access did not return 403.");
    response = await fetch(`${baseUrl}/api/rider/documents/${documentId}`, { headers: riderHeaders });
    assert(response.status === 200, "Rider own document access failed.");
    const crossRider = await User.create({
      name: "Cross Rider Test",
      email: `cross-rider-${suffix}@example.test`,
      role: "RIDER",
      status: "PENDING",
      emailVerified: true,
      tokenVersion: 0
    });
    await RiderProfile.create({
      userId: crossRider._id,
      name: "Cross Rider Test",
      email: crossRider.email,
      phone: "+15550004999",
      address: "499 Cross Rider Lane",
      status: "PENDING"
    });
    response = await fetch(`${baseUrl}/api/rider/documents/${documentId}`, { headers: headers(crossRider._id.toString()) });
    assert(response.status === 404, "Cross-rider document access should not disclose the document.");
    response = await fetch(`${baseUrl}/api/admin/riders/${profile!._id}/documents/${documentId}`, { headers: headers(admin.id) });
    if (response.status !== 200) {
      throw new Error(`Super Admin rider document access failed: HTTP ${response.status} ${JSON.stringify(await response.json())}`);
    }

    response = await fetch(`${baseUrl}/api/admin/riders/${profile!._id}/approve`, { method: "POST", headers: headers(admin.id), body: JSON.stringify({}) });
    assert(response.status === 200, "Rider approval failed.");
    const approvedUser = await User.findById(user!._id).lean();
    const approvedProfile = await RiderProfile.findById(profile!._id).lean();
    assert(approvedUser?.status === "ACTIVE" && approvedProfile?.status === "APPROVED", "Approval did not activate rider.");

    const legacyUser = await User.create({
      name: "Legacy Incomplete Rider",
      email: `legacy-incomplete-rider-${suffix}@example.test`,
      phone: "+15550004002",
      role: "RIDER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const legacyProfile = await RiderProfile.create({
      userId: legacyUser._id,
      name: legacyUser.name,
      email: legacyUser.email,
      phone: "+15550004002",
      address: "402 Legacy Rider Lane",
      status: "APPROVED",
      availabilityStatus: "ONLINE"
    });
    response = await fetch(`${baseUrl}/api/rider/application`, {
      method: "POST",
      headers: headers(legacyUser.id),
      body: JSON.stringify({ documents: body.documents, licenseExpiryDate: body.licenseExpiryDate })
    });
    if (response.status !== 200) {
      throw new Error(`Approved incomplete rider resubmission failed: HTTP ${response.status} ${JSON.stringify(await response.json())}`);
    }
    const resubmitted = await response.json() as any;
    assert(
      resubmitted.data.profile.status === "PENDING" &&
      resubmitted.data.account.status === "PENDING" &&
      resubmitted.data.profile.availabilityStatus === "OFFLINE",
      "Uploading missing documents did not return the approved rider to pending review and offline."
    );
    response = await fetch(`${baseUrl}/api/admin/riders/${legacyProfile.id}/approve`, {
      method: "POST",
      headers: headers(admin.id),
      body: JSON.stringify({})
    });
    assert(response.status === 200, "Admin could not approve the completed rider resubmission.");

    response = await fetch(`${baseUrl}/api/rider/deliveries`, { headers: riderHeaders });
    assert(response.status === 200, "Approved rider delivery foundation failed.");

    response = await fetch(`${baseUrl}/api/admin/riders/${profile!._id}/suspend`, { method: "POST", headers: headers(admin.id), body: JSON.stringify({ reason: "Temporary safety suspension." }) });
    assert(response.status === 200, "Rider suspension failed.");
    response = await fetch(`${baseUrl}/api/rider/deliveries`, { headers: riderHeaders });
    assert(response.status === 401, "Suspended rider session was not revoked.");

    response = await fetch(`${baseUrl}/api/admin/riders/${profile!._id}/reactivate`, { method: "POST", headers: headers(admin.id), body: JSON.stringify({}) });
    assert(response.status === 200, "Rider reactivation failed.");
    response = await fetch(`${baseUrl}/api/rider/deliveries`, { headers: riderHeaders });
    assert(response.status === 401, "Reactivation restored a revoked rider session.");
    const reactivatedUser = await User.findById(user!._id).select("+tokenVersion").lean();
    response = await fetch(`${baseUrl}/api/rider/deliveries`, { headers: headers(user!._id.toString(), reactivatedUser!.tokenVersion) });
    assert(response.status === 200, "Freshly authenticated reactivated rider delivery access failed.");

    const rejectedUser = await User.create({
      name: "Rejected Rider Test",
      email: `rejected-rider-${suffix}@example.test`,
      phone: "+15550004002",
      role: "RIDER",
      status: "PENDING",
      emailVerified: true,
      tokenVersion: 0
    });
    const rejectedProfile = await RiderProfile.create({
      userId: rejectedUser._id,
      name: "Rejected Rider Test",
      email: rejectedUser.email,
      phone: "+15550004002",
      address: "401 Rejected Lane",
      cnicMasked: "****0402",
      vehicleType: "Motorbike",
      vehicleMake: "Rejected Make",
      vehicleModel: "Rejected Model",
      vehicleMakeModel: "Rejected Make Rejected Model",
      vehicleRegistrationMasked: "****0402",
      status: "PENDING"
    });
    response = await fetch(`${baseUrl}/api/admin/riders/${rejectedProfile._id}/reject`, {
      method: "POST",
      headers: headers(admin.id),
      body: JSON.stringify({})
    });
    assert(response.status === 400, "Missing rider rejection reason did not return 400.");
    response = await fetch(`${baseUrl}/api/admin/riders/${rejectedProfile._id}/reject`, {
      method: "POST",
      headers: headers(admin.id),
      body: JSON.stringify({ reason: "Required vehicle evidence is incomplete." })
    });
    assert(response.status === 200, "Rejected rider application failed.");
    const rejectedProfileAfter = await RiderProfile.findById(rejectedProfile._id).lean();
    const rejectedUserAfter = await User.findById(rejectedUser._id).lean();
    assert(rejectedProfileAfter?.status === "REJECTED" && rejectedProfileAfter.rejectionReason, "Rejected rider reason/status was not stored.");
    assert(rejectedUserAfter?.status === "REJECTED", "Rejected rider account status was not applied.");

    const rejectedHeaders = headers(rejectedUser._id.toString());
    response = await fetch(`${baseUrl}/api/rider/application`, {
      method: "POST",
      headers: rejectedHeaders,
      body: JSON.stringify({ address: "402 Resubmitted Lane", vehicleMake: "Resubmitted Make", vehicleModel: "Resubmitted Model" })
    });
    assert(response.status === 401, "Rejected rider was authenticated for application resubmission.");
    const resubmittedProfile = await RiderProfile.findById(rejectedProfile._id).lean();
    const resubmittedUser = await User.findById(rejectedUser._id).lean();
    assert(resubmittedProfile?.status === "REJECTED" && resubmittedUser?.status === "REJECTED", "Rejected rider status changed without authentication.");

    response = await fetch(`${baseUrl}/api/admin/riders/${profile!._id}/reject`, { method: "POST", headers: headers(admin.id), body: JSON.stringify({ reason: "Invalid action test." }) });
    assert(response.status === 409, "Rejected rider action after approval/reactivation unexpectedly succeeded.");

    console.log("Rider onboarding integration checks passed: registration, OTP, document privacy, pending restrictions, approval, suspension/reactivation, and admin access.");
  } finally {
    if (smtpServer?.listening) await new Promise<void>((resolve) => smtpServer!.close(() => resolve()));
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
  console.error("Rider onboarding integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
