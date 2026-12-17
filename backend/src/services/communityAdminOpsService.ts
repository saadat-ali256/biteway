import mongoose from "mongoose";
import { CommunityProfile } from "../models/CommunityProfile";
import { CommunityPost } from "../models/CommunityPost";
import { CommunityComment } from "../models/CommunityComment";
import { CommunityHashtag } from "../models/CommunityHashtag";
import { CommunityReport, COMMUNITY_REPORT_STATUSES } from "../models/CommunityReport";
import { CommunityModerationRecord } from "../models/CommunityModerationRecord";
import { CommunityNotification } from "../models/CommunityNotification";
import { CommunityAnnouncement } from "../models/CommunityAnnouncement";
import { CommunityAuditLog } from "../models/CommunityAuditLog";
import { CommunityError } from "../utils/communityErrors";
import { getOrCreateCommunitySettings, toSettingsDto } from "./communitySettingsService";
import { createCommunityNotification } from "./communityNotificationService";
import { adminModerateCommunityProfile, recordCommunityAuditLog, type AdminActor } from "./communityAdminService";
import { hydratePostsForViewer } from "./communityPostService";
import { toPublicProfileDto } from "./communityProfileService";

export async function adminListReports(query: {
  category?: string;
  status?: string;
  targetUserId?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, query.page || 1);
  const limit = Math.max(1, Math.min(50, query.limit || 20));
  const filter: Record<string, unknown> = {};

  if (query.category) filter.category = query.category;
  if (query.status) filter.status = query.status;
  if (query.targetUserId && mongoose.Types.ObjectId.isValid(query.targetUserId)) {
    filter.targetUserId = new mongoose.Types.ObjectId(query.targetUserId);
  }
  if (query.dateFrom || query.dateTo) {
    const range: Record<string, Date> = {};
    if (query.dateFrom) {
      const d = new Date(query.dateFrom);
      if (!Number.isNaN(d.getTime())) range.$gte = d;
    }
    if (query.dateTo) {
      const d = new Date(query.dateTo);
      if (!Number.isNaN(d.getTime())) range.$lte = d;
    }
    if (Object.keys(range).length > 0) filter.createdAt = range;
  }

  const [reports, total] = await Promise.all([
    CommunityReport.find(filter)
      .sort({ status: 1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CommunityReport.countDocuments(filter)
  ]);

  const userIds = [
    ...new Set([
      ...reports.map((r) => r.reporterId.toString()),
      ...reports.map((r) => r.targetUserId.toString())
    ])
  ];
  const profiles = userIds.length > 0
    ? await CommunityProfile.find({ userId: { $in: userIds } }).select("userId displayName username communityRole").lean()
    : [];
  const pMap = new Map(profiles.map((p) => [p.userId.toString(), p]));

  return {
    reports: reports.map((r) => {
      const reporter = pMap.get(r.reporterId.toString());
      const targetUser = pMap.get(r.targetUserId.toString());
      return {
        id: r._id.toString(),
        targetType: r.targetType,
        targetId: r.targetId.toString(),
        targetUserId: r.targetUserId.toString(),
        targetUser: targetUser ? { displayName: targetUser.displayName, username: targetUser.username } : null,
        reporter: reporter ? { displayName: reporter.displayName, username: reporter.username } : null,
        category: r.category,
        description: r.description,
        status: r.status,
        decisionNote: r.decisionNote,
        actionTaken: r.actionTaken,
        reviewedAt: r.reviewedAt,
        createdAt: r.createdAt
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

export async function adminGetReportDetail(reportId: string) {
  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Report ID is invalid.", ["reportId"]);
  }
  const report = await CommunityReport.findById(reportId).lean();
  if (!report) throw new CommunityError(404, "NOT_FOUND", "Report was not found.");

  let targetContent: unknown = null;
  if (report.targetType === "POST") {
    const post = await CommunityPost.findById(report.targetId).lean();
    if (post) targetContent = (await hydratePostsForViewer([post], null))[0];
  } else if (report.targetType === "COMMENT") {
    const comment = await CommunityComment.findById(report.targetId).lean();
    if (comment) targetContent = comment;
  } else {
    const profile = await CommunityProfile.findOne({ $or: [{ _id: report.targetId }, { userId: report.targetId }] }).lean();
    if (profile) targetContent = await toPublicProfileDto(profile);
  }

  const previousDecisions = await CommunityModerationRecord.find({ targetUserId: report.targetUserId })
    .sort({ createdAt: -1 })
    .limit(10)
    .lean();

  return {
    report: {
      id: report._id.toString(),
      targetType: report.targetType,
      targetId: report.targetId.toString(),
      targetUserId: report.targetUserId.toString(),
      category: report.category,
      description: report.description,
      status: report.status,
      decisionNote: report.decisionNote,
      actionTaken: report.actionTaken,
      reviewedAt: report.reviewedAt,
      createdAt: report.createdAt
    },
    targetContent,
    previousDecisions: previousDecisions.map((d) => ({
      id: d._id.toString(),
      action: d.action,
      reason: d.reason,
      createdAt: d.createdAt
    }))
  };
}

export async function adminProcessReport(
  admin: AdminActor,
  reportId: string,
  input: {
    status: string;
    action?: string;
    decisionNote?: string;
    reason?: string;
  }
) {
  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Report ID is invalid.", ["reportId"]);
  }
  if (!(COMMUNITY_REPORT_STATUSES as readonly string[]).includes(input.status)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Invalid report status.", ["status"]);
  }

  const report = await CommunityReport.findById(reportId);
  if (!report) throw new CommunityError(404, "NOT_FOUND", "Report was not found.");

  const prevStatus = report.status;
  const reason = (input.reason || input.decisionNote || "").trim() || `Report marked ${input.status}`;
  const action = input.action || "NONE";

  if (action === "REMOVE_CONTENT") {
    if (report.targetType === "POST") {
      await CommunityPost.findByIdAndUpdate(report.targetId, {
        $set: {
          status: "HIDDEN",
          moderationReason: reason,
          moderatedBy: new mongoose.Types.ObjectId(admin.id),
          moderatedAt: new Date()
        }
      });
    } else if (report.targetType === "COMMENT") {
      await CommunityComment.findByIdAndUpdate(report.targetId, {
        $set: {
          status: "HIDDEN",
          moderationReason: reason,
          moderatedBy: new mongoose.Types.ObjectId(admin.id)
        }
      });
    }
  } else if (["WARN", "RESTRICT_POSTING", "RESTRICT_COMMENTING", "SUSPEND"].includes(action)) {
    const targetProfile = await CommunityProfile.findOne({ userId: report.targetUserId }).select("_id").lean();
    if (targetProfile) {
      await adminModerateCommunityProfile(admin, targetProfile._id.toString(), { action, reason });
    }
  }

  report.status = input.status as any;
  report.decisionNote = (input.decisionNote || reason).slice(0, 500);
  report.actionTaken = action;
  report.reviewedBy = new mongoose.Types.ObjectId(admin.id);
  report.reviewedAt = new Date();
  await report.save();

  await CommunityModerationRecord.create({
    targetUserId: report.targetUserId,
    targetType: "REPORT",
    targetId: report._id.toString(),
    action: `REPORT_${input.status}${action !== "NONE" ? `_${action}` : ""}`,
    reason,
    adminId: new mongoose.Types.ObjectId(admin.id),
    reportId: report._id
  });

  await recordCommunityAuditLog({
    admin,
    action: "REPORT_PROCESS",
    targetType: "REPORT",
    targetId: report._id.toString(),
    targetUserId: report.targetUserId.toString(),
    previousValue: { status: prevStatus },
    updatedValue: { status: report.status, actionTaken: action, decisionNote: report.decisionNote },
    reason
  });

  return {
    id: report._id.toString(),
    status: report.status,
    actionTaken: report.actionTaken,
    decisionNote: report.decisionNote,
    reviewedAt: report.reviewedAt
  };
}

export async function adminListHashtags(query: { search?: string; status?: string; page?: number; limit?: number }) {
  const page = Math.max(1, query.page || 1);
  const limit = Math.max(1, Math.min(100, query.limit || 30));
  const filter: Record<string, unknown> = {};
  if (query.status && ["ACTIVE", "HIDDEN", "REMOVED"].includes(query.status)) {
    filter.status = query.status;
  }
  if (query.search && query.search.trim()) {
    const escaped = query.search.trim().replace(/^#+/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.tag = { $regex: escaped, $options: "i" };
  }

  const [hashtags, total] = await Promise.all([
    CommunityHashtag.find(filter)
      .sort({ isTrendingPinned: -1, isFeatured: -1, postsCount: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CommunityHashtag.countDocuments(filter)
  ]);

  return {
    hashtags: hashtags.map((h) => ({
      id: h._id.toString(),
      tag: h.tag,
      postsCount: Number(h.postsCount ?? 0),
      status: h.status,
      isFeatured: Boolean(h.isFeatured),
      isTrendingPinned: Boolean(h.isTrendingPinned),
      mergedInto: h.mergedInto ?? null,
      lastUsedAt: h.lastUsedAt
    })),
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

export async function adminUpdateHashtag(
  admin: AdminActor,
  hashtagId: string,
  input: {
    renameTo?: unknown;
    mergeIntoTag?: unknown;
    status?: unknown;
    isFeatured?: unknown;
    isTrendingPinned?: unknown;
    reason?: unknown;
  }
) {
  if (!mongoose.Types.ObjectId.isValid(hashtagId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Hashtag ID is invalid.", ["hashtagId"]);
  }
  const hashtag = await CommunityHashtag.findById(hashtagId);
  if (!hashtag) throw new CommunityError(404, "NOT_FOUND", "Hashtag was not found.");

  const prev = {
    tag: hashtag.tag,
    status: hashtag.status,
    isFeatured: hashtag.isFeatured,
    isTrendingPinned: hashtag.isTrendingPinned,
    mergedInto: hashtag.mergedInto
  };
  const reason = typeof input.reason === "string" && input.reason.trim() ? input.reason.trim() : "Admin hashtag update";

  if (typeof input.renameTo === "string" && input.renameTo.trim()) {
    const newTag = input.renameTo.trim().replace(/^#+/, "").toLowerCase();
    if (!/^[a-z0-9_]{1,50}$/.test(newTag)) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Hashtag must use letters, numbers, and underscores only.", ["renameTo"]);
    }
    if (newTag !== hashtag.tag) {
      const exists = await CommunityHashtag.exists({ tag: newTag });
      if (exists) {
        throw new CommunityError(409, "CONFLICT", `Hashtag #${newTag} already exists. Use merge instead.`, ["renameTo"]);
      }
      const oldTag = hashtag.tag;
      hashtag.tag = newTag;
      await CommunityPost.updateMany(
        { hashtags: oldTag },
        { $set: { "hashtags.$[elem]": newTag } },
        { arrayFilters: [{ elem: oldTag }] }
      );
    }
  }

  if (typeof input.mergeIntoTag === "string" && input.mergeIntoTag.trim()) {
    const targetTag = input.mergeIntoTag.trim().replace(/^#+/, "").toLowerCase();
    if (!/^[a-z0-9_]{1,50}$/.test(targetTag) || targetTag === hashtag.tag) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Target merge hashtag is invalid.", ["mergeIntoTag"]);
    }
    const oldTag = hashtag.tag;
    // Replace oldTag with targetTag in posts and deduplicate
    const affectedPosts = await CommunityPost.find({ hashtags: oldTag }).select("_id hashtags").lean();
    for (const post of affectedPosts) {
      const nextTags = [...new Set((post.hashtags ?? []).map((t) => (t === oldTag ? targetTag : t)))];
      await CommunityPost.updateOne({ _id: post._id }, { $set: { hashtags: nextTags } });
    }
    const targetCount = await CommunityPost.countDocuments({ hashtags: targetTag, status: "PUBLISHED" });
    await CommunityHashtag.findOneAndUpdate(
      { tag: targetTag },
      { $set: { postsCount: targetCount, status: "ACTIVE", lastUsedAt: new Date() } },
      { upsert: true }
    );
    hashtag.mergedInto = targetTag;
    hashtag.status = "HIDDEN";
    hashtag.postsCount = 0;
  }

  if (typeof input.status === "string" && ["ACTIVE", "HIDDEN", "REMOVED"].includes(input.status)) {
    hashtag.status = input.status as any;
    if (input.status === "REMOVED") {
      await CommunityPost.updateMany({ hashtags: hashtag.tag }, { $pull: { hashtags: hashtag.tag } });
      hashtag.postsCount = 0;
    }
  }
  if (typeof input.isFeatured === "boolean") hashtag.isFeatured = input.isFeatured;
  if (typeof input.isTrendingPinned === "boolean") hashtag.isTrendingPinned = input.isTrendingPinned;

  await hashtag.save();

  await recordCommunityAuditLog({
    admin,
    action: "HASHTAG_UPDATE",
    targetType: "HASHTAG",
    targetId: hashtag._id.toString(),
    previousValue: prev,
    updatedValue: {
      tag: hashtag.tag,
      status: hashtag.status,
      isFeatured: hashtag.isFeatured,
      isTrendingPinned: hashtag.isTrendingPinned,
      mergedInto: hashtag.mergedInto
    },
    reason
  });

  return {
    id: hashtag._id.toString(),
    tag: hashtag.tag,
    postsCount: hashtag.postsCount,
    status: hashtag.status,
    isFeatured: hashtag.isFeatured,
    isTrendingPinned: hashtag.isTrendingPinned,
    mergedInto: hashtag.mergedInto
  };
}

export async function adminGetCommunitySettings() {
  return toSettingsDto(await getOrCreateCommunitySettings());
}

export async function adminUpdateCommunitySettings(admin: AdminActor, input: Record<string, unknown>) {
  const doc = await getOrCreateCommunitySettings();
  const prev = toSettingsDto(doc);

  if (typeof input.publicFeedVisible === "boolean") doc.publicFeedVisible = input.publicFeedVisible;
  if (typeof input.maxImageSizeMb === "number" && input.maxImageSizeMb >= 1 && input.maxImageSizeMb <= 20) {
    doc.maxImageSizeMb = Math.round(input.maxImageSizeMb);
  }
  if (typeof input.maxImagesPerPost === "number" && input.maxImagesPerPost >= 1 && input.maxImagesPerPost <= 12) {
    doc.maxImagesPerPost = Math.round(input.maxImagesPerPost);
  }
  if (Array.isArray(input.allowedImageFormats)) {
    const valid = input.allowedImageFormats.filter((f): f is string =>
      ["image/jpeg", "image/png", "image/webp"].includes(String(f))
    );
    if (valid.length === 0) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Select at least one allowed image format.", ["allowedImageFormats"]);
    }
    doc.allowedImageFormats = [...new Set(valid)];
  }
  if (typeof input.maxCaptionLength === "number" && input.maxCaptionLength >= 50 && input.maxCaptionLength <= 5000) {
    doc.maxCaptionLength = Math.round(input.maxCaptionLength);
  }
  if (typeof input.allowComments === "boolean") doc.allowComments = input.allowComments;
  if (typeof input.postingPermissions === "object" && input.postingPermissions !== null) {
    const pp = input.postingPermissions as Record<string, unknown>;
    doc.postingPermissions = {
      customer: typeof pp.customer === "boolean" ? pp.customer : doc.postingPermissions?.customer !== false,
      restaurantOwner: typeof pp.restaurantOwner === "boolean" ? pp.restaurantOwner : doc.postingPermissions?.restaurantOwner !== false,
      rider: typeof pp.rider === "boolean" ? pp.rider : doc.postingPermissions?.rider !== false
    };
  }
  if (typeof input.allowFollows === "boolean") doc.allowFollows = input.allowFollows;
  if (Array.isArray(input.blockedHashtags)) {
    doc.blockedHashtags = [...new Set(input.blockedHashtags.map((t) => String(t).trim().replace(/^#+/, "").toLowerCase()).filter(Boolean))];
  }
  if (typeof input.maxHashtagsPerPost === "number" && input.maxHashtagsPerPost >= 1 && input.maxHashtagsPerPost <= 30) {
    doc.maxHashtagsPerPost = Math.round(input.maxHashtagsPerPost);
  }
  if (Array.isArray(input.blockedKeywords)) {
    doc.blockedKeywords = [...new Set(input.blockedKeywords.map((k) => String(k).trim().toLowerCase()).filter(Boolean))];
  }
  if (typeof input.autoHideOnReportCount === "number" && input.autoHideOnReportCount >= 0 && input.autoHideOnReportCount <= 100) {
    doc.autoHideOnReportCount = Math.round(input.autoHideOnReportCount);
  }
  if (typeof input.rateLimits === "object" && input.rateLimits !== null) {
    const rl = input.rateLimits as Record<string, unknown>;
    doc.rateLimits = {
      postsPerHour: typeof rl.postsPerHour === "number" && rl.postsPerHour >= 1 && rl.postsPerHour <= 200 ? Math.round(rl.postsPerHour) : doc.rateLimits?.postsPerHour ?? 20,
      commentsPerHour: typeof rl.commentsPerHour === "number" && rl.commentsPerHour >= 1 && rl.commentsPerHour <= 500 ? Math.round(rl.commentsPerHour) : doc.rateLimits?.commentsPerHour ?? 60,
      likesPerMinute: typeof rl.likesPerMinute === "number" && rl.likesPerMinute >= 1 && rl.likesPerMinute <= 500 ? Math.round(rl.likesPerMinute) : doc.rateLimits?.likesPerMinute ?? 60,
      reportsPerHour: typeof rl.reportsPerHour === "number" && rl.reportsPerHour >= 1 && rl.reportsPerHour <= 200 ? Math.round(rl.reportsPerHour) : doc.rateLimits?.reportsPerHour ?? 15
    };
  }
  if (typeof input.announcementBanner === "string") {
    doc.announcementBanner = input.announcementBanner.trim().slice(0, 300);
  }
  if (typeof input.maintenanceMode === "boolean") doc.maintenanceMode = input.maintenanceMode;
  if (typeof input.maintenanceMessage === "string") {
    doc.maintenanceMessage = input.maintenanceMessage.trim().slice(0, 300) || "BiteWay Community is temporarily undergoing maintenance.";
  }

  await doc.save();
  const updated = toSettingsDto(doc);

  await recordCommunityAuditLog({
    admin,
    action: "COMMUNITY_SETTINGS_UPDATE",
    targetType: "SETTINGS",
    targetId: "default",
    previousValue: prev,
    updatedValue: updated,
    reason: typeof input.reason === "string" ? input.reason.trim() : "Admin settings update"
  });

  return updated;
}

export async function adminListNotificationActivity() {
  const [totalSent, totalDelivered, totalFailed, totalRead, failedRecords, announcements] = await Promise.all([
    CommunityNotification.countDocuments({}),
    CommunityNotification.countDocuments({ deliveryStatus: "DELIVERED" }),
    CommunityNotification.countDocuments({ deliveryStatus: "FAILED" }),
    CommunityNotification.countDocuments({ isRead: true }),
    CommunityNotification.find({ deliveryStatus: "FAILED" })
      .sort({ createdAt: -1 })
      .limit(30)
      .select("type title deliveryStatus failureReason createdAt recipientId")
      .lean(),
    CommunityAnnouncement.find({}).sort({ createdAt: -1 }).limit(30).lean()
  ]);

  return {
    summary: { totalSent, totalDelivered, totalFailed, totalRead },
    failedRecords: failedRecords.map((r) => ({
      id: r._id.toString(),
      type: r.type,
      title: r.title,
      failureReason: r.failureReason ?? "Delivery error",
      createdAt: r.createdAt
    })),
    announcements: announcements.map((a) => ({
      id: a._id.toString(),
      title: a.title,
      message: a.message,
      targetRoles: a.targetRoles,
      isVisible: a.isVisible,
      recipientCount: a.recipientCount,
      deliveredCount: a.deliveredCount,
      failedCount: a.failedCount,
      createdAt: a.createdAt
    }))
  };
}

export async function adminSendAnnouncement(
  admin: AdminActor,
  input: { title?: unknown; message?: unknown; targetRoles?: unknown; isVisible?: unknown }
) {
  if (typeof input.title !== "string" || input.title.trim().length < 2) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Announcement title must be at least 2 characters.", ["title"]);
  }
  if (typeof input.message !== "string" || input.message.trim().length < 2) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Announcement message must be at least 2 characters.", ["message"]);
  }
  const allowedRoles = ["CUSTOMER", "RESTAURANT_OWNER", "RIDER"] as const;
  type TargetRole = (typeof allowedRoles)[number];
  const targetRoles: TargetRole[] = Array.isArray(input.targetRoles) && input.targetRoles.length > 0
    ? input.targetRoles.filter((r): r is TargetRole => typeof r === "string" && (allowedRoles as readonly string[]).includes(r))
    : [...allowedRoles];
  if (targetRoles.length === 0) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Select at least one target role.", ["targetRoles"]);
  }

  const recipients = await CommunityProfile.find({
    communityRole: { $in: targetRoles },
    status: { $in: ["ACTIVE", "RESTRICTED"] as const }
  })
    .select("userId")
    .lean();

  const announcement = await CommunityAnnouncement.create({
    title: input.title.trim().slice(0, 120),
    message: input.message.trim().slice(0, 600),
    targetRoles,
    isVisible: typeof input.isVisible === "boolean" ? input.isVisible : true,
    createdBy: new mongoose.Types.ObjectId(admin.id),
    recipientCount: recipients.length,
    deliveredCount: recipients.length,
    failedCount: 0
  });

  await Promise.all(
    recipients.map((r) =>
      createCommunityNotification({
        recipientId: r.userId.toString(),
        actorId: admin.id,
        type: "ANNOUNCEMENT",
        title: announcement.title,
        message: announcement.message,
        announcementId: announcement._id.toString(),
        link: "/community"
      })
    )
  );

  await recordCommunityAuditLog({
    admin,
    action: "ANNOUNCEMENT_SEND",
    targetType: "ANNOUNCEMENT",
    targetId: announcement._id.toString(),
    previousValue: null,
    updatedValue: { title: announcement.title, targetRoles, recipientCount: recipients.length },
    reason: "Community announcement dispatched"
  });

  return {
    id: announcement._id.toString(),
    title: announcement.title,
    message: announcement.message,
    targetRoles: announcement.targetRoles,
    isVisible: announcement.isVisible,
    recipientCount: announcement.recipientCount,
    deliveredCount: announcement.deliveredCount,
    createdAt: announcement.createdAt
  };
}

export async function adminToggleAnnouncementVisibility(
  admin: AdminActor,
  announcementId: string,
  isVisible: boolean
) {
  if (!mongoose.Types.ObjectId.isValid(announcementId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Announcement ID is invalid.", ["announcementId"]);
  }
  const updated = await CommunityAnnouncement.findByIdAndUpdate(
    announcementId,
    { $set: { isVisible } },
    { new: true }
  ).lean();
  if (!updated) throw new CommunityError(404, "NOT_FOUND", "Announcement was not found.");

  await recordCommunityAuditLog({
    admin,
    action: "ANNOUNCEMENT_VISIBILITY_UPDATE",
    targetType: "ANNOUNCEMENT",
    targetId: announcementId,
    previousValue: { isVisible: !isVisible },
    updatedValue: { isVisible },
    reason: isVisible ? "Announcement shown" : "Announcement hidden"
  });

  return { id: updated._id.toString(), isVisible: updated.isVisible };
}

export async function adminListAuditLogs(query: { action?: string; targetType?: string; page?: number; limit?: number }) {
  const page = Math.max(1, query.page || 1);
  const limit = Math.max(1, Math.min(100, query.limit || 30));
  const filter: Record<string, unknown> = {};
  if (query.action) filter.action = query.action;
  if (query.targetType) filter.targetType = query.targetType;

  const [logs, total] = await Promise.all([
    CommunityAuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CommunityAuditLog.countDocuments(filter)
  ]);

  return {
    logs: logs.map((l) => ({
      id: l._id.toString(),
      adminId: l.adminId.toString(),
      adminName: l.adminName,
      adminEmail: l.adminEmail,
      adminRole: l.adminRole,
      action: l.action,
      targetType: l.targetType,
      targetId: l.targetId,
      targetUserId: l.targetUserId ?? null,
      previousValue: l.previousValue ?? null,
      updatedValue: l.updatedValue ?? null,
      reason: l.reason ?? "",
      status: l.status,
      createdAt: l.createdAt
    })),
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

export async function adminListModerationHistory(query: { targetUserId?: string; page?: number; limit?: number }) {
  const page = Math.max(1, query.page || 1);
  const limit = Math.max(1, Math.min(100, query.limit || 30));
  const filter: Record<string, unknown> = {};
  if (query.targetUserId && mongoose.Types.ObjectId.isValid(query.targetUserId)) {
    filter.targetUserId = new mongoose.Types.ObjectId(query.targetUserId);
  }

  const [records, total] = await Promise.all([
    CommunityModerationRecord.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CommunityModerationRecord.countDocuments(filter)
  ]);

  return {
    records: records.map((r) => ({
      id: r._id.toString(),
      targetUserId: r.targetUserId.toString(),
      targetType: r.targetType,
      targetId: r.targetId,
      action: r.action,
      reason: r.reason,
      adminId: r.adminId.toString(),
      reportId: r.reportId?.toString() ?? null,
      createdAt: r.createdAt
    })),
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

export async function adminGetRecoveryItems() {
  const [deletedProfiles, deletedPosts, deletedComments] = await Promise.all([
    CommunityProfile.find({ status: "DELETED" }).sort({ deletedAt: -1 }).limit(30).lean(),
    CommunityPost.find({ status: "DELETED" }).sort({ deletedAt: -1 }).limit(30).lean(),
    CommunityComment.find({ status: "DELETED" }).sort({ deletedAt: -1 }).limit(30).lean()
  ]);

  return {
    deletedProfiles: await Promise.all(deletedProfiles.map((p) => toPublicProfileDto(p))),
    deletedPosts: await hydratePostsForViewer(deletedPosts, null),
    deletedComments: deletedComments.map((c) => ({
      id: c._id.toString(),
      postId: c.postId.toString(),
      content: c.content,
      deletedAt: c.deletedAt,
      createdAt: c.createdAt
    }))
  };
}
