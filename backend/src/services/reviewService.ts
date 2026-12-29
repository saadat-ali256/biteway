
import mongoose from "mongoose";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { Review } from "../models/Review";
import { User } from "../models/User";
import { RiderError } from "../utils/riderErrors";

function reviewDto(review: any, customerName?: string, restaurantName?: string) {
  return {
    id: review._id.toString(),
    orderId: review.orderId ? review.orderId.toString() : undefined,
    orderReference: review.orderId ? review.orderId.toString().slice(-8).toUpperCase() : "DIRECT",
    restaurantId: review.restaurantId.toString(),
    menuItemId: review.menuItemId ? review.menuItemId.toString() : null,
    ...(restaurantName ? { restaurantName } : {}),
    ...(customerName ? { customerName } : {}),
    rating: review.rating,
    comment: review.comment ?? "",
    restaurantReply: review.restaurantReply ?? null,
    repliedAt: review.repliedAt ?? null,
    status: review.status,
    createdAt: review.createdAt
  };
}

function parseReviewInput(input: unknown): { rating: number; comment: string } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const rating = Number(body.rating);
  if (!Number.isSafeInteger(rating) || rating < 1 || rating > 5) {
    throw new RiderError(400, "VALIDATION_ERROR", "Rating must be a whole number from 1 to 5.", ["rating"]);
  }
  const comment = typeof body.comment === "string" ? body.comment.trim().slice(0, 1000) : "";
  return { rating, comment };
}

async function formatPublicReviews(
  reviews: any[],
  totals?: { count: number; averageRating: number | null }
) {
  const customerIds = [...new Set(reviews.map((r) => r.customerId.toString()))];
  const users = customerIds.length
    ? await User.find({ _id: { $in: customerIds } }).select("name").lean()
    : [];
  const nameById = new Map(users.map((u) => [u._id.toString(), u.name.split(" ")[0] || "Customer"]));
  const count = totals?.count ?? reviews.length;
  const averageRating = totals
    ? totals.averageRating
    : count > 0
      ? Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / count) * 10) / 10
      : null;
  return {
    averageRating,
    reviewCount: count,
    reviews: reviews.map((r) => reviewDto(r, nameById.get(r.customerId.toString())))
  };
}

export async function createCustomerReview(customerId: string, orderId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  }
  const { rating, comment } = parseReviewInput(input);

  const order = await Order.findOne({ _id: orderId, customerId }).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  if (!["DELIVERED", "COMPLETED"].includes(order.status)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Reviews can be submitted only after delivery or pickup completion.");
  }
  const existing = await Review.findOne({ orderId: order._id }).lean();
  if (existing) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "You have already reviewed this order.");
  }
  const created = await Review.create({
    orderId: order._id,
    customerId,
    restaurantId: order.restaurantId,
    rating,
    comment,
    status: "VISIBLE"
  });
  return reviewDto(created);
}

export async function getCustomerOrderReview(customerId: string, orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  }
  const order = await Order.exists({ _id: orderId, customerId });
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  const review = await Review.findOne({ orderId, customerId }).lean();
  return review ? reviewDto(review) : null;
}

export async function getPublicRestaurantReviews(restaurantId: string) {
  if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Restaurant ID is invalid.", ["restaurantId"]);
  }

  const filter = {
    restaurantId: new mongoose.Types.ObjectId(restaurantId),
    status: "VISIBLE" as const,
    $or: [
      { menuItemId: null },
      { menuItemId: { $exists: false } }
    ]
  };

  const [reviews, agg] = await Promise.all([
    Review.find(filter).sort({ createdAt: -1 }).limit(50).lean(),
    Review.aggregate<{ count: number; avgRating: number }>([
      { $match: filter },
      { $group: { _id: null, count: { $sum: 1 }, avgRating: { $avg: "$rating" } } }
    ])
  ]);

  const stat = agg[0];
  const totals = {
    count: stat?.count ?? 0,
    averageRating: stat && stat.count > 0 ? Math.round(stat.avgRating * 10) / 10 : null
  };
  return formatPublicReviews(reviews, totals);
}

