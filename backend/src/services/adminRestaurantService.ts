import type { QueryFilter, Types } from "mongoose";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { Order } from "../models/Order";
import { Review } from "../models/Review";
import { AdminAuditLog } from "../models/AdminAuditLog";
import type { AdminRestaurantListQuery, AdminRestaurantStatus } from "../validation/adminRestaurantValidation";
import { AdminRestaurantError } from "../utils/adminRestaurantErrors";

interface RestaurantSearchFields {
  name: string;
  status: string;
  ownerId?: Types.ObjectId;
}

interface RestaurantOwnerSummary {
  id: string;
  name: string;
  email: string;
  phone?: string;
}

interface ReviewHistoryEntry {
  action: "APPROVED" | "REJECTED" | "SUSPENDED" | "REACTIVATED";
  administratorId: string;
  at: Date;
  reason?: string;
}

export interface AdminRestaurant {
  _id: string;
  name: string;
  description?: string | null;
  address: string;
  location: { latitude: number; longitude: number } | null;
  status: AdminRestaurantStatus;
  commissionRate: number;
  catalogPreviewEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
  owner: RestaurantOwnerSummary | null;
  contactPhone?: string;
  contactEmail?: string;
  cuisineCategory?: string;
  operatingHours?: string;
  emailVerified?: boolean;
  documents?: {
    logo: any | null;
    coverImage: any | null;
    businessRegistration: any | null;
    ownerIdentity: any | null;
    additional: any | null;
  };
}

export interface AdminRestaurantDetail extends AdminRestaurant {
  approvedBy?: string;
  approvedAt?: Date;
  rejectedBy?: string;
  rejectedAt?: Date;
  rejectionReason?: string;
  reviewHistory: ReviewHistoryEntry[];
  performance?: {
    orderCount: number;
    deliveredCount: number;
    cancelledCount: number;
    grossSubtotalCents: number;
    averageRating: number | null;
    reviewCount: number;
  };
}

export interface AdminRestaurantSummary {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  suspended: number;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function ownerSummary(owner: {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone?: string | null;
} | null): RestaurantOwnerSummary | null {
  if (!owner) return null;
  return {
    id: owner._id.toString(),
    name: owner.name,
    email: owner.email,
    ...(owner.phone ? { phone: owner.phone } : {})
  };
}

async function ownersById(ids: Types.ObjectId[]): Promise<Map<string, RestaurantOwnerSummary>> {
  const ownerIds = ids.filter((id): id is Types.ObjectId => Boolean(id));
  if (ownerIds.length === 0) return new Map();
  const owners = await User.find({ _id: { $in: ownerIds }, role: { $in: ["RESTAURANT_OWNER", "RESTAURANT"] } })
    .select("_id name email phone")
    .lean();
  return new Map(owners.map((owner) => [owner._id.toString(), ownerSummary(owner)!]));
}

function toListItem(
  restaurant: {
    _id: Types.ObjectId;
    ownerId?: Types.ObjectId | null;
    name: string;
    description?: string | null;
    address: string;
    location?: { type: "Point"; coordinates: number[] } | null;
    status: AdminRestaurantStatus;
    commissionRate: number;
    catalogPreviewEnabled?: boolean;
    createdAt: Date;
    updatedAt: Date;
  },
  owners: Map<string, RestaurantOwnerSummary>
): AdminRestaurant {
  return {
    _id: restaurant._id.toString(),
    name: restaurant.name,
    ...(restaurant.description === undefined ? {} : { description: restaurant.description }),
    address: restaurant.address,
    location: restaurant.location?.coordinates?.length === 2
      ? { longitude: restaurant.location.coordinates[0], latitude: restaurant.location.coordinates[1] }
      : null,
    status: restaurant.status,
    commissionRate: restaurant.commissionRate,
    catalogPreviewEnabled: restaurant.catalogPreviewEnabled === true,
    createdAt: restaurant.createdAt,
    updatedAt: restaurant.updatedAt,
    owner: restaurant.ownerId ? owners.get(restaurant.ownerId.toString()) ?? null : null
  };
}

export async function listAdminRestaurants(query: AdminRestaurantListQuery) {
  const filter: QueryFilter<any> = {};
  if (query.status === "APPROVED") filter.status = { $in: ["APPROVED", "ACTIVE"] };
  else if (query.status) filter.status = query.status;

  if (query.search) {
    const regex = new RegExp(escapeRegex(query.search), "i");
    const matchingOwners = await User.find({ role: { $in: ["RESTAURANT_OWNER", "RESTAURANT"] }, email: regex }).select("_id").lean();
    filter.$or = [
      { name: regex },
      { ownerId: { $in: matchingOwners.map((owner) => owner._id) } }
    ];
  }

  const skip = (query.page - 1) * query.limit;
  const [records, total, totalRestaurants, pending, approved, rejected, suspended] = await Promise.all([
    Restaurant.find(filter)
      .select("_id ownerId name description address location status commissionRate catalogPreviewEnabled createdAt updatedAt")
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .lean(),
    Restaurant.countDocuments(filter),
    Restaurant.countDocuments(),
    Restaurant.countDocuments({ status: "PENDING" }),
    Restaurant.countDocuments({ status: { $in: ["APPROVED", "ACTIVE"] } }),
    Restaurant.countDocuments({ status: "REJECTED" }),
    Restaurant.countDocuments({ status: "SUSPENDED" })
  ]);
  const owners = await ownersById(records.map((record) => record.ownerId).filter((id): id is Types.ObjectId => Boolean(id)));
  const totalPages = Math.ceil(total / query.limit);

  return {
    restaurants: records.map((record) => toListItem(record, owners)),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasNextPage: query.page < totalPages,
      hasPreviousPage: query.page > 1
    },
    summary: { total: totalRestaurants, pending, approved, rejected, suspended }
  };
}

