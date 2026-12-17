import mongoose from "mongoose";
import { User } from "../models/User";
import { CommunityProfile, type CommunityRole } from "../models/CommunityProfile";
import { CommunityPost } from "../models/CommunityPost";
import { CommunityImage } from "../models/CommunityImage";
import { CommunityComment } from "../models/CommunityComment";
import { CommunityLike } from "../models/CommunityLike";
import { CommunityFollow } from "../models/CommunityFollow";
import { CommunityReport } from "../models/CommunityReport";
import { CommunityModerationRecord } from "../models/CommunityModerationRecord";
import { CommunityAuditLog } from "../models/CommunityAuditLog";
import { CommunityNotification } from "../models/CommunityNotification";
import { CommunityError } from "../utils/communityErrors";
import { getCommunityMediaStorage, processAndStoreCommunityImage } from "../utils/communityMediaStorage";
import { getOrCreateCommunitySettings, sanitizeCommunityText, toSettingsDto } from "./communitySettingsService";
import { createCommunityNotification } from "./communityNotificationService";
import { adjustHashtagCounts, hydratePostsForViewer, normalizeAndValidateHashtags } from "./communityPostService";
import { roleBadgeLabel, toPublicProfileDto } from "./communityProfileService";

export interface AdminActor {
  id: string;
  role: string;
}

export async function recordCommunityAuditLog(params: {
  admin: AdminActor;
  action: string;
  targetType: string;
  targetId: string;
  targetUserId?: string | null;
  previousValue?: unknown;
  updatedValue?: unknown;
  reason?: string;
  status?: "SUCCESS" | "FAILED";
}) {
  const adminDoc = await User.findById(params.admin.id).select("name email role").lean();
  await CommunityAuditLog.create({
    adminId: new mongoose.Types.ObjectId(params.admin.id),
    adminName: adminDoc?.name || "Super Admin",
    adminEmail: adminDoc?.email || "admin@biteway.local",
    adminRole: adminDoc?.role || params.admin.role,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    targetUserId: params.targetUserId ?? null,
    previousValue: params.previousValue ?? null,
    updatedValue: params.updatedValue ?? null,
    reason: params.reason ?? "",
    status: params.status ?? "SUCCESS",
    createdAt: new Date()
  });
}

export async function getAdminCommunityOverview() {
  const now = new Date();
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [
    totalCommunityUsers,
    totalCustomers,
    totalRestaurantOwners,
    totalRiders,
    suspendedUsers,
    restrictedUsers,
    totalPublishedPosts,
    totalPosts,
    totalUploadedImages,
    totalActiveImages,
    totalComments,
    totalLikes,
    totalFollows,
    totalReports,
    pendingReports,
    dailyPosts,
    dailyComments,
    dailyLikes,
    weeklyPosts,
    weeklyComments,
    weeklyLikes,
    monthlyPosts,
    monthlyComments,
    monthlyLikes,
    recentPostsRaw,
    recentUsersRaw,
    pendingReportsRaw,
    recentModerationRaw,
    dailySeriesRaw
  ] = await Promise.all([
    CommunityProfile.countDocuments({ status: { $ne: "DELETED" } }),
    CommunityProfile.countDocuments({ communityRole: "CUSTOMER", status: { $ne: "DELETED" } }),
    CommunityProfile.countDocuments({ communityRole: "RESTAURANT_OWNER", status: { $ne: "DELETED" } }),
    CommunityProfile.countDocuments({ communityRole: "RIDER", status: { $ne: "DELETED" } }),
    CommunityProfile.countDocuments({ status: "SUSPENDED" }),
    CommunityProfile.countDocuments({ status: "RESTRICTED" }),
    CommunityPost.countDocuments({ status: "PUBLISHED" }),
    CommunityPost.countDocuments({ status: { $ne: "DELETED" } }),
    CommunityImage.countDocuments({ status: { $ne: "DELETED" } }),
    CommunityImage.countDocuments({ status: "ACTIVE" }),
    CommunityComment.countDocuments({ status: { $ne: "DELETED" } }),
    CommunityLike.countDocuments({}),
    CommunityFollow.countDocuments({}),
    CommunityReport.countDocuments({}),
    CommunityReport.countDocuments({ status: { $in: ["PENDING", "UNDER_REVIEW"] } }),
    CommunityPost.countDocuments({ createdAt: { $gte: oneDayAgo } }),
    CommunityComment.countDocuments({ createdAt: { $gte: oneDayAgo } }),
    CommunityLike.countDocuments({ createdAt: { $gte: oneDayAgo } }),
    CommunityPost.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
    CommunityComment.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
    CommunityLike.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
    CommunityPost.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
    CommunityComment.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
    CommunityLike.countDocuments({ createdAt: { $gte: thirtyDaysAgo } }),
    CommunityPost.find({ status: { $ne: "DELETED" } }).sort({ createdAt: -1 }).limit(5).lean(),
    CommunityProfile.find({ status: { $ne: "DELETED" } }).sort({ createdAt: -1 }).limit(5).lean(),
    CommunityReport.find({ status: { $in: ["PENDING", "UNDER_REVIEW"] } }).sort({ createdAt: -1 }).limit(5).lean(),
    CommunityModerationRecord.find({}).sort({ createdAt: -1 }).limit(6).lean(),
    CommunityPost.aggregate([
      { $match: { createdAt: { $gte: sevenDaysAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          posts: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } }
    ])
  ]);

  const [commentSeries, likeSeries] = await Promise.all([
    CommunityComment.aggregate([
      { $match: { createdAt: { $gte: sevenDaysAgo } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, comments: { $sum: 1 } } }
    ]),
    CommunityLike.aggregate([
      { $match: { createdAt: { $gte: sevenDaysAgo } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, likes: { $sum: 1 } } }
    ])
  ]);

  const postSeriesMap = new Map(dailySeriesRaw.map((d: any) => [d._id, d.posts]));
  const commentSeriesMap = new Map(commentSeries.map((d: any) => [d._id, d.comments]));
  const likeSeriesMap = new Map(likeSeries.map((d: any) => [d._id, d.likes]));

  const activityChart: Array<{ date: string; posts: number; comments: number; likes: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const key = dt.toISOString().slice(0, 10);
    activityChart.push({
      date: key,
      posts: Number(postSeriesMap.get(key) ?? 0),
      comments: Number(commentSeriesMap.get(key) ?? 0),
      likes: Number(likeSeriesMap.get(key) ?? 0)
    });
  }

  return {
    stats: {
      totalCommunityUsers,
      totalCustomers,
      totalRestaurantOwners,
      totalRiders,
      totalPublishedPosts,
      totalPosts,
      totalUploadedImages,
      totalActiveImages,
      totalComments,
      totalLikes,
      totalFollowers: totalFollows,
      totalFollowing: totalFollows,
      totalReports,
      pendingReports,
      suspendedUsers,
      restrictedUsers
    },
    activity: {
      daily: { posts: dailyPosts, comments: dailyComments, likes: dailyLikes },
      weekly: { posts: weeklyPosts, comments: weeklyComments, likes: weeklyLikes },
      monthly: { posts: monthlyPosts, comments: monthlyComments, likes: monthlyLikes },
      chart: activityChart
    },
    recentPosts: await hydratePostsForViewer(recentPostsRaw, null),
    recentUsers: await Promise.all(recentUsersRaw.map((u) => toPublicProfileDto(u))),
    pendingReportsList: pendingReportsRaw.map((r) => ({
      id: r._id.toString(),
      targetType: r.targetType,
      targetId: r.targetId.toString(),
      category: r.category,
      status: r.status,
      description: r.description,
      createdAt: r.createdAt
    })),
    recentModerationActions: recentModerationRaw.map((m) => ({
      id: m._id.toString(),
      targetType: m.targetType,
      targetId: m.targetId,
      action: m.action,
      reason: m.reason,
      createdAt: m.createdAt
    }))
  };
}

export async function adminListCommunityProfiles(query: {
  search?: string;
  role?: string;
  status?: string;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, query.page || 1);
  const limit = Math.max(1, Math.min(50, query.limit || 20));
  const filter: Record<string, unknown> = {};

  if (query.role && ["CUSTOMER", "RESTAURANT_OWNER", "RIDER"].includes(query.role)) {
    filter.communityRole = query.role;
  }
  if (query.status && ["ACTIVE", "RESTRICTED", "SUSPENDED", "DELETED"].includes(query.status)) {
    filter.status = query.status;
  } else {
    filter.status = { $ne: "DELETED" };
  }
  if (query.search && query.search.trim()) {
    const escaped = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "i");
    filter.$or = [{ displayName: regex }, { username: regex }, { bio: regex }];
  }

  const [profiles, total] = await Promise.all([
    CommunityProfile.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CommunityProfile.countDocuments(filter)
  ]);

  return {
    profiles: await Promise.all(profiles.map((p) => toPublicProfileDto(p))),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1
    }
  };
}