export async function createDirectRestaurantReview(customerId: string, restaurantId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Restaurant ID is invalid.", ["restaurantId"]);
  }
  const { rating, comment } = parseReviewInput(input);
  const restaurant = await Restaurant.exists({ _id: restaurantId });
  if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Restaurant was not found.");
  const completedOrders = await Order.find({
    customerId,
    restaurantId,
    status: { $in: ["DELIVERED", "COMPLETED"] }
  }).sort({ updatedAt: -1 }).limit(50).lean();
  if (completedOrders.length === 0) {
    throw new RiderError(403, "FORBIDDEN", "You can review this restaurant only after a delivered or completed order.");
  }
  let completedOrder: any = null;
  for (const order of completedOrders) {
    const existing = await Review.findOne({ orderId: order._id }).lean();
    if (!existing) {
      completedOrder = order;
      break;
    }
  }
  if (!completedOrder) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "You have already reviewed this restaurant for your completed orders.");
  }
  const created = await Review.create({
    orderId: completedOrder._id,
    customerId,
    restaurantId,
    menuItemId: null,
    rating,
    comment,
    status: "VISIBLE"
  });
  const customer = await User.findById(customerId).select("name").lean();
  const customerName = customer?.name ? customer.name.split(" ")[0] || "Customer" : "Customer";
  return reviewDto(created, customerName);
}

export async function listOwnedRestaurantReviews(ownerId: string) {
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  const reviews = await Review.find({ restaurantId: restaurant._id }).sort({ createdAt: -1 }).limit(100).lean();
  const users = reviews.length
    ? await User.find({ _id: { $in: reviews.map((r) => r.customerId) } }).select("name").lean()
    : [];
  const nameById = new Map(users.map((u) => [u._id.toString(), u.name.split(" ")[0] || "Customer"]));
  return reviews.map((r) => reviewDto(r, nameById.get(r.customerId.toString())));
}

export async function replyToRestaurantReview(ownerId: string, reviewId: string, replyInput: unknown) {
  if (!mongoose.Types.ObjectId.isValid(reviewId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Review ID is invalid.", ["reviewId"]);
  }
  if (typeof replyInput !== "string" || replyInput.trim().length < 2 || replyInput.trim().length > 1000) {
    throw new RiderError(400, "VALIDATION_ERROR", "Reply must be 2–1000 characters.", ["reply"]);
  }
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  const updated = await Review.findOneAndUpdate(
    { _id: reviewId, restaurantId: restaurant._id },
    { $set: { restaurantReply: replyInput.trim(), repliedAt: new Date() } },
    { new: true }
  ).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Review was not found.");
  return reviewDto(updated);
}

export async function listAdminReviews() {
  const reviews = await Review.find().sort({ createdAt: -1 }).limit(100).lean();
  const [users, restaurants] = await Promise.all([
    reviews.length ? User.find({ _id: { $in: reviews.map((r) => r.customerId) } }).select("name").lean() : [],
    reviews.length ? Restaurant.find({ _id: { $in: reviews.map((r) => r.restaurantId) } }).select("name").lean() : []
  ]);
  const userMap = new Map(users.map((u) => [u._id.toString(), u.name]));
  const restMap = new Map(restaurants.map((r) => [r._id.toString(), r.name]));
  return reviews.map((r) => reviewDto(r, userMap.get(r.customerId.toString()), restMap.get(r.restaurantId.toString())));
}

export async function updateAdminReviewStatus(administratorId: string, reviewId: string, status: unknown) {
  if (!mongoose.Types.ObjectId.isValid(reviewId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Review ID is invalid.", ["reviewId"]);
  }
  if (status !== "VISIBLE" && status !== "HIDDEN") {
    throw new RiderError(400, "VALIDATION_ERROR", "Status must be VISIBLE or HIDDEN.", ["status"]);
  }
  const updated = await Review.findByIdAndUpdate(reviewId, { $set: { status } }, { new: true }).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Review was not found.");
  await AdminAuditLog.create({
    administratorId,
    action: status === "HIDDEN" ? "REVIEW_HIDE" : "REVIEW_SHOW",
    entityType: "REVIEW",
    entityId: updated._id.toString(),
    at: new Date()
  });
  return reviewDto(updated);
}
