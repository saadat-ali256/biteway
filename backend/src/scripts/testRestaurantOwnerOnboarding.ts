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
import { Restaurant } from "../models/Restaurant";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Owner onboarding tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  let smtpServer: net.Server | undefined;
  let smtpPort = 0;
  let capturedEmails: string[] = [];

  smtpServer = net.createServer((socket) => {
    let body = "";
    let inData = false;
    socket.write("220 localhost ESMTP test\r\n");
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      if (inData) {
        body += chunk;
        if (body.includes("\r\n.\r\n")) {
          const raw = body.split("\r\n.\r\n")[0];
          capturedEmails.push(raw);
          body = "";
          inData = false;
          socket.write("250 2.0.0 captured\r\n");
        }
      } else {
        const lines = chunk.toString().split(/\r?\n/);
        for (const line of lines) {
          if (/^EHLO|^HELO/i.test(line)) socket.write("250-localhost\r\n250 AUTH LOGIN\r\n");
          else if (/^MAIL FROM|^RCPT TO/i.test(line)) socket.write("250 2.1.0 ok\r\n");
          else if (/^DATA/i.test(line)) {
            inData = true;
            body = "";
            socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
          } else if (/^QUIT/i.test(line)) socket.end("221 2.0.0 bye\r\n");
        }
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    smtpServer!.once("error", reject);
    smtpServer!.listen(0, "127.0.0.1", () => {
      smtpPort = (smtpServer!.address() as AddressInfo).port;
      resolve();
    });
  });
  process.env.SMTP_HOST = "127.0.0.1";
  process.env.SMTP_PORT = String(smtpPort);
  process.env.SMTP_SECURE = "false";
  process.env.SMTP_FROM = "test@biteway.local";
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASSWORD;

  const dbName = `food_delivery_owner_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  const previousStorageRoot = process.env.PRIVATE_DOCUMENT_STORAGE_ROOT;
  const storageRoot = await mkdtemp(path.join(os.tmpdir(), "food-delivery-owner-docs-"));
  process.env.PRIVATE_DOCUMENT_STORAGE_ROOT = storageRoot;
  let server: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    const suffix = randomBytes(5).toString("hex");
    const admin = await User.create({
      name: "Owner Test Admin",
      email: `owner-admin-${suffix}@example.test`,
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const customer = await User.create({
      name: "Owner Test Customer",
      email: `owner-customer-${suffix}@example.test`,
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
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

    const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB", "base64").toString("base64");
    const ownerEmail = `owner-${suffix}@example.test`;
    const ownerBody = {
      name: "Owner Test",
      email: ownerEmail,
      phone: "+15550001001",
      password: "Restaurant-Owner1!",
      confirmPassword: "Restaurant-Owner1!",
      restaurantName: `Owner Test Kitchen ${suffix}`,
      restaurantDescription: "Temporary isolated restaurant application.",
      restaurantAddress: "100 Owner Test Lane",
      contactPhone: "+15550001002",
      contactEmail: ownerEmail,
      cuisineCategory: "Test Cuisine",
      operatingHours: "Mon-Sun 09:00-21:00",
      documents: {
        logo: { fileName: "logo.png", mimeType: "image/png", base64: tinyPng },
        businessRegistration: { fileName: "business.pdf", mimeType: "application/pdf", base64: Buffer.from("%PDF-1.4 test").toString("base64") }
      }
    };

    let response = await fetch(`${baseUrl}/api/auth/restaurant-owner/register`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify(ownerBody)
    });
    assert(response.status === 201, "Restaurant owner registration did not return 201.");

    response = await fetch(`${baseUrl}/api/auth/restaurant-owner/register`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify(ownerBody)
    });
    assert(response.status === 409, "Duplicate owner registration did not return 409.");

    response = await fetch(`${baseUrl}/api/auth/restaurant-owner/register`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ ...ownerBody, email: `weak-${suffix}@example.test`, password: "weak", confirmPassword: "weak", role: "SUPER_ADMIN" })
    });
    assert(response.status === 400, "Weak password or privileged role injection was accepted.");

    const owner = await User.findOne({ email: ownerEmail }).lean();
    assert(owner && owner.role === "RESTAURANT_OWNER" && owner.status === "PENDING" && owner.emailVerified === false, "Owner account state is incorrect.");
    const restaurant = await Restaurant.findOne({ ownerId: owner!._id }).lean();
    assert(restaurant?.status === "PENDING", "Restaurant application was not pending.");
    assert(restaurant?.logo && restaurant?.businessRegistrationDocument, "Private restaurant documents were not stored.");
    assert(!JSON.stringify(owner).match(/passwordHash|otp/i), "Owner registration response/database privacy check failed.");

    await new Promise((resolve) => setTimeout(resolve, 500));
    const email = capturedEmails.find((text) => text.includes(ownerEmail));
    assert(Boolean(email), "OTP email was not captured through the local SMTP server.");
    const otpMatch = email!.match(/code is\s*([0-9]{6})/i) ?? email!.match(/>([0-9]{6})</);
    assert(Boolean(otpMatch), "Captured email did not contain a 6-digit OTP.");
    let otp = otpMatch![1];

    response = await fetch(`${baseUrl}/api/auth/restaurant-owner/verify-email`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ email: ownerEmail, otp: "000000" })
    });
    assert(response.status === 400, "Invalid OTP did not return 400.");

    await User.updateOne({ email: ownerEmail }, { $set: { emailVerificationOtpExpiresAt: new Date(Date.now() - 1000) } });
    response = await fetch(`${baseUrl}/api/auth/restaurant-owner/verify-email`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ email: ownerEmail, otp })
    });
    assert(response.status === 400, "Expired OTP did not return 400.");

    await User.updateOne({ email: ownerEmail }, { $set: { emailVerificationOtpSentAt: new Date(Date.now() - 60_000) } });
    response = await fetch(`${baseUrl}/api/auth/resend-otp`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ email: ownerEmail, purpose: "verification" })
    });
    assert(response.status === 200, "OTP resend did not return 200.");
    await new Promise((resolve) => setTimeout(resolve, 300));
    const resendEmail = capturedEmails[capturedEmails.length - 1];
    const resendOtpMatch = resendEmail?.match(/code is\s*([0-9]{6})/i) ?? resendEmail?.match(/>([0-9]{6})</);
    assert(Boolean(resendOtpMatch), "Resent OTP email did not contain a code.");
    otp = resendOtpMatch![1];

    await User.updateOne({ email: ownerEmail }, { $set: { emailVerificationOtpAttempts: 5 } });
    response = await fetch(`${baseUrl}/api/auth/restaurant-owner/verify-email`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ email: ownerEmail, otp })
    });
    assert(response.status === 400, "OTP attempt-limit protection did not return 400.");
    await User.updateOne({ email: ownerEmail }, { $set: { emailVerificationOtpAttempts: 0 } });

    response = await fetch(`${baseUrl}/api/auth/restaurant-owner/verify-email`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({ email: ownerEmail, otp })
    });
    assert(response.status === 200, "Valid owner OTP verification failed.");

    const verifiedOwner = await User.findById(owner!._id).lean();
    assert(verifiedOwner?.emailVerified === true && verifiedOwner.status === "PENDING", "Owner remained incorrectly verified/state.");

    response = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: headers(owner!._id.toString()),
      body: JSON.stringify({ email: ownerEmail, password: "Restaurant-Owner1!" })
    });
    assert(response.status === 200, "Pending owner login was not allowed.");

    const ownerLoginHeaders = headers(owner!._id.toString());
    response = await fetch(`${baseUrl}/api/restaurant-owner/dashboard`, { headers: ownerLoginHeaders });
    assert(response.status === 200, "Pending owner dashboard did not return 200.");
    const dashboard = await response.json() as any;
    assert(dashboard.data.restaurant.status === "PENDING", "Pending owner dashboard status is incorrect.");

    response = await fetch(`${baseUrl}/api/restaurant-owner/application`, {
      method: "POST",
      headers: ownerLoginHeaders,
      body: JSON.stringify({
        restaurantName: `Resubmitted ${suffix}`,
        restaurantDescription: "Resubmission test",
        restaurantAddress: "200 Updated Owner Lane",
        contactPhone: "+15550001003",
        contactEmail: ownerEmail,
        cuisineCategory: "Updated Test",
        operatingHours: "Daily"
      })
    });
    assert(response.status === 200, "Pending owner application submission failed.");

    response = await fetch(`${baseUrl}/api/admin/restaurants`, { headers: headers(admin.id) });
    assert(response.status === 200, "Super Admin restaurant list failed.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurant!._id}/approve`, {
      method: "POST",
      headers: headers(admin.id),
      body: JSON.stringify({})
    });
    assert(response.status === 200, "Restaurant approval failed.");
    const approvedOwner = await User.findById(owner!._id).lean();
    const approvedRestaurant = await Restaurant.findById(restaurant!._id).lean();
    assert(approvedOwner?.status === "ACTIVE" && approvedOwner.role === "RESTAURANT_OWNER", "Approval did not activate owner.");
    assert(approvedRestaurant?.status === "APPROVED", "Approval did not activate restaurant.");

    response = await fetch(`${baseUrl}/api/restaurant-owner/menu/categories`, {
      method: "POST",
      headers: ownerLoginHeaders,
      body: JSON.stringify({ category: "Sides" })
    });
    assert(response.status === 201, "Approved owner could not save a new menu category.");
    const savedCategory = await response.json() as any;
    assert(savedCategory.data.categories.includes("Sides"), "Saved category was not returned.");
    response = await fetch(`${baseUrl}/api/restaurant-owner/menu`, { headers: ownerLoginHeaders });
    assert(response.status === 200, "Saved restaurant categories could not be reloaded.");
    const menuWithSavedCategory = await response.json() as any;
    assert(menuWithSavedCategory.data.categories.includes("Sides"), "Saved category did not persist in the restaurant menu.");
    response = await fetch(`${baseUrl}/api/restaurant-owner/menu/categories`, {
      method: "POST",
      headers: ownerLoginHeaders,
      body: JSON.stringify({ category: " sides " })
    });
    assert(response.status === 200, "Duplicate category was not handled idempotently.");
    const duplicateCategory = await response.json() as any;
    assert(duplicateCategory.data.categories.filter((category: string) => category.toLowerCase() === "sides").length === 1, "Duplicate category was stored more than once.");
    response = await fetch(`${baseUrl}/api/restaurant-owner/menu/categories`, {
      method: "POST",
      headers: ownerLoginHeaders,
      body: JSON.stringify({ category: " " })
    });
    assert(response.status === 400, "Empty menu category was accepted.");

    const operatingSchedule = Object.fromEntries([
      ["monday", { open: "09:00", close: "21:00", closed: false }],
      ["tuesday", { open: "09:00", close: "21:00", closed: false }],
      ["wednesday", { open: "09:00", close: "21:00", closed: false }],
      ["thursday", { open: "09:00", close: "21:00", closed: false }],
      ["friday", { open: "09:00", close: "22:00", closed: false }],
      ["saturday", { open: "10:00", close: "22:00", closed: false }],
      ["sunday", { open: "", close: "", closed: true }]
    ]);
    response = await fetch(`${baseUrl}/api/restaurant-owner/profile`, {
      method: "PATCH",
      headers: ownerLoginHeaders,
      body: JSON.stringify({
        name: "Updated Test Restaurant",
        operatingSchedule,
        isAvailable: false,
        documents: {
          logo: { fileName: "updated-logo.png", mimeType: "image/png", base64: tinyPng },
          coverImage: { fileName: "updated-cover.png", mimeType: "image/png", base64: tinyPng }
        }
      })
    });
    assert(response.status === 200, "Approved owner profile update failed.");
    const updatedDashboard = await response.json() as any;
    assert(updatedDashboard.data.restaurant.isAvailable === false, "Restaurant availability was not updated.");
    assert(updatedDashboard.data.restaurant.status === "APPROVED", "Owner profile update changed administrator-controlled approval status.");
    assert(updatedDashboard.data.restaurant.operatingSchedule.sunday.closed === true, "Weekly hours were not saved.");
    assert(updatedDashboard.data.restaurant.logoUrl, "Updated restaurant logo URL was not returned.");
    assert(updatedDashboard.data.restaurant.coverImageUrl, "Updated restaurant cover image URL was not returned.");
    for (const imageUrl of [updatedDashboard.data.restaurant.logoUrl, updatedDashboard.data.restaurant.coverImageUrl]) {
      const imageResponse = await fetch(`${baseUrl}${imageUrl}`);
      assert(imageResponse.status === 200 && imageResponse.headers.get("content-type") === "image/png", "Saved restaurant profile image could not be served.");
      assert(Buffer.from(await imageResponse.arrayBuffer()).equals(Buffer.from(tinyPng, "base64")), "Saved restaurant profile image bytes changed.");
    }
    response = await fetch(`${baseUrl}/api/restaurant-owner/dashboard`, { headers: ownerLoginHeaders });
    assert(response.status === 200, "Saved restaurant profile could not be reloaded.");
    const refreshedDashboard = await response.json() as any;
    assert(
      refreshedDashboard.data.restaurant.logoUrl === updatedDashboard.data.restaurant.logoUrl &&
      refreshedDashboard.data.restaurant.coverImageUrl === updatedDashboard.data.restaurant.coverImageUrl,
      "Saved restaurant logo and cover image were not present after reloading the profile."
    );
    response = await fetch(`${baseUrl}/api/restaurant-owner/profile`, {
      method: "PATCH",
      headers: ownerLoginHeaders,
      body: JSON.stringify({ description: "Profile saved without changing weekly hours." })
    });
    assert(response.status === 200, "Restaurant profile could not be saved without resubmitting weekly hours.");
    const partialProfile = await response.json() as any;
    assert(
      partialProfile.data.restaurant.operatingSchedule.sunday.closed === true &&
      partialProfile.data.restaurant.logoUrl === updatedDashboard.data.restaurant.logoUrl &&
      partialProfile.data.restaurant.coverImageUrl === updatedDashboard.data.restaurant.coverImageUrl,
      "A partial restaurant profile save changed the saved schedule or images."
    );
    response = await fetch(`${baseUrl}/api/restaurant-owner/profile`, {
      method: "PATCH",
      headers: ownerLoginHeaders,
      body: JSON.stringify({ status: "ACTIVE" })
    });
    assert(response.status === 400, "Owner was allowed to modify administrator-controlled restaurant status.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurant!._id}/reject`, {
      method: "POST",
      headers: headers(admin.id),
      body: JSON.stringify({})
    });
    assert(response.status === 400, "Missing restaurant rejection reason was accepted.");

    assert(updatedDashboard.data.restaurant.documents.logo, "Updated restaurant logo metadata is missing.");
    const documentId = updatedDashboard.data.restaurant.documents.logo.documentId;
    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurant!._id}/documents/${documentId}`, { headers: headers(customer.id) });
    assert(response.status === 403, "Customer restaurant document access did not return 403.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurant!._id}/documents/${documentId}`, { headers: headers(admin.id) });
    assert(response.status === 200, "Super Admin restaurant document access failed.");

    response = await fetch(`${baseUrl}/api/restaurant-owner/documents/${documentId}`, { headers: ownerLoginHeaders });
    assert(response.status === 200, "Approved owner could not view own private document.");

    const secondOwnerEmail = `reject-owner-${suffix}@example.test`;
    response = await fetch(`${baseUrl}/api/auth/restaurant-owner/register`, {
      method: "POST",
      headers: headers(customer.id),
      body: JSON.stringify({
        name: "Rejected Owner",
        email: secondOwnerEmail,
        phone: "+15550001004",
        password: "Restaurant-Reject1!",
        confirmPassword: "Restaurant-Reject1!",
        restaurantName: "Rejected Kitchen",
        restaurantAddress: "300 Rejected Lane",
        contactPhone: "+15550001005",
        contactEmail: secondOwnerEmail
      })
    });
    assert(response.status === 201, "Rejected-test owner registration failed.");
    const secondOwner = await User.findOne({ email: secondOwnerEmail }).lean();
    await User.updateOne({ _id: secondOwner!._id }, { $set: { emailVerified: true } });
    const secondRestaurant = await Restaurant.findOne({ ownerId: secondOwner!._id }).lean();
    response = await fetch(`${baseUrl}/api/admin/restaurants/${secondRestaurant!._id}/reject`, {
      method: "POST",
      headers: headers(admin.id),
      body: JSON.stringify({ reason: "Required business registration was not provided." })
    });
    assert(response.status === 200, "Restaurant rejection failed.");
    const rejectedOwner = await User.findById(secondOwner!._id).lean();
    assert(rejectedOwner?.status === "REJECTED", "Rejected owner account state was not applied.");

    const rejectedOwnerHeaders = headers(secondOwner!._id.toString());
    response = await fetch(`${baseUrl}/api/restaurant-owner/application`, {
      method: "POST",
      headers: rejectedOwnerHeaders,
      body: JSON.stringify({
        restaurantName: "Resubmitted Rejected Kitchen",
        restaurantDescription: "Controlled resubmission",
        restaurantAddress: "301 Updated Rejected Lane",
        contactPhone: "+15550001006",
        contactEmail: secondOwnerEmail,
        cuisineCategory: "Updated",
        operatingHours: "Daily"
      })
    });
    assert(response.status === 200, "Rejected owner resubmission did not return 200.");
    const resubmittedOwner = await User.findById(secondOwner!._id).lean();
    const resubmittedRestaurant = await Restaurant.findById(secondRestaurant!._id).lean();
    assert(resubmittedOwner?.status === "PENDING" && resubmittedRestaurant?.status === "PENDING", "Rejected application did not enter pending resubmission.");

    console.log("Restaurant owner onboarding integration checks passed: registration, duplicate/validation protection, local SMTP OTP, verification, application, pending dashboard, approval activation, rejection, private documents, and owner restrictions.");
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
  console.error("Restaurant owner onboarding integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});
