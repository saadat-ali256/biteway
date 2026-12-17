import mongoose from "mongoose";
import { CommunityPost } from "../models/CommunityPost";
import { CommunityProfile, type CommunityRole } from "../models/CommunityProfile";
import { CommunityImage } from "../models/CommunityImage";
import { CommunityLike } from "../models/CommunityLike";
import { CommunitySave } from "../models/CommunitySave";
import { CommunityFollow } from "../models/CommunityFollow";
import { CommunityHashtag } from "../models/CommunityHashtag";
import { Restaurant } from "../models/Restaurant";
import { CommunityError } from "../utils/communityErrors";
import { processAndStoreCommunityImage, getCommunityMediaStorage } from "../utils/communityMediaStorage";
import {
  getOrCreateCommunitySettings,
  toSettingsDto,
  assertCommunityOperational,
  assertTextPassesModerationRules,
  enforceCommunityActionRateLimit,
  sanitizeCommunityText,
  type CommunitySettingsDto
} from "./communitySettingsService";
import { ensureCommunityProfileForUser, getBlockedRelations, roleBadgeLabel } from "./communityProfileService";
import { createCommunityNotification } from "./communityNotificationService";

function canRolePost(role: CommunityRole, settings: CommunitySettingsDto): boolean {
  if (role === "SUPER_ADMIN") return true;
  if (role === "CUSTOMER") return settings.postingPermissions.customer;
  if (role === "RESTAURANT_OWNER") return settings.postingPermissions.restaurantOwner;
  if (role === "RIDER") return settings.postingPermissions.rider;
  return false;
}

export function extractMentionsFromText(text: string): string[] {
  const matches = text.matchAll(/(?:^|\s)@([a-z0-9_.-]{3,30})/gi);
  const set = new Set<string>();
  for (const m of matches) {
    set.add(m[1].toLowerCase());
  }
  return [...set].slice(0, 20);
}