export async function getAdminRestaurantDetails(id: string): Promise<AdminRestaurantDetail> {
  const restaurant = await Restaurant.findById(id)
    .select("_id ownerId name description address location status commissionRate catalogPreviewEnabled createdAt updatedAt approvedBy approvedAt rejectedBy rejectedAt rejectionReason reviewHistory contactPhone contactEmail cuisineCategory operatingHours logo coverImage businessRegistrationDocument ownerIdentityDocument additionalDocument")
    .lean();
  if (!restaurant) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant was not found.");
  const owners = await ownersById(restaurant.ownerId ? [restaurant.ownerId] : []);
  const [owner, ordersForPerf, reviewsForPerf] = await Promise.all([
    restaurant.ownerId ? User.findById(restaurant.ownerId).select("emailVerified").lean() : Promise.resolve(null),
    Order.find({ restaurantId: restaurant._id }).select("status subtotal").lean(),
    Review.find({ restaurantId: restaurant._id, status: "VISIBLE" }).select("rating").lean()
  ]);
  const deliveredCount = ordersForPerf.filter((o) => o.status === "DELIVERED" || o.status === "COMPLETED").length;
  const cancelledCount = ordersForPerf.filter((o) => o.status === "CANCELLED").length;
  const grossSubtotalCents = ordersForPerf
    .filter((o) => o.status !== "CANCELLED")
    .reduce((sum, o) => sum + Math.max(0, Number(o.subtotal ?? 0)), 0);
  const reviewCount = reviewsForPerf.length;
  const averageRating = reviewCount
    ? Number((reviewsForPerf.reduce((sum, r) => sum + r.rating, 0) / reviewCount).toFixed(1))
    : null;
  const publicDocument = (document: any) => document ? {
    documentId: document.documentId,
    kind: document.kind,
    originalName: document.originalName,
    mimeType: document.mimeType,
    size: document.size,
    uploadedAt: document.uploadedAt
  } : null;
  return {
    ...toListItem(restaurant, owners),
    ...(restaurant.approvedBy ? { approvedBy: restaurant.approvedBy.toString() } : {}),
    ...(restaurant.approvedAt ? { approvedAt: restaurant.approvedAt } : {}),
    ...(restaurant.rejectedBy ? { rejectedBy: restaurant.rejectedBy.toString() } : {}),
    ...(restaurant.rejectedAt ? { rejectedAt: restaurant.rejectedAt } : {}),
    ...(restaurant.rejectionReason ? { rejectionReason: restaurant.rejectionReason } : {}),
    ...(restaurant.contactPhone ? { contactPhone: restaurant.contactPhone } : {}),
    ...(restaurant.contactEmail ? { contactEmail: restaurant.contactEmail } : {}),
    ...(restaurant.cuisineCategory ? { cuisineCategory: restaurant.cuisineCategory } : {}),
    ...(restaurant.operatingHours ? { operatingHours: restaurant.operatingHours } : {}),
    ...(owner ? { emailVerified: owner.emailVerified } : {}),
    documents: {
      logo: publicDocument(restaurant.logo),
      coverImage: publicDocument(restaurant.coverImage),
      businessRegistration: publicDocument(restaurant.businessRegistrationDocument),
      ownerIdentity: publicDocument(restaurant.ownerIdentityDocument),
      additional: publicDocument(restaurant.additionalDocument)
    },
    reviewHistory: (restaurant.reviewHistory ?? []).map((entry) => ({
      action: entry.action,
      administratorId: entry.administratorId.toString(),
      at: entry.at,
      ...(entry.reason ? { reason: entry.reason } : {})
    })),
    performance: {
      orderCount: ordersForPerf.length,
      deliveredCount,
      cancelledCount,
      grossSubtotalCents,
      averageRating,
      reviewCount
    }
  };
}

