import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { CommunityProfile, type CommunityRole } from "../models/CommunityProfile";
import { CommunityImage } from "../models/CommunityImage";
import { CommunityFollow } from "../models/CommunityFollow";
import { CommunityBlock } from "../models/CommunityBlock";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { CommunityError } from "../utils/communityErrors";
import { processAndStoreCommunityImage, getCommunityMediaStorage } from "../utils/communityMediaStorage";
import { getOrCreateCommunitySettings, toSettingsDto, sanitizeCommunityText, assertTextPassesModerationRules, assertCommunityOperational } from "./communitySettingsService";
import type { UserRole } from "../types/auth";

export function mapUserRoleToCommunityRole(role: UserRole | string): CommunityRole {
  if (role === "RESTAURANT" || role === "RESTAURANT_OWNER") return "RESTAURANT_OWNER";
  if (role === "RIDER") return "RIDER";
  if (role === "SUPER_ADMIN") return "SUPER_ADMIN";
  return "CUSTOMER";
}

export function roleBadgeLabel(role: CommunityRole): string {
  if (role === "RESTAURANT_OWNER") return "Restaurant";
  if (role === "RIDER") return "Rider";
  if (role === "SUPER_ADMIN") return "Admin";
  return "Customer";
}

function buildBaseUsername(name: string, role: CommunityRole): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 18);
  const prefix = slug.length >= 3 ? slug : role === "RIDER" ? "rider" : role === "RESTAURANT_OWNER" ? "kitchen" : "foodie";
  return prefix;
}

async function generateUniqueUsername(name: string, role: CommunityRole): Promise<string> {
  const base = buildBaseUsername(name, role);
  if (!(await CommunityProfile.exists({ username: base }))) {
    return base;
  }
  for (let i = 0; i < 8; i++) {
    const suffix = randomBytes(2).toString("hex");
    const candidate = `${base.slice(0, 24)}_${suffix}`;
    if (!(await CommunityProfile.exists({ username: candidate }))) {
      return candidate;
    }
  }
  return `${base.slice(0, 18)}_${randomBytes(4).toString("hex")}`;
}

export async function ensureCommunityProfileForUser(userId: string) {
  const existing = await CommunityProfile.findOne({ userId });
  if (existing) {
    // Sync linked restaurant for restaurant owners if missing or changed
    if (existing.communityRole === "RESTAURANT_OWNER") {
      const restaurant = await Restaurant.findOne({
        ownerId: existing.userId,
        status: { $in: ["APPROVED", "ACTIVE"] }
      })
        .select("_id")
        .lean();
      const restaurantIdStr = restaurant?._id?.toString() ?? null;
      const currentStr = existing.linkedRestaurantId?.toString() ?? null;
      if (restaurantIdStr !== currentStr) {
        existing.linkedRestaurantId = restaurant?._id ?? null;
        await existing.save();
      }
    }
    return existing;
  }

  const user = await User.findById(userId).select("name role status emailVerified").lean();
  if (!user) {
    throw new CommunityError(404, "NOT_FOUND", "User account was not found.");
  }

  const communityRole = mapUserRoleToCommunityRole(user.role);
  const displayName = (user.name?.trim() || "BiteWay Member").slice(0, 60);
  const username = await generateUniqueUsername(displayName, communityRole);

  let linkedRestaurantId: mongoose.Types.ObjectId | null = null;
  if (communityRole === "RESTAURANT_OWNER") {
    const restaurant = await Restaurant.findOne({
      ownerId: user._id,
      status: { $in: ["APPROVED", "ACTIVE"] }
    })
      .select("_id")
      .lean();
    linkedRestaurantId = restaurant?._id ?? null;
  }

  try {
    return await CommunityProfile.create({
      userId: user._id,
      communityRole,
      displayName: displayName.length >= 2 ? displayName : "BiteWay Member",
      username,
      linkedRestaurantId
    });
  } catch (err) {
    if (typeof err === "object" && err !== null && "code" in err && err.code === 11000) {
      const retry = await CommunityProfile.findOne({ userId });
      if (retry) return retry;
    }
    throw err;
  }
}