export async function normalizeAndValidateHashtags(
  caption: string,
  explicitHashtags: unknown,
  settings: CommunitySettingsDto
): Promise<string[]> {
  const rawTags = new Set<string>();

  for (const match of caption.matchAll(/(?:^|\s)#([a-z0-9_]{1,50})/gi)) {
    rawTags.add(match[1].toLowerCase());
  }

  if (Array.isArray(explicitHashtags)) {
    for (const item of explicitHashtags) {
      if (typeof item === "string") {
        const cleaned = item.trim().replace(/^#+/, "").toLowerCase();
        if (cleaned) {
          if (!/^[a-z0-9_]{1,50}$/.test(cleaned)) {
            throw new CommunityError(
              400,
              "VALIDATION_ERROR",
              `Hashtag "#${cleaned}" can only contain letters, numbers, and underscores (max 50 chars).`,
              ["hashtags"]
            );
          }
          rawTags.add(cleaned);
        }
      }
    }
  } else if (typeof explicitHashtags === "string" && explicitHashtags.trim()) {
    for (const part of explicitHashtags.split(/[\s,]+/)) {
      const cleaned = part.trim().replace(/^#+/, "").toLowerCase();
      if (cleaned) {
        if (!/^[a-z0-9_]{1,50}$/.test(cleaned)) {
          throw new CommunityError(
            400,
            "VALIDATION_ERROR",
            `Hashtag "#${cleaned}" can only contain letters, numbers, and underscores.`,
            ["hashtags"]
          );
        }
        rawTags.add(cleaned);
      }
    }
  }

  const blockedSet = new Set(settings.blockedHashtags.map((t) => t.trim().replace(/^#+/, "").toLowerCase()));
  const resolved = new Set<string>();

  for (const tag of rawTags) {
    if (blockedSet.has(tag)) {
      throw new CommunityError(400, "VALIDATION_ERROR", `Hashtag #${tag} is restricted by community rules.`, ["hashtags"]);
    }
    assertTextPassesModerationRules(tag, settings, "hashtags");

    // Resolve merged or removed hashtags
    const existing = await CommunityHashtag.findOne({ tag }).select("status mergedInto").lean();
    if (existing?.status === "REMOVED") {
      throw new CommunityError(400, "VALIDATION_ERROR", `Hashtag #${tag} is not permitted.`, ["hashtags"]);
    }
    const finalTag = existing?.mergedInto ? existing.mergedInto : tag;
    if (blockedSet.has(finalTag)) {
      throw new CommunityError(400, "VALIDATION_ERROR", `Hashtag #${finalTag} is restricted.`, ["hashtags"]);
    }
    resolved.add(finalTag);
  }

  const list = [...resolved];
  if (list.length > settings.maxHashtagsPerPost) {
    throw new CommunityError(
      400,
      "VALIDATION_ERROR",
      `You can use up to ${settings.maxHashtagsPerPost} hashtags per post.`,
      ["hashtags"]
    );
  }
  return list;
}

export async function adjustHashtagCounts(tagsToIncrement: string[], tagsToDecrement: string[]): Promise<void> {
  const now = new Date();
  await Promise.all([
    ...tagsToIncrement.map((tag) =>
      CommunityHashtag.findOneAndUpdate(
        { tag },
        {
          $inc: { postsCount: 1 },
          $set: { lastUsedAt: now },
          $setOnInsert: { status: "ACTIVE" }
        },
        { upsert: true }
      )
    ),
    ...tagsToDecrement.map((tag) =>
      CommunityHashtag.findOneAndUpdate(
        { tag, postsCount: { $gt: 0 } },
        { $inc: { postsCount: -1 } }
      )
    )
  ]);
}

export async function hydratePostsForViewer(posts: any[], viewerUserId?: string | null) {
  if (posts.length === 0) return [];

  const profileIds = [...new Set(posts.map((p) => p.authorProfileId.toString()))];
  const restaurantIds = [
    ...new Set(
      posts
        .map((p) => p.taggedRestaurantId?.toString())
        .filter((id): id is string => Boolean(id))
    )
  ];
  const postIds = posts.map((p) => p._id);

  const [profiles, restaurants, viewerLikes, viewerSaves, viewerFollows] = await Promise.all([
    CommunityProfile.find({ _id: { $in: profileIds } })
      .select("userId communityRole displayName username avatarUrl linkedRestaurantId status")
      .lean(),
    restaurantIds.length > 0
      ? Restaurant.find({ _id: { $in: restaurantIds }, status: { $in: ["APPROVED", "ACTIVE"] } })
          .select("name cuisineCategory address")
          .lean()
      : Promise.resolve([]),
    viewerUserId && mongoose.Types.ObjectId.isValid(viewerUserId)
      ? CommunityLike.find({ postId: { $in: postIds }, userId: viewerUserId }).select("postId").lean()
      : Promise.resolve([]),
    viewerUserId && mongoose.Types.ObjectId.isValid(viewerUserId)
      ? CommunitySave.find({ postId: { $in: postIds }, userId: viewerUserId }).select("postId").lean()
      : Promise.resolve([]),
    viewerUserId && mongoose.Types.ObjectId.isValid(viewerUserId)
      ? CommunityFollow.find({
          followerUserId: viewerUserId,
          followingUserId: { $in: posts.map((p) => p.authorId) }
        })
          .select("followingUserId")
          .lean()
      : Promise.resolve([])
  ]);

  const profileMap = new Map(profiles.map((p) => [p._id.toString(), p]));
  const restaurantMap = new Map(restaurants.map((r) => [r._id.toString(), r]));
  const likedSet = new Set(viewerLikes.map((l) => l.postId.toString()));
  const savedSet = new Set(viewerSaves.map((s) => s.postId.toString()));
  const followingSet = new Set(viewerFollows.map((f) => f.followingUserId.toString()));

  // Also hydrate linked restaurant names for restaurant owner authors
  const linkedRestaurantIds = [
    ...new Set(
      profiles
        .map((p) => p.linkedRestaurantId?.toString())
        .filter((id): id is string => typeof id === "string" && !restaurantMap.has(id))
    )
  ];
  if (linkedRestaurantIds.length > 0) {
    const extraRestaurants = await Restaurant.find({
      _id: { $in: linkedRestaurantIds },
      status: { $in: ["APPROVED", "ACTIVE"] }
    })
      .select("name cuisineCategory address")
      .lean();
    for (const r of extraRestaurants) {
      restaurantMap.set(r._id.toString(), r);
    }
  }

  return posts.map((post) => {
    const authorProfile = profileMap.get(post.authorProfileId.toString());
    const taggedRestaurant = post.taggedRestaurantId
      ? restaurantMap.get(post.taggedRestaurantId.toString())
      : null;
    const linkedRestIdStr = authorProfile?.linkedRestaurantId?.toString();
    const authorRestaurant = linkedRestIdStr
      ? restaurantMap.get(linkedRestIdStr)
      : null;

    return {
      id: post._id.toString(),
      author: authorProfile
        ? {
            id: authorProfile._id.toString(),
            userId: authorProfile.userId.toString(),
            communityRole: authorProfile.communityRole,
            roleBadge: roleBadgeLabel(authorProfile.communityRole as CommunityRole),
            displayName: authorProfile.displayName,
            username: authorProfile.username,
            avatarUrl: authorProfile.avatarUrl ?? null,
            linkedRestaurant: authorRestaurant
              ? { id: authorRestaurant._id.toString(), name: authorRestaurant.name }
              : null
          }
        : {
            id: post.authorProfileId.toString(),
            userId: post.authorId.toString(),
            communityRole: post.authorRole,
            roleBadge: roleBadgeLabel(post.authorRole as CommunityRole),
            displayName: "BiteWay Member",
            username: "member",
            avatarUrl: null,
            linkedRestaurant: null
          },
      caption: post.caption ?? "",
      hashtags: post.hashtags ?? [],
      mentions: post.mentions ?? [],
      taggedRestaurant: taggedRestaurant
        ? {
            id: taggedRestaurant._id.toString(),
            name: taggedRestaurant.name,
            cuisineCategory: taggedRestaurant.cuisineCategory ?? null
          }
        : null,
      images: (post.images ?? [])
        .slice()
        .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0))
        .map((img: any) => ({
          imageId: img.imageId.toString(),
          url: img.url,
          thumbnailUrl: img.thumbnailUrl,
          width: img.width ?? 0,
          height: img.height ?? 0,
          order: img.order ?? 0
        })),
      status: post.status,
      isPinned: Boolean(post.isPinned),
      isFeatured: Boolean(post.isFeatured),
      likesCount: Number(post.likesCount ?? 0),
      commentsCount: Number(post.commentsCount ?? 0),
      sharesCount: Number(post.sharesCount ?? 0),
      isLiked: likedSet.has(post._id.toString()),
      isSaved: savedSet.has(post._id.toString()),
      isFollowingAuthor: followingSet.has(post.authorId.toString()),
      isOwnPost: Boolean(viewerUserId && viewerUserId === post.authorId.toString()),
      createdAt: post.createdAt,
      updatedAt: post.updatedAt
    };
  });
}

export async function uploadCommunityPostImage(
  userId: string,
  file: { buffer: Buffer; mimetype?: string; originalname: string }
) {
  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);

  const profile = await ensureCommunityProfileForUser(userId);
  if (profile.status === "SUSPENDED" || profile.status === "DELETED") {
    throw new CommunityError(403, "FORBIDDEN", "Your community access is currently suspended.");
  }
  if (!profile.canPost) {
    throw new CommunityError(403, "FORBIDDEN", "Your posting permissions have been restricted by moderation.");
  }
  if (!canRolePost(profile.communityRole as CommunityRole, settings)) {
    throw new CommunityError(403, "FORBIDDEN", "Posting is currently disabled for your account role.");
  }

  const stored = await processAndStoreCommunityImage({
    buffer: file.buffer,
    declaredMimeType: file.mimetype,
    originalName: file.originalname,
    kind: "POST",
    maxSizeBytes: settings.maxImageSizeMb * 1024 * 1024,
    allowedFormats: settings.allowedImageFormats
  });

  const imageDoc = await CommunityImage.create({
    ownerId: profile.userId,
    profileId: profile._id,
    postId: null,
    kind: "POST",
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

  return {
    imageId: imageDoc._id.toString(),
    url: `/api/community/media/${stored.storageKey}`,
    thumbnailUrl: `/api/community/media/${stored.thumbnailKey}`,
    width: stored.width,
    height: stored.height,
    mimeType: stored.mimeType,
    sizeBytes: stored.sizeBytes,
    originalName: stored.originalName
  };
}

export async function createCommunityPost(
  userId: string,
  input: {
    caption?: unknown;
    hashtags?: unknown;
    imageIds?: unknown;
    taggedRestaurantId?: unknown;
  }
) {
  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);

  const profile = await ensureCommunityProfileForUser(userId);
  if (profile.status === "SUSPENDED" || profile.status === "DELETED") {
    throw new CommunityError(403, "FORBIDDEN", "Your community access is currently suspended.");
  }
  if (!profile.canPost) {
    throw new CommunityError(403, "FORBIDDEN", "Your posting permissions have been restricted by moderation.");
  }
  if (!canRolePost(profile.communityRole as CommunityRole, settings)) {
    throw new CommunityError(403, "FORBIDDEN", "Posting is currently disabled for your account role.");
  }

  await enforceCommunityActionRateLimit(userId, "post", settings);

  const captionRaw = typeof input.caption === "string" ? input.caption : "";
  const caption = sanitizeCommunityText(captionRaw);
  if (caption.length > settings.maxCaptionLength) {
    throw new CommunityError(
      400,
      "VALIDATION_ERROR",
      `Caption cannot exceed ${settings.maxCaptionLength} characters.`,
      ["caption"]
    );
  }
  assertTextPassesModerationRules(caption, settings, "caption");

  const imageIdList = Array.isArray(input.imageIds)
    ? input.imageIds.filter((id): id is string => typeof id === "string" && mongoose.Types.ObjectId.isValid(id))
    : [];
  const uniqueImageIds = [...new Set(imageIdList)];

  if (uniqueImageIds.length > settings.maxImagesPerPost) {
    throw new CommunityError(
      400,
      "VALIDATION_ERROR",
      `You can attach up to ${settings.maxImagesPerPost} images per post.`,
      ["imageIds"]
    );
  }
  if (uniqueImageIds.length === 0 && caption.length === 0) {
    throw new CommunityError(
      400,
      "VALIDATION_ERROR",
      "Add a caption or at least one food photo before publishing.",
      ["caption", "imageIds"]
    );
  }

  let postImages: Array<{
    imageId: mongoose.Types.ObjectId;
    url: string;
    thumbnailUrl: string;
    width: number;
    height: number;
    order: number;
  }> = [];

  if (uniqueImageIds.length > 0) {
    const ownedImages = await CommunityImage.find({
      _id: { $in: uniqueImageIds },
      ownerId: userId,
      kind: "POST",
      status: "ACTIVE",
      postId: null
    }).lean();
    const byId = new Map(ownedImages.map((img) => [img._id.toString(), img]));
    if (ownedImages.length !== uniqueImageIds.length) {
      throw new CommunityError(400, "VALIDATION_ERROR", "One or more selected images are invalid or already used.", ["imageIds"]);
    }
    postImages = uniqueImageIds.map((id, index) => {
      const img = byId.get(id)!;
      return {
        imageId: img._id,
        url: `/api/community/media/${img.storageKey}`,
        thumbnailUrl: `/api/community/media/${img.thumbnailKey || img.storageKey}`,
        width: img.width ?? 0,
        height: img.height ?? 0,
        order: index
      };
    });
  }

  let taggedRestaurantId: mongoose.Types.ObjectId | null = null;
  if (typeof input.taggedRestaurantId === "string" && input.taggedRestaurantId.trim()) {
    const cleanRestId = input.taggedRestaurantId.trim();
    if (!mongoose.Types.ObjectId.isValid(cleanRestId)) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Tagged restaurant ID is invalid.", ["taggedRestaurantId"]);
    }
    const rest = await Restaurant.findOne({
      _id: cleanRestId,
      status: { $in: ["APPROVED", "ACTIVE"] }
    })
      .select("_id")
      .lean();
    if (!rest) {
      throw new CommunityError(404, "NOT_FOUND", "Tagged restaurant is not available.", ["taggedRestaurantId"]);
    }
    taggedRestaurantId = rest._id;
  }

  const hashtags = await normalizeAndValidateHashtags(caption, input.hashtags, settings);
  const mentions = extractMentionsFromText(caption);

  const created = await CommunityPost.create({
    authorId: profile.userId,
    authorProfileId: profile._id,
    authorRole: profile.communityRole,
    caption,
    hashtags,
    mentions,
    taggedRestaurantId,
    images: postImages,
    status: "PUBLISHED"
  });

  if (uniqueImageIds.length > 0) {
    await CommunityImage.updateMany(
      { _id: { $in: uniqueImageIds } },
      { $set: { postId: created._id } }
    );
  }

  await CommunityProfile.findByIdAndUpdate(profile._id, {
    $inc: { postsCount: 1 },
    $set: { lastActiveAt: new Date() }
  });

  await adjustHashtagCounts(hashtags, []);

  // Notify mentioned users
  if (mentions.length > 0) {
    const mentionedProfiles = await CommunityProfile.find({
      username: { $in: mentions },
      status: "ACTIVE"
    })
      .select("userId")
      .lean();
    await Promise.all(
      mentionedProfiles.map((mp) =>
        createCommunityNotification({
          recipientId: mp.userId.toString(),
          actorId: userId,
          actorProfileId: profile._id.toString(),
          type: "MENTION",
          title: "You were mentioned in a post",
          message: `${profile.displayName} (@${profile.username}) mentioned you in a food post.`,
          postId: created._id.toString(),
          link: `/community/posts/${created._id.toString()}`
        })
      )
    );
  }

  const [hydrated] = await hydratePostsForViewer([created.toObject()], userId);
  return hydrated;
}

export async function updateOwnCommunityPost(
  userId: string,
  postId: string,
  input: {
    caption?: unknown;
    hashtags?: unknown;
    taggedRestaurantId?: unknown;
    imageIds?: unknown;
  }
) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }

  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);

  const post = await CommunityPost.findById(postId);
  if (!post || post.status === "DELETED") {
    throw new CommunityError(404, "NOT_FOUND", "Post was not found.");
  }
  if (post.authorId.toString() !== userId) {
    throw new CommunityError(403, "FORBIDDEN", "You can only edit your own posts.");
  }

  const profile = await ensureCommunityProfileForUser(userId);
  if (profile.status === "SUSPENDED" || profile.status === "DELETED") {
    throw new CommunityError(403, "FORBIDDEN", "Your community access is currently suspended.");
  }

  let nextCaption = post.caption;
  if (input.caption !== undefined) {
    if (typeof input.caption !== "string") {
      throw new CommunityError(400, "VALIDATION_ERROR", "Caption must be text.", ["caption"]);
    }
    nextCaption = sanitizeCommunityText(input.caption);
    if (nextCaption.length > settings.maxCaptionLength) {
      throw new CommunityError(400, "VALIDATION_ERROR", `Caption cannot exceed ${settings.maxCaptionLength} characters.`, ["caption"]);
    }
    assertTextPassesModerationRules(nextCaption, settings, "caption");
  }

  let nextImages = post.images;
  const removedImageIds: string[] = [];
  if (input.imageIds !== undefined) {
    if (!Array.isArray(input.imageIds)) {
      throw new CommunityError(400, "VALIDATION_ERROR", "imageIds must be an array.", ["imageIds"]);
    }
    const requestedIds = [...new Set(
      input.imageIds.filter((id): id is string => typeof id === "string" && mongoose.Types.ObjectId.isValid(id))
    )];
    if (requestedIds.length > settings.maxImagesPerPost) {
      throw new CommunityError(400, "VALIDATION_ERROR", `You can attach up to ${settings.maxImagesPerPost} images per post.`, ["imageIds"]);
    }

    const existingMap = new Map(post.images.map((img) => [img.imageId.toString(), img]));
    const newIds = requestedIds.filter((id) => !existingMap.has(id));
    let newOwnedMap = new Map<string, any>();
    if (newIds.length > 0) {
      const ownedNew = await CommunityImage.find({
        _id: { $in: newIds },
        ownerId: userId,
        kind: "POST",
        status: "ACTIVE",
        postId: null
      }).lean();
      if (ownedNew.length !== newIds.length) {
        throw new CommunityError(400, "VALIDATION_ERROR", "One or more added images are invalid.", ["imageIds"]);
      }
      newOwnedMap = new Map(ownedNew.map((img) => [img._id.toString(), img]));
      await CommunityImage.updateMany({ _id: { $in: newIds } }, { $set: { postId: post._id } });
    }

    for (const prev of post.images) {
      if (!requestedIds.includes(prev.imageId.toString())) {
        removedImageIds.push(prev.imageId.toString());
      }
    }

    nextImages = requestedIds.map((id, idx) => {
      const existing = existingMap.get(id);
      if (existing) {
        return {
          imageId: existing.imageId,
          url: existing.url,
          thumbnailUrl: existing.thumbnailUrl,
          width: existing.width ?? 0,
          height: existing.height ?? 0,
          order: idx
        };
      }
      const img = newOwnedMap.get(id)!;
      return {
        imageId: img._id,
        url: `/api/community/media/${img.storageKey}`,
        thumbnailUrl: `/api/community/media/${img.thumbnailKey || img.storageKey}`,
        width: img.width ?? 0,
        height: img.height ?? 0,
        order: idx
      };
    }) as any;
  }

  if (nextCaption.length === 0 && nextImages.length === 0) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post must keep either a caption or at least one image.", ["caption"]);
  }

  let nextTaggedRestaurantId = post.taggedRestaurantId;
  if (input.taggedRestaurantId !== undefined) {
    if (input.taggedRestaurantId === null || input.taggedRestaurantId === "") {
      nextTaggedRestaurantId = null;
    } else if (typeof input.taggedRestaurantId === "string" && mongoose.Types.ObjectId.isValid(input.taggedRestaurantId)) {
      const rest = await Restaurant.findOne({
        _id: input.taggedRestaurantId,
        status: { $in: ["APPROVED", "ACTIVE"] }
      })
        .select("_id")
        .lean();
      if (!rest) {
        throw new CommunityError(404, "NOT_FOUND", "Tagged restaurant is not available.", ["taggedRestaurantId"]);
      }
      nextTaggedRestaurantId = rest._id;
    } else {
      throw new CommunityError(400, "VALIDATION_ERROR", "Tagged restaurant ID is invalid.", ["taggedRestaurantId"]);
    }
  }

  const prevTags = new Set<string>(post.hashtags ?? []);
  const nextTagsList =
    input.hashtags !== undefined || input.caption !== undefined
      ? await normalizeAndValidateHashtags(
          nextCaption,
          input.hashtags !== undefined ? input.hashtags : post.hashtags,
          settings
        )
      : post.hashtags ?? [];
  const nextTagsSet = new Set<string>(nextTagsList);

  const toAdd = nextTagsList.filter((t) => !prevTags.has(t));
  const toRemove = [...prevTags].filter((t) => !nextTagsSet.has(t));

  post.caption = nextCaption;
  post.hashtags = nextTagsList;
  post.mentions = extractMentionsFromText(nextCaption);
  post.taggedRestaurantId = nextTaggedRestaurantId;
  post.images = nextImages;
  await post.save();

  await adjustHashtagCounts(toAdd, toRemove);

  if (removedImageIds.length > 0) {
    const removedDocs = await CommunityImage.find({ _id: { $in: removedImageIds }, ownerId: userId }).lean();
    await CommunityImage.updateMany(
      { _id: { $in: removedImageIds }, ownerId: userId },
      { $set: { status: "DELETED", postId: null } }
    );
    const storage = getCommunityMediaStorage();
    for (const doc of removedDocs) {
      await storage.deleteObject(doc.storageKey).catch(() => undefined);
      if (doc.thumbnailKey) await storage.deleteObject(doc.thumbnailKey).catch(() => undefined);
    }
  }

  const [hydrated] = await hydratePostsForViewer([post.toObject()], userId);
  return hydrated;
}