async function transitionPendingRestaurant(
  id: string,
  administratorId: string,
  action: "APPROVED" | "REJECTED",
  reason?: string
): Promise<AdminRestaurantDetail> {
  let approvalOwnerId: Types.ObjectId | undefined;
  if (action === "APPROVED") {
    const candidate = await Restaurant.findById(id).select("ownerId").lean();
    if (!candidate) {
      throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant was not found.");
    }
    if (!candidate.ownerId) {
      throw new AdminRestaurantError(
        409,
        "VALIDATION_ERROR",
        "This restaurant has no owner account linked. The actual restaurant owner must register and be linked before a Super Admin can approve it."
      );
    }
    approvalOwnerId = candidate.ownerId;
    const owner = await User.findOne({
      _id: candidate.ownerId,
      role: { $in: ["RESTAURANT_OWNER", "RESTAURANT"] }
    }).select("_id emailVerified").lean();
    if (!owner || owner.emailVerified !== true) {
      throw new AdminRestaurantError(
        409,
        "VALIDATION_ERROR",
        "The linked restaurant owner account must exist and have a verified email before approval."
      );
    }
  }
  const at = new Date();
  const update = action === "APPROVED"
    ? {
        $set: { status: "APPROVED", approvedBy: administratorId, approvedAt: at },
        $unset: { rejectedBy: 1, rejectedAt: 1, rejectionReason: 1 },
        $push: { reviewHistory: { action, administratorId, at } }
      }
    : {
        $set: { status: "REJECTED", rejectedBy: administratorId, rejectedAt: at, rejectionReason: reason },
        $unset: { approvedBy: 1, approvedAt: 1 },
        $push: { reviewHistory: { action, administratorId, at, reason } }
      };

  const updated = await Restaurant.findOneAndUpdate(
    {
      _id: id,
      status: "PENDING",
      ...(approvalOwnerId ? { ownerId: approvalOwnerId } : {})
    },
    update,
    { new: true, runValidators: true }
  ).select("_id ownerId").lean();
  if (!updated) {
    const current = await Restaurant.findById(id).select("status").lean();
    if (!current) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant was not found.");
    throw new AdminRestaurantError(
      409,
      "INVALID_STATUS_TRANSITION",
      `Only PENDING restaurants can be reviewed; current status is ${current.status}.`,
      ["status"]
    );
  }
  if (action === "APPROVED") {
    await User.updateOne(
      { _id: updated.ownerId, role: { $in: ["RESTAURANT_OWNER", "RESTAURANT"] }, emailVerified: true },
      { $set: { status: "ACTIVE" } }
    );
  } else {
    await User.updateOne(
      { _id: updated.ownerId, role: { $in: ["RESTAURANT_OWNER", "RESTAURANT"] } },
      { $set: { status: "REJECTED" } }
    );
  }
  await AdminAuditLog.create({
    administratorId,
    action: action === "APPROVED" ? "RESTAURANT_APPROVE" : "RESTAURANT_REJECT",
    entityType: "RESTAURANT",
    entityId: id,
    at,
    ...(reason ? { reason } : {})
  });
  return getAdminRestaurantDetails(id);
}

