import { Delivery } from "../models/Delivery";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { RiderProfile } from "../models/RiderProfile";
import { Restaurant } from "../models/Restaurant";
import { Order } from "../models/Order";
import { User } from "../models/User";
import { DeliveryHistory } from "../models/DeliveryHistory";

export async function listAdminDeliveries() {
  const deliveries = await Delivery.find().sort({ createdAt: -1 }).limit(100).lean();
  if (deliveries.length === 0) return [];

  const [history, deliveryHistory, profiles, restaurants, orders] = await Promise.all([
    AssignmentHistory.find({
      deliveryId: { $in: deliveries.map((delivery) => delivery._id) }
    }).sort({ offeredAt: -1 }).lean(),
    DeliveryHistory.find({
      deliveryId: { $in: deliveries.map((delivery) => delivery._id) }
    }).sort({ at: -1 }).lean(),
    RiderProfile.find({
      _id: { $in: deliveries.map((delivery) => delivery.assignedRiderId).filter(Boolean) }
    }).select("name availabilityStatus status userId").lean(),
    Restaurant.find({
      _id: { $in: deliveries.map((delivery) => delivery.restaurantId) }
    }).select("name address").lean(),
    Order.find({
      _id: { $in: deliveries.map((delivery) => delivery.orderId) }
    }).select("status type").lean()
  ]);
  const users = await User.find({
    _id: { $in: profiles.map((profile) => profile.userId) }
  }).select("status emailVerified").lean();

  const profileById = new Map(profiles.map((profile) => [profile._id.toString(), profile]));
  const userById = new Map(users.map((user) => [user._id.toString(), user]));
  const restaurantById = new Map(restaurants.map((restaurant) => [restaurant._id.toString(), restaurant]));
  const orderById = new Map(orders.map((order) => [order._id.toString(), order]));

  return deliveries.map((delivery) => {
    const profile = delivery.assignedRiderId ? profileById.get(delivery.assignedRiderId.toString()) : undefined;
    const account = profile ? userById.get(profile.userId.toString()) : undefined;
    const restaurant = restaurantById.get(delivery.restaurantId.toString());
    const order = orderById.get(delivery.orderId.toString());
    const attempts = history.filter((item) => item.deliveryId.toString() === delivery._id.toString()).map((item) => ({
      id: item._id.toString(),
      attemptNumber: item.attemptNumber,
      status: item.status,
      offeredAt: item.offeredAt,
      expiresAt: item.expiresAt,
      acceptedAt: item.acceptedAt,
      rejectedAt: item.rejectedAt,
      timeoutAt: item.timeoutAt,
      assignmentSource: item.assignmentSource
    }));
    const transitions = deliveryHistory.filter((item) => item.deliveryId.toString() === delivery._id.toString()).map((item) => ({
      previousStatus: item.previousStatus,
      newStatus: item.newStatus,
      actorRole: item.actorRole,
      at: item.at,
      ...(item.failureReason ? { failureReason: item.failureReason } : {})
    }));
    return {
      id: delivery._id.toString(),
      orderId: delivery.orderId.toString(),
      orderReference: delivery.orderId.toString().slice(-8).toUpperCase(),
      orderStatus: order?.status ?? null,
      restaurant: restaurant ? { name: restaurant.name, address: restaurant.address } : null,
      deliveryStatus: delivery.deliveryStatus,
      assignmentStatus: delivery.assignmentStatus,
      assignmentAttemptCount: delivery.assignmentAttemptCount,
      assignmentExpiresAt: delivery.assignmentExpiresAt,
      acceptedAt: delivery.acceptedAt,
      pickedUpAt: delivery.pickedUpAt,
      startedAt: delivery.startedAt,
      deliveredAt: delivery.deliveredAt,
      cancelledAt: delivery.cancelledAt,
      rider: profile ? {
        id: profile._id.toString(),
        name: profile.name,
        availabilityStatus: profile.availabilityStatus,
        approvalStatus: profile.status,
        accountStatus: account?.status ?? null,
        emailVerified: account?.emailVerified ?? null
      } : null,
      deliveryDestination: delivery.deliveryAddressSnapshot && Object.keys(delivery.deliveryAddressSnapshot).length
        ? delivery.deliveryAddressSnapshot
        : null,
      failureReason: delivery.failureReason,
      attempts,
      history: transitions
    };
  });
}
