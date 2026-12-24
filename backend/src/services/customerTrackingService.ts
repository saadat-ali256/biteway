import { AssignmentHistory } from "../models/AssignmentHistory";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { User } from "../models/User";
import { RiderError } from "../utils/riderErrors";
import { getOrderLifecycle } from "./orderTimelineService";
import { getCustomerPaymentDetails } from "./paymentService";

export async function getCustomerOrderTracking(customerUserId: string, orderId: string) {
  const order = await Order.findOne({ _id: orderId, customerId: customerUserId }).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  const [restaurant, paymentDetails, lifecycle] = await Promise.all([
    Restaurant.findById(order.restaurantId).select("name address location").lean(),
    getCustomerPaymentDetails(customerUserId, order._id.toString()),
    getOrderLifecycle(order, "CUSTOMER")
  ]);
  const { delivery, cancellation, deliveryHistory, timeline } = lifecycle;
  const isActiveDelivery = delivery?.isActive === true && delivery.assignmentStatus === "ACCEPTED";
  const canShowCustomerPin =
    order.type === "DELIVERY" &&
    !["CANCELLED", "DELIVERED"].includes(order.status) &&
    delivery?.isActive !== false;
  const now = new Date();
  const activeDeliveryLocation = isActiveDelivery
    ? await Delivery.findOne({
        _id: delivery._id,
        orderId: order._id,
        customerId: customerUserId,
        isActive: true,
        assignmentStatus: "ACCEPTED",
        deliveryStatus: { $nin: ["DELIVERED", "FAILED", "CANCELLED"] }
      }).select("+riderLocation").lean()
    : null;
  const customerLocationRecord = canShowCustomerPin
    ? await CustomerDeliveryLocation.findOne({ orderId: order._id, customerId: customerUserId, expiresAt: { $gt: now } })
      .select("+location").lean()
    : null;
  if (customerLocationRecord) {
    await CustomerDeliveryLocation.updateOne(
      { _id: customerLocationRecord._id },
      { $set: { expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000) } }
    );
  }
  const snapshotCoords =
    typeof (order.deliveryAddressSnapshot as any)?.latitude === "number" &&
    typeof (order.deliveryAddressSnapshot as any)?.longitude === "number"
      ? {
          longitude: Number((order.deliveryAddressSnapshot as any).longitude),
          latitude: Number((order.deliveryAddressSnapshot as any).latitude)
        }
      : null;
  const deliveryLocation = customerLocationRecord?.location?.coordinates
    ? {
        longitude: customerLocationRecord.location.coordinates[0],
        latitude: customerLocationRecord.location.coordinates[1]
      }
    : snapshotCoords;
  const branchLocation =
    order.branchLocation?.latitude != null && order.branchLocation?.longitude != null
      ? { longitude: order.branchLocation.longitude, latitude: order.branchLocation.latitude }
      : restaurant?.location?.coordinates?.length === 2
        ? { longitude: restaurant.location.coordinates[0], latitude: restaurant.location.coordinates[1] }
        : null;
  const restaurantSummary = restaurant || order.branchName
    ? {
        name: order.branchName || restaurant?.name || "Restaurant",
        address: order.branchAddress ?? restaurant?.address ?? null,
        location: branchLocation
      }
    : null;
  const payment = {
    paymentMethod: paymentDetails.paymentMethod,
    paymentStatus: paymentDetails.paymentStatus,
    payableAmount: paymentDetails.payableAmount,
    currency: paymentDetails.currency,
    collectionStatus: paymentDetails.collectionStatus,
    cashReturnStatus: paymentDetails.cashReturnStatus,
    cashReturnedAt: paymentDetails.cashReturnedAt,
    instructions: paymentDetails.instructions,
    collectedAt: paymentDetails.collectedAt
  };
  if (!delivery) {
    return {
      orderId: order._id.toString(),
      orderReference: order._id.toString().slice(-8).toUpperCase(),
      orderType: order.type,
      orderStatus: order.status,
      estimatedPrepMinutes: order.estimatedPrepMinutes ?? null,
      deliveryStatus: null,
      assignmentStatus: null,
      restaurant: restaurantSummary,
      acceptedAt: null,
      pickedUpAt: null,
      startedAt: null,
      deliveredAt: null,
      cancelledAt: null,
      failureReason: null,
      rider: null,
      deliveryAddress: null,
      riderLocation: null,
      deliveryLocation: canShowCustomerPin ? deliveryLocation : null,
      history: [],
      timeline,
      cancellation: cancellation ? {
        actorRole: cancellation.actorRole,
        reason: cancellation.reason,
        occurredAt: cancellation.occurredAt
      } : null,
      payment
    };
  }
  const assignment = await AssignmentHistory.findOne({ deliveryId: delivery._id, status: "ACCEPTED" }).lean();
  const assignedRiderId = delivery.assignedRiderId ?? assignment?.riderId;
  const profile = assignedRiderId
    ? await RiderProfile.findById(assignedRiderId)
        .select("name phone userId status availabilityStatus vehicleType vehicleMakeModel vehicleColor profilePhoto.documentId profilePhoto.mimeType")
        .lean()
    : null;
  const riderAccount = profile ? await User.findById(profile.userId).select("status emailVerified").lean() : null;
  const riderLocationPoint = activeDeliveryLocation?.riderLocation;
  const locationUpdatedAt = riderLocationPoint?.updatedAt;
  const isStaleLocation = Boolean(locationUpdatedAt && now.getTime() - locationUpdatedAt.getTime() > 90 * 1000);
  const riderLocation = isActiveDelivery
    && activeDeliveryLocation !== null
    && activeDeliveryLocation?.assignedRiderId?.toString() === assignedRiderId?.toString()
    && activeDeliveryLocation.riderLocationSharingEnabled === true
    && activeDeliveryLocation.riderLocationConsentAt instanceof Date
    && profile?.status === "APPROVED"
    && profile.availabilityStatus === "BUSY"
    && riderAccount?.status === "ACTIVE"
    && riderAccount.emailVerified === true
    && riderLocationPoint
    && locationUpdatedAt
    && now.getTime() - locationUpdatedAt.getTime() <= 30 * 60 * 1000
    ? {
        longitude: riderLocationPoint.coordinates[0],
        latitude: riderLocationPoint.coordinates[1],
        accuracy: riderLocationPoint.accuracy ?? null,
        recordedAt: riderLocationPoint.recordedAt ?? locationUpdatedAt,
        updatedAt: locationUpdatedAt,
        isStale: isStaleLocation
      }
    : null;
  const trackingStage =
    order.status === "DELIVERED" || order.status === "COMPLETED" || delivery.deliveryStatus === "DELIVERED"
      ? "STAGE_C_COMPLETED"
      : ["PICKED_UP", "OUT_FOR_DELIVERY"].includes(delivery.deliveryStatus ?? "")
        ? "STAGE_B_TO_CUSTOMER"
        : isActiveDelivery && delivery.deliveryStatus === "ACCEPTED"
          ? "STAGE_A_TO_RESTAURANT"
          : "AWAITING_ASSIGNMENT";
  const activeTrackingWindow =
    isActiveDelivery &&
    !["CANCELLED", "DELIVERED", "COMPLETED"].includes(order.status) &&
    !["DELIVERED", "FAILED", "CANCELLED"].includes(delivery.deliveryStatus ?? "");
  const riderPhone =
    activeTrackingWindow &&
    profile?.status === "APPROVED" &&
    riderAccount?.status === "ACTIVE" &&
    riderAccount.emailVerified === true &&
    typeof profile.phone === "string" &&
    profile.phone.trim()
      ? profile.phone.trim()
      : null;
  const riderPhotoUrl =
    activeTrackingWindow &&
    profile?.profilePhoto?.documentId &&
    profile.profilePhoto.mimeType?.startsWith("image/")
      ? `/api/orders/${order._id.toString()}/rider-photo`
      : null;
  return {
    orderId: order._id.toString(),
    orderReference: order._id.toString().slice(-8).toUpperCase(),
    orderType: order.type,
    orderStatus: order.status,
    estimatedPrepMinutes: order.estimatedPrepMinutes ?? null,
    deliveryStatus: delivery.deliveryStatus,
    assignmentStatus: delivery.assignmentStatus,
    trackingStage,
    restaurant: restaurantSummary,
    acceptedAt: delivery.acceptedAt,
    pickedUpAt: delivery.pickedUpAt,
    startedAt: delivery.startedAt,
    deliveredAt: delivery.deliveredAt,
    cancelledAt: delivery.cancelledAt,
    failureReason: delivery.failureReason,
    rider: profile
      ? {
          name: profile.name,
          ...(isActiveDelivery
            ? {
                phone: riderPhone,
                photoUrl: riderPhotoUrl,
                vehicleType: profile.vehicleType ?? null,
                vehicleMakeModel: profile.vehicleMakeModel ?? null,
                vehicleColor: profile.vehicleColor ?? null
              }
            : {})
        }
      : null,
    riderLocation,
    deliveryLocation: canShowCustomerPin ? deliveryLocation : null,
    deliveryAddress: delivery.deliveryAddressSnapshot && Object.keys(delivery.deliveryAddressSnapshot).length
      ? delivery.deliveryAddressSnapshot
      : null,
    history: deliveryHistory.map((entry) => ({ newStatus: entry.newStatus, at: entry.at })),
    timeline,
    cancellation: cancellation ? {
      actorRole: cancellation.actorRole,
      reason: cancellation.reason,
      occurredAt: cancellation.occurredAt
    } : null,
    payment
  };
}