export async function adminGetCommunityProfileDetail(profileId: string) {
  if (!mongoose.Types.ObjectId.isValid(profileId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Profile ID is invalid.", ["profileId"]);
  }
  const profile = await CommunityProfile.findById(profileId).lean();
  if (!profile) {
    throw new CommunityError(404, "NOT_FOUND", "Community profile was not found.");
  }

  const [posts, moderationHistory, reportsAgainst, followersCount, followingCount, commentsCount] = await Promise.all([
    CommunityPost.find({ authorProfileId: profile._id }).sort({ createdAt: -1 }).limit(20).lean(),
    CommunityModerationRecord.find({ targetUserId: profile.userId }).sort({ createdAt: -1 }).limit(30).lean(),
    CommunityReport.find({ targetUserId: profile.userId }).sort({ createdAt: -1 }).limit(20).lean(),
    CommunityFollow.countDocuments({ followingUserId: profile.userId }),
    CommunityFollow.countDocuments({ followerUserId: profile.userId }),
    CommunityComment.countDocuments({ authorId: profile.userId, status: { $ne: "DELETED" } })
  ]);

  return {
    profile: {
      ...(await toPublicProfileDto(profile)),
      suspensionReason: profile.suspensionReason || "",
      suspendedAt: profile.suspendedAt ?? null,
      deletedAt: profile.deletedAt ?? null,
      lastActiveAt: profile.lastActiveAt
    },
    activitySummary: {
      followersCount,
      followingCount,
      commentsWrittenCount: commentsCount,
      reportsReceivedCount: reportsAgainst.length
    },
    posts: await hydratePostsForViewer(posts, null),
    moderationHistory: moderationHistory.map((m) => ({
      id: m._id.toString(),
      targetType: m.targetType,
      targetId: m.targetId,
      action: m.action,
      reason: m.reason,
      createdAt: m.createdAt
    })),
    reportsAgainst: reportsAgainst.map((r) => ({
      id: r._id.toString(),
      targetType: r.targetType,
      category: r.category,
      status: r.status,
      description: r.description,
      createdAt: r.createdAt
    }))
  };
}

export async function adminUpdateCommunityProfile(
  admin: AdminActor,
  profileId: string,
  input: { displayName?: unknown; username?: unknown; bio?: unknown; isSuggested?: unknown; reason?: unknown }
) {
  if (!mongoose.Types.ObjectId.isValid(profileId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Profile ID is invalid.", ["profileId"]);
  }
  const profile = await CommunityProfile.findById(profileId);
  if (!profile) {
    throw new CommunityError(404, "NOT_FOUND", "Community profile was not found.");
  }

  const prevSnapshot = {
    displayName: profile.displayName,
    username: profile.username,
    bio: profile.bio,
    isSuggested: profile.isSuggested
  };

  if (input.displayName !== undefined) {
    if (typeof input.displayName !== "string" || sanitizeCommunityText(input.displayName).length < 2) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Display name must be at least 2 characters.", ["displayName"]);
    }
    profile.displayName = sanitizeCommunityText(input.displayName).slice(0, 60);
  }
  if (input.username !== undefined) {
    if (typeof input.username !== "string") {
      throw new CommunityError(400, "VALIDATION_ERROR", "Username must be a string.", ["username"]);
    }
    const cleanUsername = input.username.trim().toLowerCase().replace(/^@+/, "");
    if (!/^[a-z0-9_.-]{3,30}$/.test(cleanUsername)) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Username must be 3–30 valid characters.", ["username"]);
    }
    const conflict = await CommunityProfile.exists({ username: cleanUsername, _id: { $ne: profile._id } });
    if (conflict) {
      throw new CommunityError(409, "CONFLICT", "That username is already taken.", ["username"]);
    }
    profile.username = cleanUsername;
  }
  if (input.bio !== undefined) {
    if (typeof input.bio !== "string") {
      throw new CommunityError(400, "VALIDATION_ERROR", "Bio must be a string.", ["bio"]);
    }
    profile.bio = sanitizeCommunityText(input.bio).slice(0, 300);
  }
  if (typeof input.isSuggested === "boolean") {
    profile.isSuggested = input.isSuggested;
  }

  await profile.save();

  const reason = typeof input.reason === "string" ? input.reason.trim() : "Admin profile update";
  await recordCommunityAuditLog({
    admin,
    action: "PROFILE_UPDATE",
    targetType: "PROFILE",
    targetId: profile._id.toString(),
    targetUserId: profile.userId.toString(),
    previousValue: prevSnapshot,
    updatedValue: {
      displayName: profile.displayName,
      username: profile.username,
      bio: profile.bio,
      isSuggested: profile.isSuggested
    },
    reason
  });

  return toPublicProfileDto(profile);
}

