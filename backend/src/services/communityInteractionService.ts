import mongoose from "mongoose";
import { CommunityPost } from "../models/CommunityPost";
import { CommunityProfile, type CommunityRole } from "../models/CommunityProfile";
import { CommunityLike } from "../models/CommunityLike";
import { CommunitySave } from "../models/CommunitySave";
import { CommunityComment } from "../models/CommunityComment";
import { CommunityFollow } from "../models/CommunityFollow";
import { CommunityBlock } from "../models/CommunityBlock";
import { CommunityHashtag } from "../models/CommunityHashtag";
import { CommunityReport, COMMUNITY_REPORT_CATEGORIES, COMMUNITY_REPORT_TARGET_TYPES } from "../models/CommunityReport";
import { CommunityError } from "../utils/communityErrors";
import {
  getOrCreateCommunitySettings,
  toSettingsDto,
  assertCommunityOperational,
  assertTextPassesModerationRules,
  enforceCommunityActionRateLimit,
  sanitizeCommunityText
} from "./communitySettingsService";
import { ensureCommunityProfileForUser, getBlockedRelations, roleBadgeLabel, toPublicProfileDto, listSuggestedProfiles } from "./communityProfileService";
import { createCommunityNotification } from "./communityNotificationService";
import { extractMentionsFromText, hydratePostsForViewer } from "./communityPostService";

export async function likeCommunityPost(userId: string, postId: string) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }

  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);

  const profile = await ensureCommunityProfileForUser(userId);
  if (profile.status === "SUSPENDED" || profile.status === "DELETED") {
    throw new CommunityError(403, "FORBIDDEN", "Your community access is currently suspended.");
  }

  await enforceCommunityActionRateLimit(userId, "like", settings);

  const post = await CommunityPost.findOne({ _id: postId, status: "PUBLISHED" });
  if (!post) {
    throw new CommunityError(404, "NOT_FOUND", "Post was not found.");
  }
  const { allBlocked } = await getBlockedRelations(userId);
  if (allBlocked.has(post.authorId.toString())) {
    throw new CommunityError(403, "FORBIDDEN", "Interaction unavailable because one of you has blocked the other.");
  }

  try {
    await CommunityLike.create({
      postId: post._id,
      userId: profile.userId,
      profileId: profile._id,
      createdAt: new Date()
    });
  } catch (err) {
    if (typeof err === "object" && err !== null && "code" in err && err.code === 11000) {
      return { postId, liked: true, likesCount: Number(post.likesCount ?? 0) };
    }
    throw err;
  }

  const updatedPost = await CommunityPost.findByIdAndUpdate(
    post._id,
    { $inc: { likesCount: 1 } },
    { new: true }
  )
    .select("likesCount authorId")
    .lean();

  await CommunityProfile.findByIdAndUpdate(post.authorProfileId, { $inc: { likesReceivedCount: 1 } });

  if (post.authorId.toString() !== userId) {
    await createCommunityNotification({
      recipientId: post.authorId.toString(),
      actorId: userId,
      actorProfileId: profile._id.toString(),
      type: "LIKE",
      title: "New like on your post",
      message: `${profile.displayName} liked your food post.`,
      postId: post._id.toString(),
      link: `/community/posts/${post._id.toString()}`
    });
  }

  return {
    postId,
    liked: true,
    likesCount: Number(updatedPost?.likesCount ?? post.likesCount + 1)
  };
}

export async function unlikeCommunityPost(userId: string, postId: string) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }

  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);

  const post = await CommunityPost.findOne({ _id: postId, status: "PUBLISHED" }).lean();
  if (!post) {
    throw new CommunityError(404, "NOT_FOUND", "Post was not found.");
  }

  const deleted = await CommunityLike.findOneAndDelete({ postId, userId });
  if (!deleted) {
    return { postId, liked: false, likesCount: Number(post.likesCount ?? 0) };
  }

  const updatedPost = await CommunityPost.findOneAndUpdate(
    { _id: postId, likesCount: { $gt: 0 } },
    { $inc: { likesCount: -1 } },
    { new: true }
  )
    .select("likesCount")
    .lean();

  await CommunityProfile.findOneAndUpdate(
    { _id: post.authorProfileId, likesReceivedCount: { $gt: 0 } },
    { $inc: { likesReceivedCount: -1 } }
  );

  return {
    postId,
    liked: false,
    likesCount: Number(updatedPost?.likesCount ?? 0)
  };
}