export async function deleteOwnCommunityPost(userId: string, postId: string) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }

  const post = await CommunityPost.findById(postId);
  if (!post || post.status === "DELETED") {
    throw new CommunityError(404, "NOT_FOUND", "Post was not found.");
  }
  if (post.authorId.toString() !== userId) {
    throw new CommunityError(403, "FORBIDDEN", "You can only delete your own posts.");
  }

  post.status = "DELETED";
  post.deletedAt = new Date();
  post.deletedBy = new mongoose.Types.ObjectId(userId);
  await post.save();

  await Promise.all([
    CommunityProfile.findOneAndUpdate(
      { _id: post.authorProfileId, postsCount: { $gt: 0 } },
      { $inc: { postsCount: -1 } }
    ),
    adjustHashtagCounts([], post.hashtags ?? [])
  ]);

  return { id: post._id.toString(), deleted: true };
}

export async function getCommunityFeed(query: {
  tab?: string;
  page?: number;
  limit?: number;
  hashtag?: string;
  restaurantId?: string;
  search?: string;
  role?: string;
  viewerUserId?: string | null;
}) {
  const settings = toSettingsDto(await getOrCreateCommunitySettings());

  if (!query.viewerUserId && !settings.publicFeedVisible) {
    throw new CommunityError(403, "FORBIDDEN", "Public community feed is currently restricted to signed-in members.");
  }

  const page = Math.max(1, Math.min(1000, query.page || 1));
  const limit = Math.max(1, Math.min(30, query.limit || 12));
  const tab = query.tab || "for-you";

  const [{ allBlocked }, activeProfiles] = await Promise.all([
    getBlockedRelations(query.viewerUserId),
    CommunityProfile.find({
      status: { $in: ["ACTIVE", "RESTRICTED"] }
    })
      .select("_id")
      .lean()
  ]);
  const activeProfileIds = activeProfiles.map((p) => p._id);
  const blockedAuthorIds = [...allBlocked].map((id) => new mongoose.Types.ObjectId(id));

  const filter: Record<string, unknown> = {
    status: "PUBLISHED",
    authorProfileId: { $in: activeProfileIds },
    ...(blockedAuthorIds.length > 0 ? { authorId: { $nin: blockedAuthorIds } } : {})
  };

  if (query.hashtag) {
    const cleanTag = query.hashtag.trim().replace(/^#+/, "").toLowerCase();
    const tagRecord = await CommunityHashtag.findOne({ tag: cleanTag }).select("status mergedInto").lean();
    if (tagRecord?.status === "REMOVED" || tagRecord?.status === "HIDDEN") {
      return {
        posts: [],
        pagination: { page, limit, total: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false },
        maintenanceMode: settings.maintenanceMode,
        maintenanceMessage: settings.maintenanceMode ? settings.maintenanceMessage : ""
      };
    }
    filter.hashtags = tagRecord?.mergedInto || cleanTag;
  }

  if (query.restaurantId && mongoose.Types.ObjectId.isValid(query.restaurantId)) {
    filter.taggedRestaurantId = new mongoose.Types.ObjectId(query.restaurantId);
  }

  if (query.role && ["CUSTOMER", "RESTAURANT_OWNER", "RIDER"].includes(query.role)) {
    filter.authorRole = query.role;
  }

  if (query.search && query.search.trim()) {
    const escaped = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "i");
    const matchingProfiles = await CommunityProfile.find({
      status: { $in: ["ACTIVE", "RESTRICTED"] },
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

  if (tab === "following") {
    if (!query.viewerUserId) {
      throw new CommunityError(401, "FORBIDDEN", "Sign in to view your Following feed.");
    }
    const following = await CommunityFollow.find({ followerUserId: query.viewerUserId })
      .select("followingUserId")
      .lean();
    const followingIds = following
      .map((f) => f.followingUserId)
      .filter((id) => !allBlocked.has(id.toString()));
    if (followingIds.length === 0) {
      return {
        posts: [],
        pagination: { page, limit, total: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false },
        maintenanceMode: settings.maintenanceMode,
        maintenanceMessage: settings.maintenanceMode ? settings.maintenanceMessage : ""
      };
    }
    filter.authorId = { $in: followingIds };
  }

  const total = await CommunityPost.countDocuments(filter);
  let posts: any[] = [];

  if (tab === "trending") {
    posts = await CommunityPost.find(filter)
      .sort({ isPinned: -1, sharesCount: -1, likesCount: -1, commentsCount: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
  } else if (tab === "popular") {
    posts = await CommunityPost.find(filter)
      .sort({ isPinned: -1, likesCount: -1, commentsCount: -1, sharesCount: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
  } else if (tab === "for-you") {
    posts = await CommunityPost.find(filter)
      .sort({ isPinned: -1, isFeatured: -1, likesCount: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
  } else {
    posts = await CommunityPost.find(filter)
      .sort({ isPinned: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
  }

  const hydrated = await hydratePostsForViewer(posts, query.viewerUserId);
  return {
    posts: hydrated,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1
    },
    maintenanceMode: settings.maintenanceMode,
    maintenanceMessage: settings.maintenanceMode ? settings.maintenanceMessage : ""
  };
}

export async function getPublicPostById(postId: string, viewerUserId?: string | null) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }
  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  if (!viewerUserId && !settings.publicFeedVisible) {
    throw new CommunityError(403, "FORBIDDEN", "Sign in to view community posts.");
  }

  const post = await CommunityPost.findOne({ _id: postId, status: "PUBLISHED" }).lean();
  if (!post) {
    throw new CommunityError(404, "NOT_FOUND", "Post was not found.");
  }

  const [{ allBlocked }, authorProfile] = await Promise.all([
    getBlockedRelations(viewerUserId),
    CommunityProfile.findById(post.authorProfileId).select("status").lean()
  ]);
  if (allBlocked.has(post.authorId.toString())) {
    throw new CommunityError(404, "NOT_FOUND", "Post was not found.");
  }
  if (!authorProfile || authorProfile.status === "SUSPENDED" || authorProfile.status === "DELETED") {
    throw new CommunityError(404, "NOT_FOUND", "Post was not found.");
  }

  const [hydrated] = await hydratePostsForViewer([post], viewerUserId);
  return hydrated;
}

export async function recordPostShare(postId: string) {
  if (!mongoose.Types.ObjectId.isValid(postId)) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Post ID is invalid.", ["postId"]);
  }
  const post = await CommunityPost.findOneAndUpdate(
    { _id: postId, status: "PUBLISHED" },
    { $inc: { sharesCount: 1 } },
    { new: true }
  )
    .select("sharesCount")
    .lean();
  if (!post) {
    throw new CommunityError(404, "NOT_FOUND", "Post was not found.");
  }
  return {
    postId,
    sharesCount: Number(post.sharesCount ?? 0),
    sharePath: `/community/posts/${postId}`
  };
}

export async function listProfilePosts(
  identifier: string,
  viewerUserId?: string | null,
  page = 1,
  limit = 12
) {
  const clean = identifier.trim();
  const profileQuery = mongoose.Types.ObjectId.isValid(clean)
    ? { $or: [{ _id: clean }, { userId: clean }] }
    : { username: clean.toLowerCase() };
  const profile = await CommunityProfile.findOne(profileQuery).select("_id userId status").lean();
  if (!profile || profile.status === "DELETED" || profile.status === "SUSPENDED") {
    throw new CommunityError(404, "NOT_FOUND", "Community profile was not found.");
  }

  const { allBlocked } = await getBlockedRelations(viewerUserId);
  const safePage = Math.max(1, page);
  const safeLimit = Math.max(1, Math.min(30, limit));
  if (allBlocked.has(profile.userId.toString())) {
    return {
      posts: [],
      pagination: {
        page: safePage,
        limit: safeLimit,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false
      }
    };
  }

  const filter = { authorProfileId: profile._id, status: "PUBLISHED" as const };
  const [posts, total] = await Promise.all([
    CommunityPost.find(filter)
      .sort({ isPinned: -1, createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    CommunityPost.countDocuments(filter)
  ]);

  return {
    posts: await hydratePostsForViewer(posts, viewerUserId),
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

export async function listMyLikedPosts(userId: string, page = 1, limit = 12) {
  const safePage = Math.max(1, page);
  const safeLimit = Math.max(1, Math.min(30, limit));

  const [{ allBlocked }, likes, total] = await Promise.all([
    getBlockedRelations(userId),
    CommunityLike.find({ userId })
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    CommunityLike.countDocuments({ userId })
  ]);

  const postIds = likes.map((l) => l.postId);
  const blockedIds = [...allBlocked].map((id) => new mongoose.Types.ObjectId(id));
  const posts = postIds.length > 0
    ? await CommunityPost.find({
        _id: { $in: postIds },
        status: "PUBLISHED",
        ...(blockedIds.length > 0 ? { authorId: { $nin: blockedIds } } : {})
      }).lean()
    : [];
  const byId = new Map(posts.map((p) => [p._id.toString(), p]));
  const ordered = postIds.map((id) => byId.get(id.toString())).filter((p): p is NonNullable<typeof p> => Boolean(p));

  return {
    posts: await hydratePostsForViewer(ordered, userId),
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

export async function listMySavedPosts(userId: string, page = 1, limit = 12) {
  const safePage = Math.max(1, page);
  const safeLimit = Math.max(1, Math.min(30, limit));

  const [{ allBlocked }, saves, total] = await Promise.all([
    getBlockedRelations(userId),
    CommunitySave.find({ userId })
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    CommunitySave.countDocuments({ userId })
  ]);

  const postIds = saves.map((s) => s.postId);
  const blockedIds = [...allBlocked].map((id) => new mongoose.Types.ObjectId(id));
  const posts = postIds.length > 0
    ? await CommunityPost.find({
        _id: { $in: postIds },
        status: "PUBLISHED",
        ...(blockedIds.length > 0 ? { authorId: { $nin: blockedIds } } : {})
      }).lean()
    : [];
  const byId = new Map(posts.map((p) => [p._id.toString(), p]));
  const ordered = postIds.map((id) => byId.get(id.toString())).filter((p): p is NonNullable<typeof p> => Boolean(p));

  return {
    posts: await hydratePostsForViewer(ordered, userId),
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