export async function adminUpdateProfileMedia(
  admin: AdminActor,
  profileId: string,
  kind: "AVATAR" | "COVER",
  file: { buffer: Buffer; mimetype?: string; originalname: string },
  reason: string
) {
  if (!mongoose.Types.ObjectId.isValid(profileId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Profile ID is invalid.", ["profileId"]);
  }
  const profile = await CommunityProfile.findById(profileId);
  if (!profile) {
    throw new CommunityError(404, "NOT_FOUND", "Community profile was not found.");
  }

  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  const stored = await processAndStoreCommunityImage({
    buffer: file.buffer,
    declaredMimeType: file.mimetype,
    originalName: file.originalname,
    kind,
    maxSizeBytes: settings.maxImageSizeMb * 1024 * 1024,
    allowedFormats: settings.allowedImageFormats
  });

  const imageDoc = await CommunityImage.create({
    ownerId: profile.userId,
    profileId: profile._id,
    postId: null,
    kind,
    storageProvider: stored.storageProvider,
    storageKey: stored.storageKey,
    thumbnailKey: stored.thumbnailKey,
    originalName: stored.originalName,
    mimeType: stored.mimeType,
    sizeBytes: stored.sizeBytes,
    width: stored.width,
    height: stored.height,
    status: "ACTIVE"
  });

  const prevUrl = kind === "AVATAR" ? profile.avatarUrl : profile.coverUrl;
  const mediaUrl = `/api/community/media/${stored.storageKey}`;
  if (kind === "AVATAR") {
    profile.avatarImageId = imageDoc._id;
    profile.avatarUrl = mediaUrl;
  } else {
    profile.coverImageId = imageDoc._id;
    profile.coverUrl = mediaUrl;
  }
  await profile.save();

  await recordCommunityAuditLog({
    admin,
    action: kind === "AVATAR" ? "PROFILE_AVATAR_CHANGE" : "PROFILE_COVER_CHANGE",
    targetType: "PROFILE",
    targetId: profile._id.toString(),
    targetUserId: profile.userId.toString(),
    previousValue: { url: prevUrl },
    updatedValue: { url: mediaUrl },
    reason: reason || "Admin media update"
  });

  return toPublicProfileDto(profile);
}

export async function adminModerateCommunityProfile(
  admin: AdminActor,
  profileId: string,
  input: { action: string; reason: string }
) {
  if (!mongoose.Types.ObjectId.isValid(profileId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Profile ID is invalid.", ["profileId"]);
  }
  const profile = await CommunityProfile.findById(profileId);
  if (!profile) {
    throw new CommunityError(404, "NOT_FOUND", "Community profile was not found.");
  }

  const reason = (input.reason || "").trim();
  if (reason.length < 3) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Provide a moderation reason (at least 3 characters).", ["reason"]);
  }

  const prev = {
    status: profile.status,
    canPost: profile.canPost,
    canComment: profile.canComment
  };

  let notificationTitle = "Community moderation update";
  let notificationMessage = reason;

  switch (input.action) {
    case "RESTRICT_POSTING":
      profile.canPost = false;
      if (profile.status === "ACTIVE") profile.status = "RESTRICTED";
      notificationTitle = "Posting access restricted";
      notificationMessage = `Your community posting access was restricted: ${reason}`;
      break;
    case "ALLOW_POSTING":
      profile.canPost = true;
      if (profile.status === "RESTRICTED" && profile.canComment) profile.status = "ACTIVE";
      notificationTitle = "Posting access restored";
      notificationMessage = `Your community posting access has been restored.`;
      break;
    case "RESTRICT_COMMENTING":
      profile.canComment = false;
      if (profile.status === "ACTIVE") profile.status = "RESTRICTED";
      notificationTitle = "Commenting access restricted";
      notificationMessage = `Your community commenting access was restricted: ${reason}`;
      break;
    case "ALLOW_COMMENTING":
      profile.canComment = true;
      if (profile.status === "RESTRICTED" && profile.canPost) profile.status = "ACTIVE";
      notificationTitle = "Commenting access restored";
      notificationMessage = `Your community commenting access has been restored.`;
      break;
    case "SUSPEND":
      profile.status = "SUSPENDED";
      profile.canPost = false;
      profile.canComment = false;
      profile.suspensionReason = reason;
      profile.suspendedAt = new Date();
      profile.suspendedBy = new mongoose.Types.ObjectId(admin.id);
      notificationTitle = "Community access suspended";
      notificationMessage = `Your BiteWay Community access has been suspended: ${reason}`;
      break;
    case "RESTORE":
      profile.status = "ACTIVE";
      profile.canPost = true;
      profile.canComment = true;
      profile.suspensionReason = "";
      profile.suspendedAt = null;
      profile.deletedAt = null;
      notificationTitle = "Community access restored";
      notificationMessage = "Your BiteWay Community access has been restored.";
      break;
    case "WARN":
      notificationTitle = "Community guideline warning";
      notificationMessage = `Moderation warning: ${reason}`;
      break;
    default:
      throw new CommunityError(400, "VALIDATION_ERROR", "Invalid profile moderation action.", ["action"]);
  }

  await profile.save();

  await CommunityModerationRecord.create({
    targetUserId: profile.userId,
    targetProfileId: profile._id,
    targetType: "PROFILE",
    targetId: profile._id.toString(),
    action: input.action,
    reason,
    adminId: new mongoose.Types.ObjectId(admin.id)
  });

  await recordCommunityAuditLog({
    admin,
    action: `PROFILE_${input.action}`,
    targetType: "PROFILE",
    targetId: profile._id.toString(),
    targetUserId: profile.userId.toString(),
    previousValue: prev,
    updatedValue: { status: profile.status, canPost: profile.canPost, canComment: profile.canComment },
    reason
  });

  await createCommunityNotification({
    recipientId: profile.userId.toString(),
    actorId: admin.id,
    type: "MODERATION",
    title: notificationTitle,
    message: notificationMessage,
    link: "/community/notifications"
  });

  return toPublicProfileDto(profile);
}

export async function adminSoftDeleteProfile(admin: AdminActor, profileId: string, reason: string) {
  if (!mongoose.Types.ObjectId.isValid(profileId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Profile ID is invalid.", ["profileId"]);
  }
  const profile = await CommunityProfile.findById(profileId);
  if (!profile) throw new CommunityError(404, "NOT_FOUND", "Community profile was not found.");
  const cleanReason = (reason || "").trim() || "Soft-deleted by Super Admin";

  const prevStatus = profile.status;
  profile.status = "DELETED";
  profile.canPost = false;
  profile.canComment = false;
  profile.deletedAt = new Date();
  profile.deletedBy = new mongoose.Types.ObjectId(admin.id);
  await profile.save();

  await CommunityModerationRecord.create({
    targetUserId: profile.userId,
    targetProfileId: profile._id,
    targetType: "PROFILE",
    targetId: profile._id.toString(),
    action: "SOFT_DELETE",
    reason: cleanReason,
    adminId: new mongoose.Types.ObjectId(admin.id)
  });

  await recordCommunityAuditLog({
    admin,
    action: "PROFILE_SOFT_DELETE",
    targetType: "PROFILE",
    targetId: profile._id.toString(),
    targetUserId: profile.userId.toString(),
    previousValue: { status: prevStatus },
    updatedValue: { status: "DELETED" },
    reason: cleanReason
  });

  return { id: profile._id.toString(), status: "DELETED" };
}

export async function adminPermanentDeleteProfile(
  admin: AdminActor,
  profileId: string,
  input: { confirmText?: unknown; reason?: unknown }
) {
  if (!mongoose.Types.ObjectId.isValid(profileId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Profile ID is invalid.", ["profileId"]);
  }
  if (input.confirmText !== "DELETE") {
    throw new CommunityError(
      400,
      "VALIDATION_ERROR",
      'Permanent deletion requires explicit confirmation text "DELETE".',
      ["confirmText"]
    );
  }
  const profile = await CommunityProfile.findById(profileId).lean();
  if (!profile) {
    throw new CommunityError(404, "NOT_FOUND", "Community profile was not found.");
  }

  // Prevent accidentally removing a SUPER_ADMIN community link if any, and NEVER delete User/Order/Restaurant/Rider/Payment!
  const targetUser = await User.findById(profile.userId).select("role").lean();
  if (targetUser?.role === "SUPER_ADMIN") {
    throw new CommunityError(403, "FORBIDDEN", "Super Admin accounts cannot be permanently removed.");
  }

  const reason = typeof input.reason === "string" && input.reason.trim() ? input.reason.trim() : "Permanent community profile removal";

  // Clean up only community media files & community records
  const images = await CommunityImage.find({ ownerId: profile.userId }).lean();
  const storage = getCommunityMediaStorage();
  for (const img of images) {
    await storage.deleteObject(img.storageKey).catch(() => undefined);
    if (img.thumbnailKey) await storage.deleteObject(img.thumbnailKey).catch(() => undefined);
  }

  const userPosts = await CommunityPost.find({ authorId: profile.userId }).select("_id").lean();
  const userPostIds = userPosts.map((p) => p._id);

  await Promise.all([
    CommunityImage.deleteMany({ ownerId: profile.userId }),
    CommunityLike.deleteMany({ $or: [{ userId: profile.userId }, { postId: { $in: userPostIds } }] }),
    CommunityComment.deleteMany({ $or: [{ authorId: profile.userId }, { postId: { $in: userPostIds } }] }),
    CommunityFollow.deleteMany({ $or: [{ followerUserId: profile.userId }, { followingUserId: profile.userId }] }),
    CommunityNotification.deleteMany({ recipientId: profile.userId }),
    CommunityPost.deleteMany({ authorId: profile.userId }),
    CommunityProfile.deleteOne({ _id: profile._id })
  ]);

  await recordCommunityAuditLog({
    admin,
    action: "PROFILE_PERMANENT_DELETE",
    targetType: "PROFILE",
    targetId: profile._id.toString(),
    targetUserId: profile.userId.toString(),
    previousValue: { username: profile.username, displayName: profile.displayName, role: profile.communityRole },
    updatedValue: null,
    reason
  });

  return { deleted: true, profileId: profile._id.toString(), mainMarketplaceAccountPreserved: true };
}

export async function adminListPosts(query: {
  search?: string;
  role?: string;
  status?: string;
  userId?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, query.page || 1);
  const limit = Math.max(1, Math.min(50, query.limit || 20));
  const filter: Record<string, unknown> = {};

  if (query.status && ["PUBLISHED", "HIDDEN", "UNPUBLISHED", "DELETED"].includes(query.status)) {
    filter.status = query.status;
  }
  if (query.role && ["CUSTOMER", "RESTAURANT_OWNER", "RIDER"].includes(query.role)) {
    filter.authorRole = query.role;
  }
  if (query.userId && mongoose.Types.ObjectId.isValid(query.userId)) {
    filter.authorId = new mongoose.Types.ObjectId(query.userId);
  }
  if (query.dateFrom || query.dateTo) {
    const createdFilter: Record<string, Date> = {};
    if (query.dateFrom) {
      const from = new Date(query.dateFrom);
      if (!Number.isNaN(from.getTime())) createdFilter.$gte = from;
    }
    if (query.dateTo) {
      const to = new Date(query.dateTo);
      if (!Number.isNaN(to.getTime())) createdFilter.$lte = to;
    }
    if (Object.keys(createdFilter).length > 0) filter.createdAt = createdFilter;
  }
  if (query.search && query.search.trim()) {
    const escaped = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "i");
    const matchingProfiles = await CommunityProfile.find({
      $or: [{ displayName: regex }, { username: regex }]
    })
      .select("_id")
      .lean();
    filter.$or = [
      { caption: regex },
      { hashtags: regex },
      ...(matchingProfiles.length > 0 ? [{ authorProfileId: { $in: matchingProfiles.map((p) => p._id) } }] : [])
    ];
  }

  const [posts, total] = await Promise.all([
    CommunityPost.find(filter)
      .sort({ isPinned: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CommunityPost.countDocuments(filter)
  ]);

  return {
    posts: await hydratePostsForViewer(posts, null),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1
    }
  };
}

export async function adminGetPostDetail(postId: string) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }
  const post = await CommunityPost.findById(postId).lean();
  if (!post) throw new CommunityError(404, "NOT_FOUND", "Post was not found.");

  const [hydrated] = await hydratePostsForViewer([post], null);
  const [likes, comments, reports] = await Promise.all([
    CommunityLike.find({ postId }).sort({ createdAt: -1 }).limit(50).lean(),
    CommunityComment.find({ postId }).sort({ createdAt: -1 }).limit(50).lean(),
    CommunityReport.find({ targetType: "POST", targetId: postId }).sort({ createdAt: -1 }).lean()
  ]);

  const profileIds = [
    ...new Set([
      ...likes.map((l) => l.profileId.toString()),
      ...comments.map((c) => c.authorProfileId.toString())
    ])
  ];
  const profiles = profileIds.length > 0
    ? await CommunityProfile.find({ _id: { $in: profileIds } }).select("displayName username communityRole").lean()
    : [];
  const pMap = new Map(profiles.map((p) => [p._id.toString(), p]));

  return {
    post: {
      ...hydrated,
      moderationReason: post.moderationReason || "",
      moderatedAt: post.moderatedAt ?? null,
      deletedAt: post.deletedAt ?? null
    },
    likes: likes.map((l) => {
      const p = pMap.get(l.profileId.toString());
      return {
        id: l._id.toString(),
        userId: l.userId.toString(),
        displayName: p?.displayName ?? "Member",
        username: p?.username ?? "member",
        createdAt: l.createdAt
      };
    }),
    comments: comments.map((c) => {
      const p = pMap.get(c.authorProfileId.toString());
      return {
        id: c._id.toString(),
        content: c.content,
        status: c.status,
        authorName: p?.displayName ?? "Member",
        authorUsername: p?.username ?? "member",
        createdAt: c.createdAt
      };
    }),
    reports: reports.map((r) => ({
      id: r._id.toString(),
      category: r.category,
      status: r.status,
      description: r.description,
      createdAt: r.createdAt
    }))
  };
}

export async function adminUpdatePost(
  admin: AdminActor,
  postId: string,
  input: {
    caption?: unknown;
    hashtags?: unknown;
    removeImageIds?: unknown;
    status?: unknown;
    isPinned?: unknown;
    isFeatured?: unknown;
    reason?: unknown;
  }
) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }
  const post = await CommunityPost.findById(postId);
  if (!post) throw new CommunityError(404, "NOT_FOUND", "Post was not found.");

  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  const prevState = {
    caption: post.caption,
    hashtags: post.hashtags,
    status: post.status,
    isPinned: post.isPinned,
    isFeatured: post.isFeatured,
    imageCount: post.images.length
  };

  const reason = typeof input.reason === "string" && input.reason.trim() ? input.reason.trim() : "Admin post update";

  if (typeof input.caption === "string") {
    post.caption = sanitizeCommunityText(input.caption).slice(0, settings.maxCaptionLength);
  }
  if (input.hashtags !== undefined) {
    const prevTags = new Set(post.hashtags);
    const nextTags = await normalizeAndValidateHashtags(post.caption, input.hashtags, settings);
    const nextSet = new Set(nextTags);
    post.hashtags = nextTags;
    await adjustHashtagCounts(
      nextTags.filter((t) => !prevTags.has(t)),
      [...prevTags].filter((t) => !nextSet.has(t))
    );
  }
  if (Array.isArray(input.removeImageIds) && input.removeImageIds.length > 0) {
    const removeSet = new Set(input.removeImageIds.filter((id): id is string => typeof id === "string"));
    post.images = post.images.filter((img) => !removeSet.has(img.imageId.toString())) as any;
    await CommunityImage.updateMany(
      { _id: { $in: [...removeSet] } },
      { $set: { status: "REMOVED", removedReason: reason, removedBy: new mongoose.Types.ObjectId(admin.id) } }
    );
  }
  if (typeof input.isPinned === "boolean") post.isPinned = input.isPinned;
  if (typeof input.isFeatured === "boolean") post.isFeatured = input.isFeatured;

  const oldStatus = post.status;
  if (typeof input.status === "string" && ["PUBLISHED", "HIDDEN", "UNPUBLISHED", "DELETED"].includes(input.status)) {
    post.status = input.status as any;
    post.moderationReason = reason;
    post.moderatedBy = new mongoose.Types.ObjectId(admin.id);
    post.moderatedAt = new Date();
    if (input.status === "DELETED") {
      post.deletedAt = new Date();
      post.deletedBy = new mongoose.Types.ObjectId(admin.id);
    } else if (oldStatus === "DELETED" && input.status === "PUBLISHED") {
      post.deletedAt = null;
      post.deletedBy = null;
    }
  }

  await post.save();

  if (oldStatus !== "DELETED" && post.status === "DELETED") {
    await CommunityProfile.findOneAndUpdate({ _id: post.authorProfileId, postsCount: { $gt: 0 } }, { $inc: { postsCount: -1 } });
  } else if (oldStatus === "DELETED" && post.status === "PUBLISHED") {
    await CommunityProfile.findByIdAndUpdate(post.authorProfileId, { $inc: { postsCount: 1 } });
  }

  await CommunityModerationRecord.create({
    targetUserId: post.authorId,
    targetProfileId: post.authorProfileId,
    targetType: "POST",
    targetId: post._id.toString(),
    action: oldStatus !== post.status ? `POST_STATUS_${post.status}` : "POST_UPDATE",
    reason,
    adminId: new mongoose.Types.ObjectId(admin.id)
  });

  await recordCommunityAuditLog({
    admin,
    action: "POST_ADMIN_UPDATE",
    targetType: "POST",
    targetId: post._id.toString(),
    targetUserId: post.authorId.toString(),
    previousValue: prevState,
    updatedValue: {
      caption: post.caption,
      hashtags: post.hashtags,
      status: post.status,
      isPinned: post.isPinned,
      isFeatured: post.isFeatured,
      imageCount: post.images.length
    },
    reason
  });

  if (oldStatus !== post.status && (post.status === "HIDDEN" || post.status === "DELETED" || post.status === "UNPUBLISHED")) {
    await createCommunityNotification({
      recipientId: post.authorId.toString(),
      actorId: admin.id,
      type: "MODERATION",
      title: `Post ${post.status.toLowerCase()}`,
      message: `A moderator marked your post as ${post.status.toLowerCase()}: ${reason}`,
      postId: post._id.toString(),
      link: "/community/notifications"
    });
  }

  const [hydrated] = await hydratePostsForViewer([post.toObject()], null);
  return hydrated;
}