export async function saveCommunityPost(userId: string, postId: string) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }

  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);

  const profile = await ensureCommunityProfileForUser(userId);
  if (profile.status === "SUSPENDED" || profile.status === "DELETED") {
    throw new CommunityError(403, "FORBIDDEN", "Your community access is currently suspended.");
  }

  const post = await CommunityPost.findOne({ _id: postId, status: "PUBLISHED" }).select("_id authorId").lean();
  if (!post) {
    throw new CommunityError(404, "NOT_FOUND", "Post was not found.");
  }
  const { allBlocked } = await getBlockedRelations(userId);
  if (allBlocked.has(post.authorId.toString())) {
    throw new CommunityError(404, "NOT_FOUND", "Post was not found.");
  }

  try {
    await CommunitySave.create({
      postId: post._id,
      userId: profile.userId,
      profileId: profile._id,
      createdAt: new Date()
    });
  } catch (err) {
    if (typeof err === "object" && err !== null && "code" in err && err.code === 11000) {
      return { postId, saved: true };
    }
    throw err;
  }

  return { postId, saved: true };
}

export async function unsaveCommunityPost(userId: string, postId: string) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }
  await CommunitySave.findOneAndDelete({ postId, userId });
  return { postId, saved: false };
}

export async function listPostLikes(postId: string, page = 1, limit = 20) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }
  const safePage = Math.max(1, page);
  const safeLimit = Math.max(1, Math.min(50, limit));
  const [likes, total] = await Promise.all([
    CommunityLike.find({ postId })
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    CommunityLike.countDocuments({ postId })
  ]);

  const profileIds = likes.map((l) => l.profileId);
  const profiles = profileIds.length > 0
    ? await CommunityProfile.find({ _id: { $in: profileIds }, status: { $in: ["ACTIVE", "RESTRICTED"] } })
        .select("userId communityRole displayName username avatarUrl")
        .lean()
    : [];
  const profileMap = new Map(profiles.map((p) => [p._id.toString(), p]));

  return {
    likes: likes
      .map((l) => {
        const p = profileMap.get(l.profileId.toString());
        if (!p) return null;
        return {
          likedAt: l.createdAt,
          profile: {
            id: p._id.toString(),
            userId: p.userId.toString(),
            displayName: p.displayName,
            username: p.username,
            avatarUrl: p.avatarUrl ?? null,
            communityRole: p.communityRole,
            roleBadge: roleBadgeLabel(p.communityRole as CommunityRole)
          }
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x)),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit),
      hasNextPage: safePage * safeLimit < total,
      hasPreviousPage: safePage > 1
    }
  };
}