export async function getBlockedRelations(viewerUserId?: string | null): Promise<{
  blockedByMe: Set<string>;
  blockedMe: Set<string>;
  allBlocked: Set<string>;
}> {
  const blockedByMe = new Set<string>();
  const blockedMe = new Set<string>();
  const allBlocked = new Set<string>();
  if (!viewerUserId || !mongoose.Types.ObjectId.isValid(viewerUserId)) {
    return { blockedByMe, blockedMe, allBlocked };
  }
  const rows = await CommunityBlock.find({
    $or: [{ blockerUserId: viewerUserId }, { blockedUserId: viewerUserId }]
  })
    .select("blockerUserId blockedUserId")
    .lean();
  for (const row of rows) {
    const blocker = row.blockerUserId.toString();
    const blocked = row.blockedUserId.toString();
    if (blocker === viewerUserId) {
      blockedByMe.add(blocked);
      allBlocked.add(blocked);
    } else if (blocked === viewerUserId) {
      blockedMe.add(blocker);
      allBlocked.add(blocker);
    }
  }
  return { blockedByMe, blockedMe, allBlocked };
}

export async function toPublicProfileDto(
  profile: any,
  viewerUserId?: string | null,
  options?: { isFollowing?: boolean; isBlocked?: boolean; linkedRestaurant?: any }
) {
  let linkedRestaurant = options?.linkedRestaurant ?? null;
  if (linkedRestaurant === null && profile.linkedRestaurantId) {
    const r = await Restaurant.findOne({
      _id: profile.linkedRestaurantId,
      status: { $in: ["APPROVED", "ACTIVE"] }
    })
      .select("name cuisineCategory status")
      .lean();
    if (r) {
      linkedRestaurant = {
        id: r._id.toString(),
        name: r.name,
        cuisineCategory: r.cuisineCategory ?? null,
        status: r.status
      };
    }
  }

  let isFollowing = options?.isFollowing ?? false;
  if (options?.isFollowing === undefined && viewerUserId && viewerUserId !== profile.userId.toString()) {
    isFollowing = Boolean(
      await CommunityFollow.exists({
        followerUserId: viewerUserId,
        followingUserId: profile.userId
      })
    );
  }

  return {
    id: profile._id.toString(),
    userId: profile.userId.toString(),
    communityRole: profile.communityRole as CommunityRole,
    roleBadge: roleBadgeLabel(profile.communityRole as CommunityRole),
    displayName: profile.displayName,
    username: profile.username,
    bio: profile.bio ?? "",
    avatarUrl: profile.avatarUrl ?? null,
    coverUrl: profile.coverUrl ?? null,
    linkedRestaurant,
    status: profile.status,
    canPost: Boolean(profile.canPost),
    canComment: Boolean(profile.canComment),
    isSuggested: Boolean(profile.isSuggested),
    postsCount: Number(profile.postsCount ?? 0),
    followersCount: Number(profile.followersCount ?? 0),
    followingCount: Number(profile.followingCount ?? 0),
    likesReceivedCount: Number(profile.likesReceivedCount ?? 0),
    commentsReceivedCount: Number(profile.commentsReceivedCount ?? 0),
    isFollowing,
    isBlocked: Boolean(options?.isBlocked),
    isOwnProfile: Boolean(viewerUserId && viewerUserId === profile.userId.toString()),
    createdAt: profile.createdAt
  };
}

export async function getMyCommunityProfile(userId: string) {
  const profile = await ensureCommunityProfileForUser(userId);
  if (profile.status === "DELETED") {
    throw new CommunityError(403, "FORBIDDEN", "Your community profile has been removed.");
  }
  const dto = await toPublicProfileDto(profile, userId, { isFollowing: false, isBlocked: false });
  return {
    ...dto,
    suspensionReason: profile.suspensionReason || undefined
  };
}

