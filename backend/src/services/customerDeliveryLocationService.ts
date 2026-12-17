import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { RiderError } from "../utils/riderErrors";
import { emitRiderCustomerDeliveryLocationCleared } from "./notificationSocket";

export async function removeCustomerDeliveryLocation(customerId: string, orderId: string) {
  const order = await Order.exists({ _id: orderId, customerId });
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  await CustomerDeliveryLocation.deleteOne({ orderId, customerId });

  const activeDelivery = await Delivery.findOne({
    orderId,
    customerId,
    isActive: true,
    assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
    deliveryStatus: {
      $in: [DELIVERY_STATUS.ACCEPTED, DELIVERY_STATUS.PICKED_UP, DELIVERY_STATUS.OUT_FOR_DELIVERY]
    },
    assignedRiderId: { $exists: true, $ne: null }
  }).select("assignedRiderId").lean();
  if (!activeDelivery?.assignedRiderId) return;

  const riderProfile = await RiderProfile.findOne({
    _id: activeDelivery.assignedRiderId,
    status: "APPROVED"
  }).select("userId").lean();
  if (!riderProfile) return;

  const riderUser = await User.findOne({
    _id: riderProfile.userId,
    role: "RIDER",
    status: "ACTIVE",
    emailVerified: true
  }).select("_id").lean();
  if (!riderUser) return;

  emitRiderCustomerDeliveryLocationCleared(riderUser._id.toString(), {
    orderId,
    updatedAt: new Date().toISOString()
  });
}