export async function adminPermanentDeletePost(
  admin: AdminActor,
  postId: string,
  input: { confirmText?: unknown; reason?: unknown }
) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }
  if (input.confirmText !== "DELETE") {
    throw new CommunityError(400, "VALIDATION_ERROR", 'Permanent deletion requires confirmation text "DELETE".', ["confirmText"]);
  }

  const post = await CommunityPost.findById(postId).lean();
  if (!post) throw new CommunityError(404, "NOT_FOUND", "Post was not found.");

  const reason = typeof input.reason === "string" && input.reason.trim() ? input.reason.trim() : "Permanent post deletion";

  const images = await CommunityImage.find({ postId: post._id }).lean();
  const storage = getCommunityMediaStorage();
  for (const img of images) {
    await storage.deleteObject(img.storageKey).catch(() => undefined);
    if (img.thumbnailKey) await storage.deleteObject(img.thumbnailKey).catch(() => undefined);
  }

  await Promise.all([
    CommunityImage.deleteMany({ postId: post._id }),
    CommunityLike.deleteMany({ postId: post._id }),
    CommunityComment.deleteMany({ postId: post._id }),
    CommunityPost.deleteOne({ _id: post._id }),
    ...(post.status !== "DELETED"
      ? [
          CommunityProfile.findOneAndUpdate(
            { _id: post.authorProfileId, postsCount: { $gt: 0 } },
            { $inc: { postsCount: -1 } }
          ),
          adjustHashtagCounts([], post.hashtags ?? [])
        ]
      : [])
  ]);

  await recordCommunityAuditLog({
    admin,
    action: "POST_PERMANENT_DELETE",
    targetType: "POST",
    targetId: postId,
    targetUserId: post.authorId.toString(),
    previousValue: { caption: post.caption, status: post.status },
    updatedValue: null,
    reason
  });

  return { deleted: true, postId };
}