export async function getPublicProfile(identifier: string, viewerUserId?: string | null) {
  const clean = identifier.trim();
  const query = mongoose.Types.ObjectId.isValid(clean)
    ? { $or: [{ _id: clean }, { userId: clean }] }
    : { username: clean.toLowerCase() };

  const profile = await CommunityProfile.findOne(query).lean();
  if (!profile || profile.status === "DELETED" || profile.status === "SUSPENDED") {
    throw new CommunityError(404, "NOT_FOUND", "Community profile was not found.");
  }
  const { blockedByMe, blockedMe } = await getBlockedRelations(viewerUserId);
  if (blockedMe.has(profile.userId.toString())) {
    throw new CommunityError(404, "NOT_FOUND", "Community profile was not found.");
  }
  return toPublicProfileDto(profile, viewerUserId, {
    isBlocked: blockedByMe.has(profile.userId.toString())
  });
}

export async function updateMyCommunityProfile(
  userId: string,
  input: { displayName?: unknown; username?: unknown; bio?: unknown }
) {
  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);

  const profile = await ensureCommunityProfileForUser(userId);
  if (profile.status === "SUSPENDED" || profile.status === "DELETED") {
    throw new CommunityError(403, "FORBIDDEN", "Your community access is currently suspended.");
  }

  const updates: Record<string, unknown> = { lastActiveAt: new Date() };

  if (input.displayName !== undefined) {
    if (typeof input.displayName !== "string") {
      throw new CommunityError(400, "VALIDATION_ERROR", "Display name must be a string.", ["displayName"]);
    }
    const cleanName = sanitizeCommunityText(input.displayName);
    if (cleanName.length < 2 || cleanName.length > 60) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Display name must be 2 to 60 characters.", ["displayName"]);
    }
    assertTextPassesModerationRules(cleanName, settings, "displayName");
    updates.displayName = cleanName;
  }

  if (input.username !== undefined) {
    if (typeof input.username !== "string") {
      throw new CommunityError(400, "VALIDATION_ERROR", "Username must be a string.", ["username"]);
    }
    const cleanUsername = input.username.trim().toLowerCase().replace(/^@+/, "");
    if (!/^[a-z0-9_.-]{3,30}$/.test(cleanUsername)) {
      throw new CommunityError(
        400,
        "VALIDATION_ERROR",
        "Username must be 3–30 characters using lowercase letters, numbers, underscores, dots, or hyphens.",
        ["username"]
      );
    }
    if (["admin", "superadmin", "biteway", "support", "system", "community"].includes(cleanUsername)) {
      throw new CommunityError(400, "VALIDATION_ERROR", "This username is reserved.", ["username"]);
    }
    assertTextPassesModerationRules(cleanUsername, settings, "username");
    const conflict = await CommunityProfile.exists({
      username: cleanUsername,
      _id: { $ne: profile._id }
    });
    if (conflict) {
      throw new CommunityError(409, "CONFLICT", "That username is already taken.", ["username"]);
    }
    updates.username = cleanUsername;
  }

  if (input.bio !== undefined) {
    if (typeof input.bio !== "string") {
      throw new CommunityError(400, "VALIDATION_ERROR", "Bio must be a string.", ["bio"]);
    }
    const cleanBio = sanitizeCommunityText(input.bio);
    if (cleanBio.length > 300) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Bio must be 300 characters or less.", ["bio"]);
    }
    assertTextPassesModerationRules(cleanBio, settings, "bio");
    updates.bio = cleanBio;
  }

  const updated = await CommunityProfile.findByIdAndUpdate(
    profile._id,
    { $set: updates },
    { new: true }
  ).lean();

  return toPublicProfileDto(updated, userId, { isFollowing: false });
}