export async function createCommentOrReply(
  userId: string,
  postId: string,
  input: { content?: unknown; parentCommentId?: unknown }
) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }

  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);
  if (!settings.allowComments) {
    throw new CommunityError(403, "FORBIDDEN", "Comments are currently disabled in community settings.");
  }

  const profile = await ensureCommunityProfileForUser(userId);
  if (profile.status === "SUSPENDED" || profile.status === "DELETED") {
    throw new CommunityError(403, "FORBIDDEN", "Your community access is currently suspended.");
  }
  if (!profile.canComment) {
    throw new CommunityError(403, "FORBIDDEN", "Your commenting permissions have been restricted by moderation.");
  }

  await enforceCommunityActionRateLimit(userId, "comment", settings);

  if (typeof input.content !== "string") {
    throw new CommunityError(400, "VALIDATION_ERROR", "Comment content is required.", ["content"]);
  }
  const content = sanitizeCommunityText(input.content);
  if (content.length < 1 || content.length > 1000) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Comment must be between 1 and 1000 characters.", ["content"]);
  }
  assertTextPassesModerationRules(content, settings, "content");

  const post = await CommunityPost.findOne({ _id: postId, status: "PUBLISHED" });
  if (!post) {
    throw new CommunityError(404, "NOT_FOUND", "Post was not found.");
  }
  const { allBlocked } = await getBlockedRelations(userId);
  if (allBlocked.has(post.authorId.toString())) {
    throw new CommunityError(403, "FORBIDDEN", "Interaction unavailable because one of you has blocked the other.");
  }

  let rootParentId: mongoose.Types.ObjectId | null = null;
  let replyToCommentId: mongoose.Types.ObjectId | null = null;
  let parentAuthorId: string | null = null;

  if (typeof input.parentCommentId === "string" && input.parentCommentId.trim()) {
    const rawParentId = input.parentCommentId.trim();
    if (!mongoose.Types.ObjectId.isValid(rawParentId)) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Parent comment ID is invalid.", ["parentCommentId"]);
    }
    const parent = await CommunityComment.findOne({
      _id: rawParentId,
      postId: post._id,
      status: "VISIBLE"
    }).lean();
    if (!parent) {
      throw new CommunityError(404, "NOT_FOUND", "Parent comment was not found.");
    }
    rootParentId = parent.parentCommentId ? parent.parentCommentId : parent._id;
    replyToCommentId = parent._id;
    parentAuthorId = parent.authorId.toString();
  }

  const mentions = extractMentionsFromText(content);

  const comment = await CommunityComment.create({
    postId: post._id,
    authorId: profile.userId,
    authorProfileId: profile._id,
    parentCommentId: rootParentId,
    replyToCommentId,
    content,
    mentions,
    status: "VISIBLE"
  });

  await Promise.all([
    CommunityPost.findByIdAndUpdate(post._id, { $inc: { commentsCount: 1 } }),
    CommunityProfile.findByIdAndUpdate(post.authorProfileId, { $inc: { commentsReceivedCount: 1 } }),
    CommunityProfile.findByIdAndUpdate(profile._id, { $set: { lastActiveAt: new Date() } }),
    ...(rootParentId
      ? [CommunityComment.findByIdAndUpdate(rootParentId, { $inc: { repliesCount: 1 } })]
      : [])
  ]);

  if (rootParentId && parentAuthorId && parentAuthorId !== userId) {
    await createCommunityNotification({
      recipientId: parentAuthorId,
      actorId: userId,
      actorProfileId: profile._id.toString(),
      type: "REPLY",
      title: "New reply to your comment",
      message: `${profile.displayName} replied: "${content.slice(0, 90)}"`,
      postId: post._id.toString(),
      commentId: comment._id.toString(),
      link: `/community/posts/${post._id.toString()}`
    });
  } else if (!rootParentId && post.authorId.toString() !== userId) {
    await createCommunityNotification({
      recipientId: post.authorId.toString(),
      actorId: userId,
      actorProfileId: profile._id.toString(),
      type: "COMMENT",
      title: "New comment on your post",
      message: `${profile.displayName} commented: "${content.slice(0, 90)}"`,
      postId: post._id.toString(),
      commentId: comment._id.toString(),
      link: `/community/posts/${post._id.toString()}`
    });
  }

  if (mentions.length > 0) {
    const mentioned = await CommunityProfile.find({ username: { $in: mentions }, status: "ACTIVE" })
      .select("userId")
      .lean();
    await Promise.all(
      mentioned
        .filter((m) => m.userId.toString() !== userId && m.userId.toString() !== parentAuthorId)
        .map((m) =>
          createCommunityNotification({
            recipientId: m.userId.toString(),
            actorId: userId,
            actorProfileId: profile._id.toString(),
            type: "MENTION",
            title: "You were mentioned in a comment",
            message: `${profile.displayName} mentioned you: "${content.slice(0, 90)}"`,
            postId: post._id.toString(),
            commentId: comment._id.toString(),
            link: `/community/posts/${post._id.toString()}`
          })
        )
    );
  }

  return {
    id: comment._id.toString(),
    postId: comment.postId.toString(),
    parentCommentId: comment.parentCommentId?.toString() ?? null,
    replyToCommentId: comment.replyToCommentId?.toString() ?? null,
    content: comment.content,
    mentions: comment.mentions,
    isEdited: false,
    editedAt: null,
    repliesCount: 0,
    createdAt: comment.createdAt,
    isOwnComment: true,
    author: {
      id: profile._id.toString(),
      userId: profile.userId.toString(),
      displayName: profile.displayName,
      username: profile.username,
      avatarUrl: profile.avatarUrl ?? null,
      communityRole: profile.communityRole,
      roleBadge: roleBadgeLabel(profile.communityRole as CommunityRole)
    },
    replies: []
  };
}

export async function listPostComments(postId: string, viewerUserId?: string | null, page = 1, limit = 20) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }

  const safePage = Math.max(1, page);
  const safeLimit = Math.max(1, Math.min(50, limit));
  const { allBlocked } = await getBlockedRelations(viewerUserId);
  const blockedIds = [...allBlocked].map((id) => new mongoose.Types.ObjectId(id));
  const topFilter: Record<string, unknown> = {
    postId,
    parentCommentId: null,
    status: "VISIBLE",
    ...(blockedIds.length > 0 ? { authorId: { $nin: blockedIds } } : {})
  };

  const [topComments, total] = await Promise.all([
    CommunityComment.find(topFilter)
      .sort({ createdAt: 1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    CommunityComment.countDocuments(topFilter)
  ]);

  const topIds = topComments.map((c) => c._id);
  const replies = topIds.length > 0
    ? await CommunityComment.find({
        postId,
        parentCommentId: { $in: topIds },
        status: "VISIBLE",
        ...(blockedIds.length > 0 ? { authorId: { $nin: blockedIds } } : {})
      })
        .sort({ createdAt: 1 })
        .lean()
    : [];

  const allComments = [...topComments, ...replies];
  const profileIds = [...new Set(allComments.map((c) => c.authorProfileId.toString()))];
  const profiles = profileIds.length > 0
    ? await CommunityProfile.find({ _id: { $in: profileIds } })
        .select("userId displayName username avatarUrl communityRole")
        .lean()
    : [];
  const profileMap = new Map(profiles.map((p) => [p._id.toString(), p]));

  const formatComment = (c: any) => {
    const p = profileMap.get(c.authorProfileId.toString());
    return {
      id: c._id.toString(),
      postId: c.postId.toString(),
      parentCommentId: c.parentCommentId?.toString() ?? null,
      replyToCommentId: c.replyToCommentId?.toString() ?? null,
      content: c.content,
      mentions: c.mentions ?? [],
      isEdited: Boolean(c.isEdited),
      editedAt: c.editedAt ?? null,
      repliesCount: Number(c.repliesCount ?? 0),
      createdAt: c.createdAt,
      isOwnComment: Boolean(viewerUserId && viewerUserId === c.authorId.toString()),
      author: p
        ? {
            id: p._id.toString(),
            userId: p.userId.toString(),
            displayName: p.displayName,
            username: p.username,
            avatarUrl: p.avatarUrl ?? null,
            communityRole: p.communityRole,
            roleBadge: roleBadgeLabel(p.communityRole as CommunityRole)
          }
        : {
            id: c.authorProfileId.toString(),
            userId: c.authorId.toString(),
            displayName: "BiteWay Member",
            username: "member",
            avatarUrl: null,
            communityRole: "CUSTOMER",
            roleBadge: "Customer"
          }
    };
  };

  const repliesByParent = new Map<string, ReturnType<typeof formatComment>[]>();
  for (const r of replies) {
    const parentKey = r.parentCommentId!.toString();
    const list = repliesByParent.get(parentKey) ?? [];
    list.push(formatComment(r));
    repliesByParent.set(parentKey, list);
  }

  return {
    comments: topComments.map((c) => ({
      ...formatComment(c),
      replies: repliesByParent.get(c._id.toString()) ?? []
    })),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit),
      hasNextPage: safePage * safeLimit < total,
      hasPreviousPage: safePage > 1
    }
  };
}

