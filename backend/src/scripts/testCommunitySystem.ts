import dotenv from "dotenv";
import mongoose from "mongoose";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { rm } from "node:fs/promises";
import sharp from "sharp";
import app from "../app";
import { User } from "../models/User";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { CommunityProfile } from "../models/CommunityProfile";
import { CommunityPost } from "../models/CommunityPost";
import { CommunityAuditLog } from "../models/CommunityAuditLog";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function createSamplePng(color: { r: number; g: number; b: number }): Promise<Buffer> {
  return sharp({
    create: { width: 120, height: 120, channels: 3, background: color }
  })
    .png()
    .toBuffer();
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run test suite in production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Community test suite requires local MongoDB.");
  }

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const tempMediaRoot = path.join(os.tmpdir(), `biteway-community-test-${process.pid}-${randomBytes(4).toString("hex")}`);
  process.env.COMMUNITY_MEDIA_STORAGE_ROOT = tempMediaRoot;

  const dbName = `biteway_community_test_${process.pid}_${randomBytes(4).toString("hex")}`;
  let server: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    const suffix = randomBytes(4).toString("hex");

    const superAdmin = await User.create({
      name: "Community Super Admin",
      email: `comm-sa-${suffix}@example.test`,
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const regularAdmin = await User.create({
      name: "Community Regular Admin",
      email: `comm-admin-${suffix}@example.test`,
      role: "ADMIN",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const customer = await User.create({
      name: "Alice Foodie",
      email: `comm-cust-${suffix}@example.test`,
      phone: "+15551110001",
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const owner = await User.create({
      name: "Marco Kitchen",
      email: `comm-owner-${suffix}@example.test`,
      phone: "+15551110002",
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const rider = await User.create({
      name: "Sam Rider",
      email: `comm-rider-${suffix}@example.test`,
      phone: "+15559998888",
      role: "RIDER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });

    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: "Napoli Woodfire",
      address: "100 Main St",
      cuisineCategory: "Italian",
      status: "ACTIVE"
    });
    await RiderProfile.create({
      userId: rider._id,
      name: "Sam Rider",
      email: rider.email,
      phone: "+15559998888",
      address: "Secret Rider Home Address 42",
      cnicMasked: "12345-*******-1",
      licenseMasked: "DL-***-99",
      status: "APPROVED"
    });

    // Create sample marketplace Order & PaymentHistory to verify permanent community delete preserves them
    const sampleOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      items: [{ menuItemId: new mongoose.Types.ObjectId(), itemName: "Margherita", unitPrice: 1500, quantity: 1, lineTotal: 1500 }],
      subtotal: 1500,
      paymentMethod: "COD",
      paymentStatus: "PAID",
      status: "DELIVERED",
      type: "PICKUP"
    });
    await PaymentHistory.create({
      orderId: sampleOrder._id,
      restaurantId: restaurant._id,
      orderReference: "ABCD1234",
      paymentMethod: "COD",
      eventType: "PAYMENT_CONFIRMED",
      newStatus: "PAID",
      amount: 1500,
      currency: "USD",
      actorId: customer._id,
      actorRole: "CUSTOMER",
      idempotencyKey: `test-pay-${suffix}`
    });

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const csrf = randomBytes(32).toString("base64url");

    const authHeaders = (userId: string) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf
    });

    const jsonHeaders = (userId: string) => ({
      ...authHeaders(userId),
      "Content-Type": "application/json"
    });

    // 1. Logged-out visitor checks
    const visitorFeedRes = await fetch(`${baseUrl}/api/community/feed`);
    assert(visitorFeedRes.status === 200, "Visitor must be able to view public feed.");

    const visitorLikeRes = await fetch(`${baseUrl}/api/community/posts/${new mongoose.Types.ObjectId()}/like`, {
      method: "POST",
      headers: { Cookie: `${CSRF_COOKIE}=${csrf}`, "X-CSRF-Token": csrf }
    });
    assert(visitorLikeRes.status === 401, "Logged-out visitor cannot like posts.");

    const visitorCreateRes = await fetch(`${baseUrl}/api/community/posts`, {
      method: "POST",
      headers: { Cookie: `${CSRF_COOKIE}=${csrf}`, "X-CSRF-Token": csrf, "Content-Type": "application/json" },
      body: JSON.stringify({ caption: "Test", hashtags: [], imageIds: [] })
    });
    assert(visitorCreateRes.status === 401, "Logged-out visitor cannot publish posts.");

    // 2. Profiles for all 3 roles + privacy checks + uniqueness
    const custProfRes = await fetch(`${baseUrl}/api/community/profile/me`, { headers: authHeaders(customer._id.toString()) });
    assert(custProfRes.status === 200, "Customer gets community profile.");
    const custProf = (await custProfRes.json()).data;

    const ownerProfRes = await fetch(`${baseUrl}/api/community/profile/me`, { headers: authHeaders(owner._id.toString()) });
    assert(ownerProfRes.status === 200, "Restaurant owner gets community profile.");
    const ownerProf = (await ownerProfRes.json()).data;
    assert(ownerProf.linkedRestaurant?.id === restaurant._id.toString(), "Restaurant owner profile links to approved restaurant.");

    const riderProfRes = await fetch(`${baseUrl}/api/community/profile/me`, { headers: authHeaders(rider._id.toString()) });
    assert(riderProfRes.status === 200, "Rider gets community profile.");
    const riderProf = (await riderProfRes.json()).data;

    // Public rider profile privacy check
    const publicRiderRes = await fetch(`${baseUrl}/api/community/profiles/${encodeURIComponent(riderProf.username)}`);
    assert(publicRiderRes.status === 200, "Visitor can view public rider profile.");
    const publicRiderJson = JSON.stringify(await publicRiderRes.json());
    assert(!publicRiderJson.includes("5559998888") && !publicRiderJson.includes("Secret Rider Home") && !publicRiderJson.includes("12345-") && !publicRiderJson.includes(rider.email), "Rider public profile must never expose phone, address, email, or IDs.");

    // Edit profile & username uniqueness
    const editCustRes = await fetch(`${baseUrl}/api/community/profile/me`, {
      method: "PATCH",
      headers: jsonHeaders(customer._id.toString()),
      body: JSON.stringify({ displayName: "Alice E.", username: "alice_foodie", bio: "Love woodfire pizza!" })
    });
    assert(editCustRes.status === 200, "Customer can edit own profile.");

    const dupUsernameRes = await fetch(`${baseUrl}/api/community/profile/me`, {
      method: "PATCH",
      headers: jsonHeaders(rider._id.toString()),
      body: JSON.stringify({ username: "alice_foodie" })
    });
    assert(dupUsernameRes.status === 409, "Duplicate username must return 409 CONFLICT.");

    // Avatar upload (valid PNG vs invalid fake file)
    const pngBuf = await createSamplePng({ r: 19, g: 184, b: 172 });
    const badFileForm = new FormData();
    badFileForm.append("image", new Blob([Buffer.from("not-an-image")], { type: "image/png" }), "evil.png");
    const badUploadRes = await fetch(`${baseUrl}/api/community/profile/me/avatar`, {
      method: "POST",
      headers: authHeaders(customer._id.toString()),
      body: badFileForm
    });
    assert(badUploadRes.status === 400, "Invalid/spoofed image content must be rejected.");

    const avatarForm = new FormData();
    avatarForm.append("image", new Blob([new Uint8Array(pngBuf)], { type: "image/png" }), "avatar.png");
    const avatarRes = await fetch(`${baseUrl}/api/community/profile/me/avatar`, {
      method: "POST",
      headers: authHeaders(customer._id.toString()),
      body: avatarForm
    });
    assert(avatarRes.status === 200, "Valid avatar upload succeeds.");
    const avatarData = (await avatarRes.json()).data;
    assert(typeof avatarData.avatarUrl === "string" && avatarData.avatarUrl.startsWith("/api/community/media/"), "Avatar URL uses media API.");

    // 3. Multi-image upload, post creation, edit, delete, ownership
    const uploadImg = async (userId: string, color: { r: number; g: number; b: number }) => {
      const buf = await createSamplePng(color);
      const fd = new FormData();
      fd.append("image", new Blob([new Uint8Array(buf)], { type: "image/png" }), "dish.png");
      const r = await fetch(`${baseUrl}/api/community/posts/upload-image`, {
        method: "POST",
        headers: authHeaders(userId),
        body: fd
      });
      assert(r.status === 201, "Post image upload succeeds.");
      return (await r.json()).data;
    };

    const img1 = await uploadImg(customer._id.toString(), { r: 220, g: 80, b: 60 });
    const img2 = await uploadImg(customer._id.toString(), { r: 60, g: 160, b: 120 });

    const mediaFetch = await fetch(`${baseUrl}${img1.url}`);
    assert(mediaFetch.status === 200, "Uploaded optimized post image is retrievable.");
    const thumbFetch = await fetch(`${baseUrl}${img1.thumbnailUrl}`);
    assert(thumbFetch.status === 200, "Generated thumbnail is retrievable.");

    const createPostRes = await fetch(`${baseUrl}/api/community/posts`, {
      method: "POST",
      headers: jsonHeaders(customer._id.toString()),
      body: JSON.stringify({
        caption: "Fresh Margherita at Napoli! #woodfire #pizza",
        hashtags: ["foodie"],
        imageIds: [img1.imageId, img2.imageId],
        taggedRestaurantId: restaurant._id.toString()
      })
    });
    assert(createPostRes.status === 201, "Customer publishes multi-image post.");
    const post1 = (await createPostRes.json()).data;
    assert(post1.images.length === 2, "Post has 2 images.");
    assert(post1.hashtags.includes("woodfire") && post1.hashtags.includes("foodie"), "Hashtags normalized and saved.");
    assert(post1.taggedRestaurant?.id === restaurant._id.toString(), "Tagged restaurant saved.");

    // Verify Restaurant Owner and Rider can also create posts
    const ownerPostRes = await fetch(`${baseUrl}/api/community/posts`, {
      method: "POST",
      headers: jsonHeaders(owner._id.toString()),
      body: JSON.stringify({ caption: "Today's special #pizza", hashtags: [], imageIds: [] })
    });
    assert(ownerPostRes.status === 201, "Restaurant Owner can create posts.");

    const riderPostRes = await fetch(`${baseUrl}/api/community/posts`, {
      method: "POST",
      headers: jsonHeaders(rider._id.toString()),
      body: JSON.stringify({ caption: "Smooth evening deliveries! #biteway", hashtags: [], imageIds: [] })
    });
    assert(riderPostRes.status === 201, "Rider can create posts.");
    const riderPost = (await riderPostRes.json()).data;

    // Ownership checks: Rider cannot edit or delete Customer's post
    const intruderEdit = await fetch(`${baseUrl}/api/community/posts/${post1.id}`, {
      method: "PATCH",
      headers: jsonHeaders(rider._id.toString()),
      body: JSON.stringify({ caption: "Hacked!" })
    });
    assert(intruderEdit.status === 403, "Other users cannot edit someone else's post.");

    const intruderDelete = await fetch(`${baseUrl}/api/community/posts/${post1.id}`, {
      method: "DELETE",
      headers: authHeaders(rider._id.toString())
    });
    assert(intruderDelete.status === 403, "Other users cannot delete someone else's post.");

    // Owner edits caption & removes 1 image
    const editPostRes = await fetch(`${baseUrl}/api/community/posts/${post1.id}`, {
      method: "PATCH",
      headers: jsonHeaders(customer._id.toString()),
      body: JSON.stringify({ caption: "Updated caption #woodfire", hashtags: ["woodfire"], imageIds: [img1.imageId] })
    });
    assert(editPostRes.status === 200, "Author can edit caption, hashtags, and remove image.");
    const editedPost1 = (await editPostRes.json()).data;
    assert(editedPost1.images.length === 1, "Removed image is no longer in post.");

    // Visitor can view shared post detail
    const publicPostRes = await fetch(`${baseUrl}/api/community/posts/${post1.id}`);
    assert(publicPostRes.status === 200, "Visitor can open shared post detail.");

    // 4. Likes, Duplicate Likes Prevention, Comments & Replies, Follows, Notifications, Search
    const like1 = await fetch(`${baseUrl}/api/community/posts/${post1.id}/like`, { method: "POST", headers: authHeaders(rider._id.toString()) });
    assert(like1.status === 200 && (await like1.json()).data.likesCount === 1, "Like increments count.");
    const likeDup = await fetch(`${baseUrl}/api/community/posts/${post1.id}/like`, { method: "POST", headers: authHeaders(rider._id.toString()) });
    assert(likeDup.status === 200 && (await likeDup.json()).data.likesCount === 1, "Duplicate like is prevented.");

    const commentRes = await fetch(`${baseUrl}/api/community/posts/${post1.id}/comments`, {
      method: "POST",
      headers: jsonHeaders(rider._id.toString()),
      body: JSON.stringify({ content: "Looks amazing!" })
    });
    assert(commentRes.status === 201, "Rider comments on post.");
    const comment1 = (await commentRes.json()).data;

    const replyRes = await fetch(`${baseUrl}/api/community/posts/${post1.id}/comments`, {
      method: "POST",
      headers: jsonHeaders(customer._id.toString()),
      body: JSON.stringify({ content: "Thank you!", parentCommentId: comment1.id })
    });
    assert(replyRes.status === 201, "Author replies to comment.");

    // Follow system: self-follow rejected, follow & duplicate prevented, following feed works
    const selfFollowRes = await fetch(`${baseUrl}/api/community/follows/${customer._id.toString()}`, {
      method: "POST",
      headers: authHeaders(customer._id.toString())
    });
    assert(selfFollowRes.status === 400, "Self-follow must be rejected.");

    const followRes = await fetch(`${baseUrl}/api/community/follows/${customer._id.toString()}`, {
      method: "POST",
      headers: authHeaders(rider._id.toString())
    });
    assert(followRes.status === 200 && (await followRes.json()).data.followersCount === 1, "Rider follows customer.");

    const followingFeedRes = await fetch(`${baseUrl}/api/community/feed?tab=following`, { headers: authHeaders(rider._id.toString()) });
    const followingFeed = await followingFeedRes.json();
    assert(followingFeed.data.some((p: any) => p.id === post1.id), "Following feed shows followed user's post.");

    // Notifications belong to correct user & private
    const custNotifsRes = await fetch(`${baseUrl}/api/community/notifications`, { headers: authHeaders(customer._id.toString()) });
    const custNotifs = await custNotifsRes.json();
    assert(custNotifs.data.length >= 3, "Customer received like, comment, and follow notifications.");
    const notifId = custNotifs.data[0].id;
    const ownerStealNotifRes = await fetch(`${baseUrl}/api/community/notifications/${notifId}/read`, {
      method: "PATCH",
      headers: jsonHeaders(owner._id.toString()),
      body: JSON.stringify({})
    });
    assert(ownerStealNotifRes.status === 404, "Other user cannot access/mark someone else's private notification.");

    // Search & Discovery
    const searchRes = await fetch(`${baseUrl}/api/community/search?q=woodfire`);
    const searchData = (await searchRes.json()).data;
    assert(searchData.hashtags.length >= 1 && searchData.posts.length >= 1, "Search returns real DB hashtags and posts.");

    // 5. Super Admin A-to-Z & Security Enforcement
    for (const nonSa of [customer, owner, rider, regularAdmin]) {
      const denied = await fetch(`${baseUrl}/api/admin/community/overview`, { headers: authHeaders(nonSa._id.toString()) });
      assert(denied.status === 403, `Non-SUPER_ADMIN (${nonSa.role}) must be blocked from admin community APIs.`);
    }

    const overviewRes = await fetch(`${baseUrl}/api/admin/community/overview`, { headers: authHeaders(superAdmin._id.toString()) });
    assert(overviewRes.status === 200, "Super Admin can access overview.");
    const overview = (await overviewRes.json()).data;
    assert(overview.stats.totalCommunityUsers >= 3 && overview.stats.totalPublishedPosts >= 3, "Overview reflects real DB counts.");

    // Suspend & restore rider profile
    const suspendRes = await fetch(`${baseUrl}/api/admin/community/profiles/${riderProf.id}/moderate`, {
      method: "POST",
      headers: jsonHeaders(superAdmin._id.toString()),
      body: JSON.stringify({ action: "SUSPEND", reason: "Policy violation test" })
    });
    assert(suspendRes.status === 200, "Super Admin suspends rider community access.");

    const suspendedPostAttempt = await fetch(`${baseUrl}/api/community/posts`, {
      method: "POST",
      headers: jsonHeaders(rider._id.toString()),
      body: JSON.stringify({ caption: "Blocked", hashtags: [], imageIds: [] })
    });
    assert(suspendedPostAttempt.status === 403, "Suspended user cannot publish posts.");

    const restoreRes = await fetch(`${baseUrl}/api/admin/community/profiles/${riderProf.id}/moderate`, {
      method: "POST",
      headers: jsonHeaders(superAdmin._id.toString()),
      body: JSON.stringify({ action: "RESTORE", reason: "Appeal approved" })
    });
    assert(restoreRes.status === 200, "Super Admin restores rider community access.");

    // Reports flow
    const reportRes = await fetch(`${baseUrl}/api/community/reports`, {
      method: "POST",
      headers: jsonHeaders(owner._id.toString()),
      body: JSON.stringify({ targetType: "POST", targetId: riderPost.id, category: "SPAM", description: "Test report" })
    });
    assert(reportRes.status === 201, "User can report post.");
    const report = (await reportRes.json()).data;

    const processReportRes = await fetch(`${baseUrl}/api/admin/community/reports/${report.id}/process`, {
      method: "POST",
      headers: jsonHeaders(superAdmin._id.toString()),
      body: JSON.stringify({ status: "RESOLVED", action: "REMOVE_CONTENT", decisionNote: "Confirmed spam" })
    });
    assert(processReportRes.status === 200, "Super Admin processes report and hides reported post.");

    // Settings persistence affects backend behavior
    const updateSettingsRes = await fetch(`${baseUrl}/api/admin/community/settings`, {
      method: "PATCH",
      headers: jsonHeaders(superAdmin._id.toString()),
      body: JSON.stringify({ blockedKeywords: ["forbiddenphrase"], maxCaptionLength: 100 })
    });
    assert(updateSettingsRes.status === 200, "Super Admin saves community settings.");

    const blockedWordPost = await fetch(`${baseUrl}/api/community/posts`, {
      method: "POST",
      headers: jsonHeaders(customer._id.toString()),
      body: JSON.stringify({ caption: "Trying forbiddenphrase here", hashtags: [], imageIds: [] })
    });
    assert(blockedWordPost.status === 400, "Backend enforces Super Admin blocked keyword setting.");

    // Announcements
    const annRes = await fetch(`${baseUrl}/api/admin/community/announcements`, {
      method: "POST",
      headers: jsonHeaders(superAdmin._id.toString()),
      body: JSON.stringify({ title: "Welcome!", message: "Enjoy BiteWay Community", targetRoles: ["CUSTOMER", "RIDER"] })
    });
    assert(annRes.status === 201, "Super Admin dispatches community announcement.");

    // Audit Logs immutability check
    const logsRes = await fetch(`${baseUrl}/api/admin/community/audit-logs`, { headers: authHeaders(superAdmin._id.toString()) });
    const logsData = await logsRes.json();
    assert(logsData.data.length >= 4, "Admin audit logs recorded.");
    let immutableThrown = false;
    try {
      await CommunityAuditLog.deleteMany({});
    } catch {
      immutableThrown = true;
    }
    assert(immutableThrown, "CommunityAuditLog model rejects deletion.");

    // Phase 7: Save / Bookmark posts, Popular feed filter, and User Blocking
    const saveRes = await fetch(`${baseUrl}/api/community/posts/${post1.id}/save`, {
      method: "POST",
      headers: jsonHeaders(rider._id.toString()),
      body: "{}"
    });
    assert(saveRes.status === 200 && (await saveRes.json()).data.saved === true, "Rider saves customer post.");

    const savedListRes = await fetch(`${baseUrl}/api/community/saved-posts`, { headers: authHeaders(rider._id.toString()) });
    const savedListJson = await savedListRes.json();
    assert(savedListRes.status === 200 && savedListJson.data.some((p: any) => p.id === post1.id && p.isSaved === true), "Saved posts list returns saved post.");

    const custSavedListRes = await fetch(`${baseUrl}/api/community/saved-posts`, { headers: authHeaders(customer._id.toString()) });
    assert(!(await custSavedListRes.json()).data.some((p: any) => p.id === post1.id), "Saved posts list is isolated per user.");

    const popularRes = await fetch(`${baseUrl}/api/community/feed?tab=popular`);
    assert(popularRes.status === 200 && Array.isArray((await popularRes.json()).data), "Popular feed tab returns posts.");

    const unsaveRes = await fetch(`${baseUrl}/api/community/posts/${post1.id}/save`, {
      method: "DELETE",
      headers: jsonHeaders(rider._id.toString())
    });
    assert(unsaveRes.status === 200 && (await unsaveRes.json()).data.saved === false, "Rider unsaves post.");

    const selfBlockRes = await fetch(`${baseUrl}/api/community/blocks/${rider._id.toString()}`, {
      method: "POST",
      headers: jsonHeaders(rider._id.toString()),
      body: "{}"
    });
    assert(selfBlockRes.status === 400, "Self-block rejected with 400.");

    const blockRes = await fetch(`${baseUrl}/api/community/blocks/${owner._id.toString()}`, {
      method: "POST",
      headers: jsonHeaders(rider._id.toString()),
      body: "{}"
    });
    assert(blockRes.status === 200 && (await blockRes.json()).data.blocked === true, "Rider blocks owner.");

    const blockedListRes = await fetch(`${baseUrl}/api/community/blocks`, { headers: authHeaders(rider._id.toString()) });
    const blockedListJson = await blockedListRes.json();
    assert(blockedListRes.status === 200 && blockedListJson.data.some((u: any) => u.userId === owner._id.toString()), "Blocked users list includes owner.");

    const feedWhileBlocked = await (await fetch(`${baseUrl}/api/community/feed?tab=latest`, { headers: authHeaders(rider._id.toString()) })).json();
    assert(!feedWhileBlocked.data.some((p: any) => p.author.userId === owner._id.toString()), "Blocked user's posts excluded from blocker's feed.");

    const followWhileBlocked = await fetch(`${baseUrl}/api/community/follows/${owner._id.toString()}`, {
      method: "POST",
      headers: jsonHeaders(rider._id.toString()),
      body: "{}"
    });
    assert(followWhileBlocked.status === 403, "Cannot follow blocked user.");

    const ownerViewsBlocker = await fetch(`${baseUrl}/api/community/profiles/${rider._id.toString()}`, {
      headers: authHeaders(owner._id.toString())
    });
    assert(ownerViewsBlocker.status === 404, "Blocked user cannot view blocker's profile.");

    const unblockRes = await fetch(`${baseUrl}/api/community/blocks/${owner._id.toString()}`, {
      method: "DELETE",
      headers: jsonHeaders(rider._id.toString())
    });
    assert(unblockRes.status === 200 && (await unblockRes.json()).data.blocked === false, "Rider unblocks owner.");

    // Permanent delete community profile requires confirmation AND preserves User, Order, PaymentHistory!
    const badPermDel = await fetch(`${baseUrl}/api/admin/community/profiles/${custProf.id}/permanent-delete`, {
      method: "POST",
      headers: jsonHeaders(superAdmin._id.toString()),
      body: JSON.stringify({ confirmText: "NOPE", reason: "Test" })
    });
    assert(badPermDel.status === 400, "Permanent deletion requires explicit DELETE confirmation.");

    const goodPermDel = await fetch(`${baseUrl}/api/admin/community/profiles/${custProf.id}/permanent-delete`, {
      method: "POST",
      headers: jsonHeaders(superAdmin._id.toString()),
      body: JSON.stringify({ confirmText: "DELETE", reason: "Test safe delete" })
    });
    assert(goodPermDel.status === 200, "Super Admin permanently deletes community profile after confirmation.");

    assert(Boolean(await User.exists({ _id: customer._id })), "Main BiteWay User account MUST be preserved.");
    assert(Boolean(await Order.exists({ _id: sampleOrder._id })), "Main BiteWay Order MUST be preserved.");
    assert(Boolean(await PaymentHistory.exists({ orderId: sampleOrder._id })), "Main BiteWay PaymentHistory MUST be preserved.");
    assert(!(await CommunityProfile.exists({ _id: custProf.id })), "CommunityProfile removed.");
    assert(!(await CommunityPost.exists({ _id: post1.id })), "Deleted user's CommunityPost removed.");

    console.log("Community system integration, security, and regression checks passed (all assertions green).");
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1 && mongoose.connection.db?.databaseName === dbName) {
      await mongoose.connection.dropDatabase();
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await rm(tempMediaRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

run().catch((error) => {
  console.error("Community system tests failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