export async function checkUsernameAvailability(username: string, currentUserId?: string | null) {
  const clean = username.trim().toLowerCase().replace(/^@+/, "");
  if (!/^[a-z0-9_.-]{3,30}$/.test(clean)) {
    return { available: false, reason: "Username must be 3–30 characters (a-z, 0-9, _, ., -)." };
  }
  if (["admin", "superadmin", "biteway", "support", "system", "community"].includes(clean)) {
    return { available: false, reason: "This username is reserved." };
  }
  const existing = await CommunityProfile.findOne({ username: clean }).select("userId").lean();
  if (existing && existing.userId.toString() !== currentUserId) {
    return { available: false, reason: "Username is already taken." };
  }
  return { available: true };
}

export async function updateMyProfileMedia(
  userId: string,
  kind: "AVATAR" | "COVER",
  file: { buffer: Buffer; mimetype?: string; originalname: string }
) {
  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  assertCommunityOperational(settings);

  const profile = await ensureCommunityProfileForUser(userId);
  if (profile.status === "SUSPENDED" || profile.status === "DELETED") {
    throw new CommunityError(403, "FORBIDDEN", "Your community access is currently suspended.");
  }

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

  const mediaUrl = `/api/community/media/${stored.storageKey}`;
  const previousImageId = kind === "AVATAR" ? profile.avatarImageId : profile.coverImageId;

  const updateFields =
    kind === "AVATAR"
      ? { avatarImageId: imageDoc._id, avatarUrl: mediaUrl, lastActiveAt: new Date() }
      : { coverImageId: imageDoc._id, coverUrl: mediaUrl, lastActiveAt: new Date() };

  const updated = await CommunityProfile.findByIdAndUpdate(
    profile._id,
    { $set: updateFields },
    { new: true }
  ).lean();

  if (previousImageId) {
    const prev = await CommunityImage.findByIdAndUpdate(
      previousImageId,
      { $set: { status: "DELETED" } },
      { new: false }
    ).lean();
    if (prev) {
      const storage = getCommunityMediaStorage();
      await storage.deleteObject(prev.storageKey).catch(() => undefined);
      if (prev.thumbnailKey) await storage.deleteObject(prev.thumbnailKey).catch(() => undefined);
    }
  }

  return toPublicProfileDto(updated, userId, { isFollowing: false });
}

export async function listSuggestedProfiles(viewerUserId?: string | null, limit = 6) {
  const maxLimit = Math.max(1, Math.min(20, limit));
  let excludeUserIds: mongoose.Types.ObjectId[] = [];
  if (viewerUserId && mongoose.Types.ObjectId.isValid(viewerUserId)) {
    const [following, { allBlocked }] = await Promise.all([
      CommunityFollow.find({ followerUserId: viewerUserId })
        .select("followingUserId")
        .lean(),
      getBlockedRelations(viewerUserId)
    ]);
    excludeUserIds = [
      new mongoose.Types.ObjectId(viewerUserId),
      ...following.map((f) => f.followingUserId),
      ...[...allBlocked].map((id) => new mongoose.Types.ObjectId(id))
    ];
  }

  const profiles = await CommunityProfile.find({
    status: "ACTIVE",
    communityRole: { $in: ["CUSTOMER", "RESTAURANT_OWNER", "RIDER"] },
    ...(excludeUserIds.length > 0 ? { userId: { $nin: excludeUserIds } } : {})
  })
    .sort({ isSuggested: -1, followersCount: -1, postsCount: -1, createdAt: -1 })
    .limit(maxLimit)
    .lean();

  return Promise.all(
    profiles.map((p) => toPublicProfileDto(p, viewerUserId, { isFollowing: false }))
  );
}

export async function listTagEligibleRestaurants(search?: string) {
  const filter: Record<string, unknown> = { status: { $in: ["APPROVED", "ACTIVE"] } };
  if (search && search.trim()) {
    const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.name = { $regex: escaped, $options: "i" };
  }
  const restaurants = await Restaurant.find(filter)
    .select("name cuisineCategory address")
    .sort({ name: 1 })
    .limit(20)
    .lean();
  return restaurants.map((r) => ({
    id: r._id.toString(),
    name: r.name,
    cuisineCategory: r.cuisineCategory ?? null,
    address: r.address
  }));
}