export async function adminListImages(query: {
  search?: string;
  userId?: string;
  postId?: string;
  status?: string;
  unusedOnly?: boolean;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, query.page || 1);
  const limit = Math.max(1, Math.min(50, query.limit || 24));
  const filter: Record<string, unknown> = {};

  if (query.status && ["ACTIVE", "REMOVED", "DELETED"].includes(query.status)) {
    filter.status = query.status;
  } else {
    filter.status = { $ne: "DELETED" };
  }
  if (query.userId && mongoose.Types.ObjectId.isValid(query.userId)) {
    filter.ownerId = new mongoose.Types.ObjectId(query.userId);
  }
  if (query.postId && mongoose.Types.ObjectId.isValid(query.postId)) {
    filter.postId = new mongoose.Types.ObjectId(query.postId);
  }
  if (query.unusedOnly) {
    filter.kind = "POST";
    filter.postId = null;
  }
  if (query.search && query.search.trim()) {
    const escaped = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "i");
    const matchingProfiles = await CommunityProfile.find({
      $or: [{ displayName: regex }, { username: regex }]
    })
      .select("_id")
      .lean();
    filter.$or = [
      { originalName: regex },
      { storageKey: regex },
      ...(matchingProfiles.length > 0 ? [{ profileId: { $in: matchingProfiles.map((p) => p._id) } }] : [])
    ];
  }

  const [images, total] = await Promise.all([
    CommunityImage.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CommunityImage.countDocuments(filter)
  ]);

  const profileIds = [...new Set(images.map((i) => i.profileId.toString()))];
  const profiles = profileIds.length > 0
    ? await CommunityProfile.find({ _id: { $in: profileIds } }).select("displayName username communityRole").lean()
    : [];
  const pMap = new Map(profiles.map((p) => [p._id.toString(), p]));

  return {
    images: images.map((img) => {
      const p = pMap.get(img.profileId.toString());
      return {
        id: img._id.toString(),
        ownerId: img.ownerId.toString(),
        postId: img.postId?.toString() ?? null,
        kind: img.kind,
        url: img.status === "ACTIVE" ? `/api/community/media/${img.storageKey}` : null,
        thumbnailUrl: img.status === "ACTIVE" ? `/api/community/media/${img.thumbnailKey || img.storageKey}` : null,
        storageKey: img.storageKey,
        originalName: img.originalName,
        mimeType: img.mimeType,
        sizeBytes: img.sizeBytes,
        width: img.width,
        height: img.height,
        status: img.status,
        removedReason: img.removedReason || "",
        createdAt: img.createdAt,
        owner: p
          ? { displayName: p.displayName, username: p.username, roleBadge: roleBadgeLabel(p.communityRole as CommunityRole) }
          : null
      };
    }),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1
    }
  };
}