export async function suspendApprovedRestaurant(id: string, administratorId: string, reason: string): Promise<AdminRestaurantDetail> {
  const at = new Date();
  const updated = await Restaurant.findOneAndUpdate(
    { _id: id, status: { $in: ["APPROVED", "ACTIVE"] } },
    {
      $set: { status: "SUSPENDED", isAvailable: false },
      $push: { reviewHistory: { action: "SUSPENDED", administratorId, at, reason } }
    },
    { new: true, runValidators: true }
  ).select("_id").lean();
  if (!updated) {
    const current = await Restaurant.findById(id).select("status").lean();
    if (!current) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant was not found.");
    throw new AdminRestaurantError(409, "INVALID_STATUS_TRANSITION", `Only APPROVED or ACTIVE restaurants can be suspended; current status is ${current.status}.`, ["status"]);
  }
  await AdminAuditLog.create({
    administratorId,
    action: "RESTAURANT_SUSPEND",
    entityType: "RESTAURANT",
    entityId: id,
    at,
    reason
  });
  return getAdminRestaurantDetails(id);
}

export async function reactivateSuspendedRestaurant(id: string, administratorId: string, reason?: string): Promise<AdminRestaurantDetail> {
  const at = new Date();
  const updated = await Restaurant.findOneAndUpdate(
    { _id: id, status: "SUSPENDED" },
    {
      $set: { status: "APPROVED" },
      $push: { reviewHistory: { action: "REACTIVATED", administratorId, at, ...(reason ? { reason } : {}) } }
    },
    { new: true, runValidators: true }
  ).select("_id").lean();
  if (!updated) {
    const current = await Restaurant.findById(id).select("status").lean();
    if (!current) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant was not found.");
    throw new AdminRestaurantError(409, "INVALID_STATUS_TRANSITION", `Only SUSPENDED restaurants can be reactivated; current status is ${current.status}.`, ["status"]);
  }
  await AdminAuditLog.create({
    administratorId,
    action: "RESTAURANT_REACTIVATE",
    entityType: "RESTAURANT",
    entityId: id,
    at,
    ...(reason ? { reason } : {})
  });
  return getAdminRestaurantDetails(id);
}

export function approvePendingRestaurant(id: string, administratorId: string): Promise<AdminRestaurantDetail> {
  return transitionPendingRestaurant(id, administratorId, "APPROVED");
}

export function rejectPendingRestaurant(
  id: string,
  administratorId: string,
  reason: string
): Promise<AdminRestaurantDetail> {
  return transitionPendingRestaurant(id, administratorId, "REJECTED", reason);
}

export async function updateCatalogPreviewVisibility(
  id: string,
  administratorId: string,
  enabled: boolean
): Promise<AdminRestaurantDetail> {
  const existing = await Restaurant.findById(id).select("_id status").lean();
  if (!existing) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant was not found.");
  await Restaurant.updateOne(
    { _id: id },
    { $set: { catalogPreviewEnabled: enabled } },
    { runValidators: true }
  );
  await AdminAuditLog.create({
    administratorId,
    action: "RESTAURANT_CATALOG_PREVIEW_TOGGLE",
    entityType: "RESTAURANT",
    entityId: id,
    at: new Date(),
    reason: enabled ? "Catalog preview enabled" : "Catalog preview disabled"
  });
  return getAdminRestaurantDetails(id);
}

export async function updateAdminRestaurantLocation(
  id: string,
  administratorId: string,
  location: { latitude: number; longitude: number } | null
): Promise<AdminRestaurantDetail> {
  const existing = await Restaurant.findById(id).select("location").lean();
  if (!existing) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant was not found.");
  const previous = existing.location?.coordinates?.length === 2
    ? { longitude: existing.location.coordinates[0], latitude: existing.location.coordinates[1] }
    : null;
  const updated = await Restaurant.findOneAndUpdate(
    { _id: id },
    location
      ? { $set: { location: { type: "Point", coordinates: [location.longitude, location.latitude] } } }
      : { $unset: { location: "" } },
    { new: true, runValidators: true }
  ).select("_id").lean();
  if (!updated) throw new AdminRestaurantError(409, "INVALID_STATUS_TRANSITION", "Restaurant changed before its location could be saved.");
  await AdminAuditLog.create({
    administratorId,
    action: "RESTAURANT_LOCATION_UPDATE",
    entityType: "RESTAURANT",
    entityId: id,
    at: new Date(),
    metadata: { previous, location }
  });
  return getAdminRestaurantDetails(id);
}