export async function editOwnComment(userId: string, commentId: string, contentInput: unknown) {
  if (!mongoose.Types.ObjectId.isValid(commentId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Comment ID is invalid.", ["commentId"]);
  }
  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);

  const comment = await CommunityComment.findById(commentId);
  if (!comment || comment.status === "DELETED") {
    throw new CommunityError(404, "NOT_FOUND", "Comment was not found.");
  }
  if (comment.authorId.toString() !== userId) {
    throw new CommunityError(403, "FORBIDDEN", "You can only edit your own comments.");
  }
  if (typeof contentInput !== "string") {
    throw new CommunityError(400, "VALIDATION_ERROR", "Comment content is required.", ["content"]);
  }
  const content = sanitizeCommunityText(contentInput);
  if (content.length < 1 || content.length > 1000) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Comment must be between 1 and 1000 characters.", ["content"]);
  }
  assertTextPassesModerationRules(content, settings, "content");

  comment.content = content;
  comment.mentions = extractMentionsFromText(content);
  comment.isEdited = true;
  comment.editedAt = new Date();
  await comment.save();

  return {
    id: comment._id.toString(),
    content: comment.content,
    isEdited: true,
    editedAt: comment.editedAt
  };
}

export async function deleteOwnComment(userId: string, commentId: string) {
  if (!mongoose.Types.ObjectId.isValid(commentId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Comment ID is invalid.", ["commentId"]);
  }

  const comment = await CommunityComment.findById(commentId);
  if (!comment || comment.status === "DELETED") {
    throw new CommunityError(404, "NOT_FOUND", "Comment was not found.");
  }
  if (comment.authorId.toString() !== userId) {
    throw new CommunityError(403, "FORBIDDEN", "You can only delete your own comments.");
  }

  const now = new Date();
  let removedCount = 1;
  comment.status = "DELETED";
  comment.deletedAt = now;
  comment.deletedBy = new mongoose.Types.ObjectId(userId);
  await comment.save();

  // Soft-delete direct replies if deleting a top-level comment so counts remain consistent
  if (!comment.parentCommentId) {
    const childResult = await CommunityComment.updateMany(
      { parentCommentId: comment._id, status: "VISIBLE" },
      { $set: { status: "DELETED", deletedAt: now, deletedBy: new mongoose.Types.ObjectId(userId) } }
    );
    removedCount += childResult.modifiedCount;
  } else {
    await CommunityComment.findOneAndUpdate(
      { _id: comment.parentCommentId, repliesCount: { $gt: 0 } },
      { $inc: { repliesCount: -1 } }
    );
  }

  const post = await CommunityPost.findById(comment.postId).select("authorProfileId commentsCount").lean();
  if (post) {
    await CommunityPost.findByIdAndUpdate(post._id, {
      $set: { commentsCount: Math.max(0, Number(post.commentsCount ?? 0) - removedCount) }
    });
    const authorProfile = await CommunityProfile.findById(post.authorProfileId).select("commentsReceivedCount").lean();
    if (authorProfile) {
      await CommunityProfile.findByIdAndUpdate(authorProfile._id, {
        $set: { commentsReceivedCount: Math.max(0, Number(authorProfile.commentsReceivedCount ?? 0) - removedCount) }
      });
    }
  }

  return { id: comment._id.toString(), deleted: true };
}

export async function followCommunityUser(userId: string, targetUserIdOrProfileId: string) {
  if (!mongoose.Types.ObjectId.isValid(targetUserIdOrProfileId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Target user ID is invalid.", ["targetId"]);
  }

  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);
  if (!settings.allowFollows) {
    throw new CommunityError(403, "FORBIDDEN", "Following users is currently disabled in community settings.");
  }

  const followerProfile = await ensureCommunityProfileForUser(userId);
  if (followerProfile.status === "SUSPENDED" || followerProfile.status === "DELETED") {
    throw new CommunityError(403, "FORBIDDEN", "Your community access is currently suspended.");
  }

  const targetProfile = await CommunityProfile.findOne({
    $or: [{ userId: targetUserIdOrProfileId }, { _id: targetUserIdOrProfileId }],
    status: { $in: ["ACTIVE", "RESTRICTED"] }
  });

  if (!targetProfile) {
    throw new CommunityError(404, "NOT_FOUND", "Target community profile was not found.");
  }
  if (targetProfile.userId.toString() === userId) {
    throw new CommunityError(400, "VALIDATION_ERROR", "You cannot follow yourself.");
  }
  const { allBlocked } = await getBlockedRelations(userId);
  if (allBlocked.has(targetProfile.userId.toString())) {
    throw new CommunityError(403, "FORBIDDEN", "Follow unavailable because one of you has blocked the other.");
  }

  try {
    await CommunityFollow.create({
      followerUserId: followerProfile.userId,
      followerProfileId: followerProfile._id,
      followingUserId: targetProfile.userId,
      followingProfileId: targetProfile._id,
      createdAt: new Date()
    });
  } catch (err) {
    if (typeof err === "object" && err !== null && "code" in err && err.code === 11000) {
      return {
        following: true,
        followersCount: Number(targetProfile.followersCount ?? 0)
      };
    }
    throw err;
  }

  const [updatedTarget] = await Promise.all([
    CommunityProfile.findByIdAndUpdate(targetProfile._id, { $inc: { followersCount: 1 } }, { new: true })
      .select("followersCount")
      .lean(),
    CommunityProfile.findByIdAndUpdate(followerProfile._id, { $inc: { followingCount: 1 } })
  ]);

  await createCommunityNotification({
    recipientId: targetProfile.userId.toString(),
    actorId: userId,
    actorProfileId: followerProfile._id.toString(),
    type: "FOLLOW",
    title: "New follower",
    message: `${followerProfile.displayName} (@${followerProfile.username}) started following you.`,
    link: `/community/profile/${followerProfile.username}`
  });

  return {
    following: true,
    followersCount: Number(updatedTarget?.followersCount ?? targetProfile.followersCount + 1)
  };
}

export async function unfollowCommunityUser(userId: string, targetUserIdOrProfileId: string) {
  if (!mongoose.Types.ObjectId.isValid(targetUserIdOrProfileId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Target user ID is invalid.", ["targetId"]);
  }

  const targetProfile = await CommunityProfile.findOne({
    $or: [{ userId: targetUserIdOrProfileId }, { _id: targetUserIdOrProfileId }]
  });
  if (!targetProfile) {
    throw new CommunityError(404, "NOT_FOUND", "Target community profile was not found.");
  }

  const removed = await CommunityFollow.findOneAndDelete({
    followerUserId: userId,
    followingUserId: targetProfile.userId
  });
  if (!removed) {
    return { following: false, followersCount: Number(targetProfile.followersCount ?? 0) };
  }

  const [updatedTarget] = await Promise.all([
    CommunityProfile.findOneAndUpdate(
      { _id: targetProfile._id, followersCount: { $gt: 0 } },
      { $inc: { followersCount: -1 } },
      { new: true }
    )
      .select("followersCount")
      .lean(),
    CommunityProfile.findOneAndUpdate(
      { userId, followingCount: { $gt: 0 } },
      { $inc: { followingCount: -1 } }
    )
  ]);

  return {
    following: false,
    followersCount: Number(updatedTarget?.followersCount ?? 0)
  };
}

export async function removeOwnFollower(userId: string, followerUserIdOrProfileId: string) {
  if (!mongoose.Types.ObjectId.isValid(followerUserIdOrProfileId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Follower ID is invalid.", ["followerId"]);
  }
  const followerProfile = await CommunityProfile.findOne({
    $or: [{ userId: followerUserIdOrProfileId }, { _id: followerUserIdOrProfileId }]
  }).lean();
  if (!followerProfile) {
    throw new CommunityError(404, "NOT_FOUND", "Follower profile was not found.");
  }

  const removed = await CommunityFollow.findOneAndDelete({
    followerUserId: followerProfile.userId,
    followingUserId: userId
  });
  if (!removed) {
    throw new CommunityError(404, "NOT_FOUND", "Follow relationship was not found.");
  }

  await Promise.all([
    CommunityProfile.findOneAndUpdate(
      { userId, followersCount: { $gt: 0 } },
      { $inc: { followersCount: -1 } }
    ),
    CommunityProfile.findOneAndUpdate(
      { _id: followerProfile._id, followingCount: { $gt: 0 } },
      { $inc: { followingCount: -1 } }
    )
  ]);

  return { removed: true };
}

export async function blockCommunityUser(userId: string, targetUserIdOrProfileId: string) {
  if (!mongoose.Types.ObjectId.isValid(targetUserIdOrProfileId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Target user ID is invalid.", ["targetId"]);
  }

  const blockerProfile = await ensureCommunityProfileForUser(userId);
  const targetProfile = await CommunityProfile.findOne({
    $or: [{ userId: targetUserIdOrProfileId }, { _id: targetUserIdOrProfileId }],
    status: { $ne: "DELETED" }
  });
  if (!targetProfile) {
    throw new CommunityError(404, "NOT_FOUND", "Target community profile was not found.");
  }
  if (targetProfile.userId.toString() === userId) {
    throw new CommunityError(400, "VALIDATION_ERROR", "You cannot block yourself.");
  }

  try {
    await CommunityBlock.create({
      blockerUserId: blockerProfile.userId,
      blockerProfileId: blockerProfile._id,
      blockedUserId: targetProfile.userId,
      blockedProfileId: targetProfile._id,
      createdAt: new Date()
    });
  } catch (err) {
    if (typeof err === "object" && err !== null && "code" in err && err.code === 11000) {
      return { blocked: true, targetUserId: targetProfile.userId.toString() };
    }
    throw err;
  }

  // Remove follows in both directions and sync counts
  const [outFollow, inFollow] = await Promise.all([
    CommunityFollow.findOneAndDelete({ followerUserId: blockerProfile.userId, followingUserId: targetProfile.userId }),
    CommunityFollow.findOneAndDelete({ followerUserId: targetProfile.userId, followingUserId: blockerProfile.userId })
  ]);

  const updates: Array<Promise<unknown>> = [];
  if (outFollow) {
    updates.push(
      CommunityProfile.findOneAndUpdate({ _id: blockerProfile._id, followingCount: { $gt: 0 } }, { $inc: { followingCount: -1 } }),
      CommunityProfile.findOneAndUpdate({ _id: targetProfile._id, followersCount: { $gt: 0 } }, { $inc: { followersCount: -1 } })
    );
  }
  if (inFollow) {
    updates.push(
      CommunityProfile.findOneAndUpdate({ _id: targetProfile._id, followingCount: { $gt: 0 } }, { $inc: { followingCount: -1 } }),
      CommunityProfile.findOneAndUpdate({ _id: blockerProfile._id, followersCount: { $gt: 0 } }, { $inc: { followersCount: -1 } })
    );
  }
  await Promise.all(updates);

  return { blocked: true, targetUserId: targetProfile.userId.toString() };
}

export async function unblockCommunityUser(userId: string, targetUserIdOrProfileId: string) {
  if (!mongoose.Types.ObjectId.isValid(targetUserIdOrProfileId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Target user ID is invalid.", ["targetId"]);
  }

  const targetProfile = await CommunityProfile.findOne({
    $or: [{ userId: targetUserIdOrProfileId }, { _id: targetUserIdOrProfileId }]
  })
    .select("userId")
    .lean();
  const targetUserId = targetProfile ? targetProfile.userId.toString() : targetUserIdOrProfileId;

  await CommunityBlock.findOneAndDelete({ blockerUserId: userId, blockedUserId: targetUserId });
  return { blocked: false, targetUserId };
}

export async function listBlockedUsers(userId: string, page = 1, limit = 30) {
  const safePage = Math.max(1, page);
  const safeLimit = Math.max(1, Math.min(50, limit));
  const [blocks, total] = await Promise.all([
    CommunityBlock.find({ blockerUserId: userId })
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    CommunityBlock.countDocuments({ blockerUserId: userId })
  ]);

  const profileIds = blocks.map((b) => b.blockedProfileId);
  const profiles = profileIds.length > 0
    ? await CommunityProfile.find({ _id: { $in: profileIds }, status: { $ne: "DELETED" } }).lean()
    : [];
  const profileMap = new Map(profiles.map((p) => [p._id.toString(), p]));

  const users = await Promise.all(
    blocks.map(async (b) => {
      const p = profileMap.get(b.blockedProfileId.toString());
      if (!p) return null;
      return toPublicProfileDto(p, userId, { isFollowing: false, isBlocked: true });
    })
  );

  return {
    users: users.filter((u): u is NonNullable<typeof u> => Boolean(u)),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit),
      hasNextPage: safePage * safeLimit < total,
      hasPreviousPage: safePage > 1
    }
  };
}

export async function listFollowConnections(
  identifier: string,
  direction: "followers" | "following",
  viewerUserId?: string | null,
  page = 1,
  limit = 20
) {
  const clean = identifier.trim();
  const profileQuery = mongoose.Types.ObjectId.isValid(clean)
    ? { $or: [{ _id: clean }, { userId: clean }] }
    : { username: clean.toLowerCase() };

  const targetProfile = await CommunityProfile.findOne(profileQuery).lean();
  if (!targetProfile || targetProfile.status === "DELETED" || targetProfile.status === "SUSPENDED") {
    throw new CommunityError(404, "NOT_FOUND", "Community profile was not found.");
  }

  const safePage = Math.max(1, page);
  const safeLimit = Math.max(1, Math.min(50, limit));
  const filter = direction === "followers"
    ? { followingUserId: targetProfile.userId }
    : { followerUserId: targetProfile.userId };

  const [edges, total] = await Promise.all([
    CommunityFollow.find(filter)
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    CommunityFollow.countDocuments(filter)
  ]);

  const relatedProfileIds = edges.map((e) =>
    direction === "followers" ? e.followerProfileId : e.followingProfileId
  );
  const profiles = relatedProfileIds.length > 0
    ? await CommunityProfile.find({
        _id: { $in: relatedProfileIds },
        status: { $in: ["ACTIVE", "RESTRICTED"] }
      }).lean()
    : [];
  const profileMap = new Map(profiles.map((p) => [p._id.toString(), p]));

  let viewerFollowSet = new Set<string>();
  if (viewerUserId && profiles.length > 0) {
    const viewerFollows = await CommunityFollow.find({
      followerUserId: viewerUserId,
      followingUserId: { $in: profiles.map((p) => p.userId) }
    })
      .select("followingUserId")
      .lean();
    viewerFollowSet = new Set(viewerFollows.map((f) => f.followingUserId.toString()));
  }

  const users = await Promise.all(
    edges.map(async (e) => {
      const id = (direction === "followers" ? e.followerProfileId : e.followingProfileId).toString();
      const p = profileMap.get(id);
      if (!p) return null;
      return toPublicProfileDto(p, viewerUserId, {
        isFollowing: viewerFollowSet.has(p.userId.toString())
      });
    })
  );

  return {
    users: users.filter((u): u is NonNullable<typeof u> => Boolean(u)),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit),
      hasNextPage: safePage * safeLimit < total,
      hasPreviousPage: safePage > 1
    }
  };
}

export async function submitCommunityReport(
  userId: string,
  input: { targetType?: unknown; targetId?: unknown; category?: unknown; description?: unknown }
) {
  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);

  const reporterProfile = await ensureCommunityProfileForUser(userId);
  if (reporterProfile.status === "SUSPENDED" || reporterProfile.status === "DELETED") {
    throw new CommunityError(403, "FORBIDDEN", "Your community access is currently suspended.");
  }

  await enforceCommunityActionRateLimit(userId, "report", settings);

  if (typeof input.targetType !== "string" || !(COMMUNITY_REPORT_TARGET_TYPES as readonly string[]).includes(input.targetType)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Report targetType must be POST, COMMENT, or PROFILE.", ["targetType"]);
  }
  if (typeof input.targetId !== "string" || !mongoose.Types.ObjectId.isValid(input.targetId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Target ID is invalid.", ["targetId"]);
  }
  if (typeof input.category !== "string" || !(COMMUNITY_REPORT_CATEGORIES as readonly string[]).includes(input.category)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Invalid report category.", ["category"]);
  }
  const description = typeof input.description === "string" ? sanitizeCommunityText(input.description).slice(0, 500) : "";

  let targetUserId: mongoose.Types.ObjectId;
  if (input.targetType === "POST") {
    const post = await CommunityPost.findOne({ _id: input.targetId, status: { $ne: "DELETED" } }).select("authorId").lean();
    if (!post) throw new CommunityError(404, "NOT_FOUND", "Reported post was not found.");
    targetUserId = post.authorId;
  } else if (input.targetType === "COMMENT") {
    const comment = await CommunityComment.findOne({ _id: input.targetId, status: { $ne: "DELETED" } }).select("authorId").lean();
    if (!comment) throw new CommunityError(404, "NOT_FOUND", "Reported comment was not found.");
    targetUserId = comment.authorId;
  } else {
    const profile = await CommunityProfile.findOne({
      $or: [{ _id: input.targetId }, { userId: input.targetId }],
      status: { $ne: "DELETED" }
    })
      .select("userId")
      .lean();
    if (!profile) throw new CommunityError(404, "NOT_FOUND", "Reported profile was not found.");
    targetUserId = profile.userId;
  }

  if (targetUserId.toString() === userId) {
    throw new CommunityError(400, "VALIDATION_ERROR", "You cannot report your own content.");
  }

  const targetType = input.targetType as "POST" | "COMMENT" | "PROFILE";
  const category = input.category as "SPAM" | "HARASSMENT" | "OTHER" | "INAPPROPRIATE_CONTENT" | "FAKE_ACCOUNT" | "COPYRIGHT";
  const existingOpen = await CommunityReport.exists({
    reporterId: userId,
    targetType,
    targetId: input.targetId,
    status: { $in: ["PENDING", "UNDER_REVIEW"] as const }
  });
  if (existingOpen) {
    throw new CommunityError(409, "CONFLICT", "You have already reported this item and it is pending review.");
  }

  const created = await CommunityReport.create({
    reporterId: userId,
    targetType,
    targetId: input.targetId,
    targetUserId,
    category,
    description,
    status: "PENDING"
  });

  if (input.targetType === "POST" && settings.autoHideOnReportCount > 0) {
    const openReports = await CommunityReport.countDocuments({
      targetType: "POST",
      targetId: input.targetId,
      status: { $in: ["PENDING", "UNDER_REVIEW"] }
    });
    if (openReports >= settings.autoHideOnReportCount) {
      await CommunityPost.findByIdAndUpdate(input.targetId, {
        $set: {
          status: "HIDDEN",
          moderationReason: "Automatically hidden pending review after multiple reports."
        }
      });
    }
  }

  return {
    id: created._id.toString(),
    targetType: created.targetType,
    targetId: created.targetId.toString(),
    category: created.category,
    status: created.status,
    createdAt: created.createdAt
  };
}

export async function getCommunityDiscovery(viewerUserId?: string | null) {
  const { allBlocked } = await getBlockedRelations(viewerUserId);
  const blockedIds = [...allBlocked].map((id) => new mongoose.Types.ObjectId(id));
  const blockedAuthorFilter = blockedIds.length > 0 ? { authorId: { $nin: blockedIds } } : {};

  const [trendingHashtags, suggestedUsers, featuredRestaurantPosts, popularPosts] = await Promise.all([
    CommunityHashtag.find({ status: "ACTIVE", postsCount: { $gt: 0 } })
      .sort({ isTrendingPinned: -1, isFeatured: -1, postsCount: -1, lastUsedAt: -1 })
      .limit(10)
      .lean(),
    listSuggestedProfiles(viewerUserId, 5),
    CommunityPost.find({ status: "PUBLISHED", authorRole: "RESTAURANT_OWNER", ...blockedAuthorFilter })
      .sort({ isFeatured: -1, isPinned: -1, likesCount: -1, createdAt: -1 })
      .limit(4)
      .lean(),
    CommunityPost.find({ status: "PUBLISHED", ...blockedAuthorFilter })
      .sort({ likesCount: -1, commentsCount: -1, createdAt: -1 })
      .limit(4)
      .lean()
  ]);

  return {
    trendingHashtags: trendingHashtags.map((h) => ({
      id: h._id.toString(),
      tag: h.tag,
      postsCount: Number(h.postsCount ?? 0),
      isFeatured: Boolean(h.isFeatured),
      isTrendingPinned: Boolean(h.isTrendingPinned)
    })),
    suggestedProfiles: suggestedUsers,
    featuredRestaurantPosts: await hydratePostsForViewer(featuredRestaurantPosts, viewerUserId),
    popularPosts: await hydratePostsForViewer(popularPosts, viewerUserId)
  };
}

export async function searchCommunity(q: string, viewerUserId?: string | null) {
  const clean = q.trim();
  if (!clean) {
    return { users: [], hashtags: [], posts: [] };
  }
  const escaped = clean.replace(/^[@#]+/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) {
    return { users: [], hashtags: [], posts: [] };
  }
  const regex = new RegExp(escaped, "i");
  const { allBlocked } = await getBlockedRelations(viewerUserId);
  const blockedIds = [...allBlocked].map((id) => new mongoose.Types.ObjectId(id));

  const [profiles, hashtags, posts] = await Promise.all([
    CommunityProfile.find({
      status: { $in: ["ACTIVE", "RESTRICTED"] },
      ...(blockedIds.length > 0 ? { userId: { $nin: blockedIds } } : {}),
      $or: [{ displayName: regex }, { username: regex }, { bio: regex }]
    })
      .sort({ followersCount: -1, postsCount: -1 })
      .limit(12)
      .lean(),
    CommunityHashtag.find({
      status: "ACTIVE",
      tag: regex
    })
      .sort({ isFeatured: -1, postsCount: -1 })
      .limit(12)
      .lean(),
    CommunityPost.find({
      status: "PUBLISHED",
      ...(blockedIds.length > 0 ? { authorId: { $nin: blockedIds } } : {}),
      $or: [{ caption: regex }, { hashtags: regex }]
    })
      .sort({ isFeatured: -1, likesCount: -1, createdAt: -1 })
      .limit(12)
      .lean()
  ]);

  return {
    users: await Promise.all(profiles.map((p) => toPublicProfileDto(p, viewerUserId))),
    hashtags: hashtags.map((h) => ({
      id: h._id.toString(),
      tag: h.tag,
      postsCount: Number(h.postsCount ?? 0),
      isFeatured: Boolean(h.isFeatured)
    })),
    posts: await hydratePostsForViewer(posts, viewerUserId)
  };
}