export async function adminRemoveImage(admin: AdminActor, imageId: string, reason: string) {
  if (!mongoose.Types.ObjectId.isValid(imageId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Image ID is invalid.", ["imageId"]);
  }
  const image = await CommunityImage.findById(imageId);
  if (!image) throw new CommunityError(404, "NOT_FOUND", "Image was not found.");
  const cleanReason = (reason || "").trim() || "Removed by Super Admin";

  // Remove references from posts and profiles first so there are no broken image links
  if (image.postId) {
    await CommunityPost.updateOne(
      { _id: image.postId },
      { $pull: { images: { imageId: image._id } } }
    );
  }
  await CommunityProfile.updateMany(
    { avatarImageId: image._id },
    { $set: { avatarImageId: null, avatarUrl: null } }
  );
  await CommunityProfile.updateMany(
    { coverImageId: image._id },
    { $set: { coverImageId: null, coverUrl: null } }
  );

  image.status = "REMOVED";
  image.removedReason = cleanReason;
  image.removedBy = new mongoose.Types.ObjectId(admin.id);
  await image.save();

  const storage = getCommunityMediaStorage();
  await storage.deleteObject(image.storageKey).catch(() => undefined);
  if (image.thumbnailKey) await storage.deleteObject(image.thumbnailKey).catch(() => undefined);

  await recordCommunityAuditLog({
    admin,
    action: "IMAGE_REMOVE",
    targetType: "IMAGE",
    targetId: image._id.toString(),
    targetUserId: image.ownerId.toString(),
    previousValue: { storageKey: image.storageKey, kind: image.kind, postId: image.postId?.toString() ?? null },
    updatedValue: { status: "REMOVED" },
    reason: cleanReason
  });

  return { id: image._id.toString(), status: "REMOVED" };
}

export async function adminReplaceImage(
  admin: AdminActor,
  imageId: string,
  file: { buffer: Buffer; mimetype?: string; originalname: string },
  reason: string
) {
  if (!mongoose.Types.ObjectId.isValid(imageId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Image ID is invalid.", ["imageId"]);
  }
  const image = await CommunityImage.findById(imageId);
  if (!image) throw new CommunityError(404, "NOT_FOUND", "Image was not found.");

  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  const stored = await processAndStoreCommunityImage({
    buffer: file.buffer,
    declaredMimeType: file.mimetype,
    originalName: file.originalname,
    kind: image.kind as "AVATAR" | "COVER" | "POST",
    maxSizeBytes: settings.maxImageSizeMb * 1024 * 1024,
    allowedFormats: settings.allowedImageFormats
  });

  const oldKey = image.storageKey;
  const oldThumb = image.thumbnailKey;
  const newUrl = `/api/community/media/${stored.storageKey}`;
  const newThumbUrl = `/api/community/media/${stored.thumbnailKey}`;

  image.storageKey = stored.storageKey;
  image.thumbnailKey = stored.thumbnailKey;
  image.originalName = stored.originalName;
  image.mimeType = stored.mimeType;
  image.sizeBytes = stored.sizeBytes;
  image.width = stored.width;
  image.height = stored.height;
  image.status = "ACTIVE";
  image.removedReason = "";
  await image.save();

  if (image.postId) {
    await CommunityPost.updateOne(
      { _id: image.postId, "images.imageId": image._id },
      {
        $set: {
          "images.$.url": newUrl,
          "images.$.thumbnailUrl": newThumbUrl,
          "images.$.width": stored.width,
          "images.$.height": stored.height
        }
      }
    );
  }
  if (image.kind === "AVATAR") {
    await CommunityProfile.updateMany({ avatarImageId: image._id }, { $set: { avatarUrl: newUrl } });
  } else if (image.kind === "COVER") {
    await CommunityProfile.updateMany({ coverImageId: image._id }, { $set: { coverUrl: newUrl } });
  }

  const storage = getCommunityMediaStorage();
  await storage.deleteObject(oldKey).catch(() => undefined);
  if (oldThumb) await storage.deleteObject(oldThumb).catch(() => undefined);

  await recordCommunityAuditLog({
    admin,
    action: "IMAGE_REPLACE",
    targetType: "IMAGE",
    targetId: image._id.toString(),
    targetUserId: image.ownerId.toString(),
    previousValue: { storageKey: oldKey },
    updatedValue: { storageKey: stored.storageKey },
    reason: (reason || "").trim() || "Replaced image by Super Admin"
  });

  return {
    id: image._id.toString(),
    url: newUrl,
    thumbnailUrl: newThumbUrl,
    mimeType: image.mimeType,
    sizeBytes: image.sizeBytes,
    width: image.width,
    height: image.height,
    status: image.status
  };
}

export async function adminCleanupUnusedImages(admin: AdminActor, reason: string) {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000);
  const unusedDocs = await CommunityImage.find({
    kind: "POST",
    postId: null,
    status: "ACTIVE",
    createdAt: { $lt: cutoff }
  }).lean();

  const storage = getCommunityMediaStorage();
  let deletedDbCount = 0;
  for (const doc of unusedDocs) {
    await storage.deleteObject(doc.storageKey).catch(() => undefined);
    if (doc.thumbnailKey) await storage.deleteObject(doc.thumbnailKey).catch(() => undefined);
    await CommunityImage.deleteOne({ _id: doc._id });
    deletedDbCount++;
  }

  // Also check disk keys not referenced by any active CommunityImage
  const activeDocs = await CommunityImage.find({ status: "ACTIVE" }).select("storageKey thumbnailKey").lean();
  const activeKeys = new Set<string>();
  for (const d of activeDocs) {
    activeKeys.add(d.storageKey);
    if (d.thumbnailKey) activeKeys.add(d.thumbnailKey);
  }
  const diskKeys = await storage.listKeys();
  let deletedOrphanFiles = 0;
  for (const key of diskKeys) {
    if (!activeKeys.has(key)) {
      const removed = await storage.deleteObject(key).catch(() => false);
      if (removed) deletedOrphanFiles++;
    }
  }

  await recordCommunityAuditLog({
    admin,
    action: "IMAGE_CLEANUP_UNUSED",
    targetType: "IMAGE",
    targetId: "cleanup",
    previousValue: null,
    updatedValue: { deletedDbCount, deletedOrphanFiles },
    reason: reason || "Unused image cleanup"
  });

  return { deletedDbCount, deletedOrphanFiles };
}

export async function adminListComments(query: {
  search?: string;
  postId?: string;
  userId?: string;
  status?: string;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, query.page || 1);
  const limit = Math.max(1, Math.min(50, query.limit || 25));
  const filter: Record<string, unknown> = {};

  if (query.status && ["VISIBLE", "HIDDEN", "DELETED"].includes(query.status)) {
    filter.status = query.status;
  }
  if (query.postId && mongoose.Types.ObjectId.isValid(query.postId)) {
    filter.postId = new mongoose.Types.ObjectId(query.postId);
  }
  if (query.userId && mongoose.Types.ObjectId.isValid(query.userId)) {
    filter.authorId = new mongoose.Types.ObjectId(query.userId);
  }
  if (query.search && query.search.trim()) {
    const escaped = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.content = { $regex: escaped, $options: "i" };
  }

  const [comments, total] = await Promise.all([
    CommunityComment.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CommunityComment.countDocuments(filter)
  ]);

  const profileIds = [...new Set(comments.map((c) => c.authorProfileId.toString()))];
  const profiles = profileIds.length > 0
    ? await CommunityProfile.find({ _id: { $in: profileIds } }).select("displayName username communityRole").lean()
    : [];
  const pMap = new Map(profiles.map((p) => [p._id.toString(), p]));

  return {
    comments: comments.map((c) => {
      const p = pMap.get(c.authorProfileId.toString());
      return {
        id: c._id.toString(),
        postId: c.postId.toString(),
        parentCommentId: c.parentCommentId?.toString() ?? null,
        content: c.content,
        status: c.status,
        isEdited: Boolean(c.isEdited),
        moderationReason: c.moderationReason || "",
        createdAt: c.createdAt,
        author: p
          ? { displayName: p.displayName, username: p.username, roleBadge: roleBadgeLabel(p.communityRole as CommunityRole) }
          : { displayName: "Member", username: "member", roleBadge: "Customer" }
      };
    }),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1
    }
  };
}

export async function adminModerateComment(
  admin: AdminActor,
  commentId: string,
  input: { action: string; content?: unknown; reason?: unknown }
) {
  if (!mongoose.Types.ObjectId.isValid(commentId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Comment ID is invalid.", ["commentId"]);
  }
  const comment = await CommunityComment.findById(commentId);
  if (!comment) throw new CommunityError(404, "NOT_FOUND", "Comment was not found.");

  const reason = typeof input.reason === "string" && input.reason.trim() ? input.reason.trim() : "Admin comment moderation";
  const prev = { content: comment.content, status: comment.status };

  if (input.action === "EDIT") {
    if (typeof input.content !== "string" || !sanitizeCommunityText(input.content)) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Updated comment content is required.", ["content"]);
    }
    comment.content = sanitizeCommunityText(input.content).slice(0, 1000);
    comment.isEdited = true;
    comment.editedAt = new Date();
  } else if (input.action === "HIDE") {
    comment.status = "HIDDEN";
  } else if (input.action === "RESTORE") {
    comment.status = "VISIBLE";
    comment.deletedAt = null;
    comment.deletedBy = null;
  } else if (input.action === "DELETE") {
    comment.status = "DELETED";
    comment.deletedAt = new Date();
    comment.deletedBy = new mongoose.Types.ObjectId(admin.id);
  } else {
    throw new CommunityError(400, "VALIDATION_ERROR", "Invalid comment moderation action.", ["action"]);
  }

  comment.moderationReason = reason;
  comment.moderatedBy = new mongoose.Types.ObjectId(admin.id);
  await comment.save();

  // Keep post visible comment count accurate
  const visibleCount = await CommunityComment.countDocuments({ postId: comment.postId, status: "VISIBLE" });
  await CommunityPost.findByIdAndUpdate(comment.postId, { $set: { commentsCount: visibleCount } });

  await CommunityModerationRecord.create({
    targetUserId: comment.authorId,
    targetProfileId: comment.authorProfileId,
    targetType: "COMMENT",
    targetId: comment._id.toString(),
    action: `COMMENT_${input.action}`,
    reason,
    adminId: new mongoose.Types.ObjectId(admin.id)
  });

  await recordCommunityAuditLog({
    admin,
    action: `COMMENT_${input.action}`,
    targetType: "COMMENT",
    targetId: comment._id.toString(),
    targetUserId: comment.authorId.toString(),
    previousValue: prev,
    updatedValue: { content: comment.content, status: comment.status },
    reason
  });

  return { id: comment._id.toString(), status: comment.status, content: comment.content };
}

export async function adminGetEngagementOverview(query: { page?: number; limit?: number }) {
  const page = Math.max(1, query.page || 1);
  const limit = Math.max(1, Math.min(50, query.limit || 20));
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [recentLikes, recentFollows, suspiciousLikers, suspiciousFollowers] = await Promise.all([
    CommunityLike.find({}).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    CommunityFollow.find({}).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    CommunityLike.aggregate([
      { $match: { createdAt: { $gte: last24h } } },
      { $group: { _id: "$userId", count24h: { $sum: 1 } } },
      { $match: { count24h: { $gte: 20 } } },
      { $sort: { count24h: -1 } },
      { $limit: 10 }
    ]),
    CommunityFollow.aggregate([
      { $match: { createdAt: { $gte: last24h } } },
      { $group: { _id: "$followerUserId", count24h: { $sum: 1 } } },
      { $match: { count24h: { $gte: 15 } } },
      { $sort: { count24h: -1 } },
      { $limit: 10 }
    ])
  ]);

  const allUserIds = [
    ...new Set([
      ...recentLikes.map((l) => l.userId.toString()),
      ...recentFollows.map((f) => f.followerUserId.toString()),
      ...recentFollows.map((f) => f.followingUserId.toString()),
      ...suspiciousLikers.map((s: any) => s._id.toString()),
      ...suspiciousFollowers.map((s: any) => s._id.toString())
    ])
  ];
  const profiles = allUserIds.length > 0
    ? await CommunityProfile.find({ userId: { $in: allUserIds } }).select("userId displayName username communityRole").lean()
    : [];
  const uMap = new Map(profiles.map((p) => [p.userId.toString(), p]));

  return {
    likes: recentLikes.map((l) => {
      const p = uMap.get(l.userId.toString());
      return {
        id: l._id.toString(),
        postId: l.postId.toString(),
        userId: l.userId.toString(),
        displayName: p?.displayName ?? "Member",
        username: p?.username ?? "member",
        createdAt: l.createdAt
      };
    }),
    follows: recentFollows.map((f) => {
      const follower = uMap.get(f.followerUserId.toString());
      const following = uMap.get(f.followingUserId.toString());
      return {
        id: f._id.toString(),
        followerUserId: f.followerUserId.toString(),
        followerName: follower?.displayName ?? "Member",
        followerUsername: follower?.username ?? "member",
        followingUserId: f.followingUserId.toString(),
        followingName: following?.displayName ?? "Member",
        followingUsername: following?.username ?? "member",
        createdAt: f.createdAt
      };
    }),
    suspiciousActivity: {
      highVolumeLikes24h: suspiciousLikers.map((s: any) => ({
        userId: s._id.toString(),
        username: uMap.get(s._id.toString())?.username ?? "member",
        count24h: s.count24h
      })),
      highVolumeFollows24h: suspiciousFollowers.map((s: any) => ({
        userId: s._id.toString(),
        username: uMap.get(s._id.toString())?.username ?? "member",
        count24h: s.count24h
      }))
    }
  };
}

export async function adminRemoveFollowRelationship(admin: AdminActor, followId: string, reason: string) {
  if (!mongoose.Types.ObjectId.isValid(followId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Follow ID is invalid.", ["followId"]);
  }
  const follow = await CommunityFollow.findByIdAndDelete(followId).lean();
  if (!follow) throw new CommunityError(404, "NOT_FOUND", "Follow relationship was not found.");

  await Promise.all([
    CommunityProfile.findOneAndUpdate({ _id: follow.followingProfileId, followersCount: { $gt: 0 } }, { $inc: { followersCount: -1 } }),
    CommunityProfile.findOneAndUpdate({ _id: follow.followerProfileId, followingCount: { $gt: 0 } }, { $inc: { followingCount: -1 } })
  ]);

  const cleanReason = (reason || "").trim() || "Removed abusive follow relationship";
  await recordCommunityAuditLog({
    admin,
    action: "FOLLOW_REMOVE",
    targetType: "FOLLOW",
    targetId: followId,
    targetUserId: follow.followerUserId.toString(),
    previousValue: {
      followerUserId: follow.followerUserId.toString(),
      followingUserId: follow.followingUserId.toString()
    },
    updatedValue: null,
    reason: cleanReason
  });

  return { removed: true, followId };
}
