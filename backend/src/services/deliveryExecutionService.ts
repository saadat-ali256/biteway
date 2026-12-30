import mongoose from "mongoose";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS, canTransitionDelivery, type DeliveryStatus } from "../constants/deliveryStatus";
import { Delivery } from "../models/Delivery";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { RiderProfile } from "../models/RiderProfile";
import { DeliveryHistory } from "../models/DeliveryHistory";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { PaymentHistory } from "../models/PaymentHistory";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { RiderError } from "../utils/riderErrors";
import { releaseRiderIfIdle } from "./assignmentOfferService";
import { requireActiveApprovedRiderProfile } from "./riderEligibilityService";
import { getRiderPaymentSummary, payableAmount } from "./paymentService";
import { notifyDeliveryStatus, notifySafely } from "./notificationEvents";
import { getOrderLifecycle } from "./orderTimelineService";
import { emitCustomerDeliveryLocationCleared } from "./notificationSocket";
import { accrueCommissionForOrder } from "./commissionLedgerService";
import { readSafeRiderDocument, storeRiderDocument } from "../utils/riderDocumentStorage";
import { earnCompletedOrderPoints } from "./loyaltyService";
import { closeOrderChatsOnDelivery } from "./chatService";

function publicExecution(delivery: any, order: any, restaurant: any, history: any[] = [], payment: any = null, timeline: any[] = [], destinationLocation: any = null) {
  return {
    deliveryId: delivery._id.toString(),
    orderId: delivery.orderId.toString(),
    orderReference: delivery.orderId.toString().slice(-8).toUpperCase(),
    deliveryStatus: delivery.deliveryStatus,
    assignmentStatus: delivery.assignmentStatus,
    trackingStage: delivery.deliveryStatus === DELIVERY_STATUS.ACCEPTED
      ? "STAGE_A_TO_RESTAURANT"
      : [DELIVERY_STATUS.PICKED_UP, DELIVERY_STATUS.OUT_FOR_DELIVERY].includes(delivery.deliveryStatus)
        ? "STAGE_B_TO_CUSTOMER"
        : "STAGE_C_COMPLETED",
    riderLocationSharingEnabled: delivery.riderLocationSharingEnabled === true && delivery.isActive === true,
    acceptedAt: delivery.acceptedAt,
    pickedUpAt: delivery.pickedUpAt,
    startedAt: delivery.startedAt,
    deliveredAt: delivery.deliveredAt,
    cancelledAt: delivery.cancelledAt,
    failureReason: delivery.failureReason,
    proofOfDelivery: delivery.proofOfDelivery?.recordedAt ? {
      note: delivery.proofOfDelivery.note ?? "",
      hasPhoto: Boolean(delivery.proofOfDelivery.photo?.documentId),
      photoUrl: delivery.proofOfDelivery.photo?.documentId ? `/api/rider/deliveries/${delivery._id.toString()}/proof-photo` : null,
      recordedAt: delivery.proofOfDelivery.recordedAt
    } : null,
    restaurant: restaurant || order?.branchName ? {
      id: restaurant?._id?.toString?.() ?? order?.restaurantId?.toString?.() ?? "",
      name: order?.branchName || restaurant?.name || "Restaurant",
      pickupAddress: order?.branchAddress ?? restaurant?.address ?? null,
      location:
        order?.branchLocation?.latitude != null && order?.branchLocation?.longitude != null
          ? { longitude: order.branchLocation.longitude, latitude: order.branchLocation.latitude }
          : restaurant?.location?.coordinates?.length === 2
            ? { longitude: restaurant.location.coordinates[0], latitude: restaurant.location.coordinates[1] }
            : null
    } : null,
    deliveryDestination: delivery.deliveryAddressSnapshot && Object.keys(delivery.deliveryAddressSnapshot).length
      ? {
          recipientName: delivery.deliveryAddressSnapshot.recipientName,
          phone: delivery.deliveryAddressSnapshot.phone,
          country: delivery.deliveryAddressSnapshot.country,
          city: delivery.deliveryAddressSnapshot.city,
          area: delivery.deliveryAddressSnapshot.area,
          streetAddress: delivery.deliveryAddressSnapshot.streetAddress,
          building: delivery.deliveryAddressSnapshot.building,
          apartment: delivery.deliveryAddressSnapshot.apartment,
          postalCode: delivery.deliveryAddressSnapshot.postalCode,
          deliveryInstructions: delivery.deliveryAddressSnapshot.deliveryInstructions
        }
      : null,
    destinationLocation,
    orderStatus: order?.status ?? null,
    orderCreatedAt: order?.createdAt ?? null,
    items: Array.isArray(order?.items) ? order.items.map((item: any) => ({
      name: item.itemName,
      quantity: item.quantity
    })) : [],
    payment,
    timeline,
    history: history.map((entry) => ({
      previousStatus: entry.previousStatus,
      newStatus: entry.newStatus,
      actorRole: entry.actorRole,
      at: entry.at,
      ...(entry.failureReason ? { failureReason: entry.failureReason } : {})
    }))
  };
}

async function auditTransition(
  delivery: any,
  nextStatus: DeliveryStatus,
  actorId: mongoose.Types.ObjectId,
  actorRole: "RIDER" | "SUPER_ADMIN" | "SYSTEM",
  at: Date,
  failureReason?: string
) {
  await DeliveryHistory.create({
    deliveryId: delivery._id,
    orderId: delivery.orderId,
    previousStatus: delivery.deliveryStatus,
    newStatus: nextStatus,
    actorId,
    actorRole,
    at,
    ...(failureReason ? { failureReason } : {})
  });
}

async function currentExecution(delivery: any) {
  const [order, restaurant, history, locationRecord] = await Promise.all([
    Order.findById(delivery.orderId).lean(),
    Restaurant.findById(delivery.restaurantId).lean(),
    DeliveryHistory.find({ deliveryId: delivery._id }).sort({ at: -1 }).limit(100).lean(),
    delivery.isActive === true && delivery.assignmentStatus === ASSIGNMENT_STATUS.ACCEPTED
      ? CustomerDeliveryLocation.findOne({ orderId: delivery.orderId, expiresAt: { $gt: new Date() } }).select("+location").lean()
      : Promise.resolve(null)
  ]);
  const [payment, lifecycle] = await Promise.all([
    getRiderPaymentSummary(delivery, order),
    order ? getOrderLifecycle(order, "RIDER", delivery.assignedRiderId?.toString()) : Promise.resolve(null)
  ]);
  const snapshotDestination =
    delivery.isActive === true &&
    delivery.assignmentStatus === ASSIGNMENT_STATUS.ACCEPTED &&
    typeof order?.deliveryAddressSnapshot?.latitude === "number" &&
    typeof order?.deliveryAddressSnapshot?.longitude === "number"
      ? {
          longitude: Number(order.deliveryAddressSnapshot.longitude),
          latitude: Number(order.deliveryAddressSnapshot.latitude)
        }
      : null;
  const destinationLocation = locationRecord?.location?.coordinates
    ? { longitude: locationRecord.location.coordinates[0], latitude: locationRecord.location.coordinates[1] }
    : snapshotDestination;
  return publicExecution(delivery, order, restaurant, history, payment, lifecycle?.timeline ?? [], destinationLocation);
}

async function validateTransitionTarget(
  userId: string,
  deliveryId: string,
  expectedStatus: DeliveryStatus,
  nextStatus: DeliveryStatus
) {
  if (!mongoose.Types.ObjectId.isValid(deliveryId)) throw new RiderError(400, "VALIDATION_ERROR", "Delivery ID is invalid.", ["deliveryId"]);
  const [profile, delivery] = await Promise.all([
    requireActiveApprovedRiderProfile(userId),
    Delivery.findById(deliveryId)
  ]);
  if (!delivery) throw new RiderError(404, "NOT_FOUND", "Delivery was not found.");
  if (delivery.assignedRiderId?.toString() !== profile._id.toString()) {
    throw new RiderError(403, "FORBIDDEN", "This delivery is assigned to another rider.");
  }
  if (delivery.assignmentStatus !== ASSIGNMENT_STATUS.ACCEPTED) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Only accepted deliveries can execute.");
  }
  const [order, codCollection] = await Promise.all([
    Order.findById(delivery.orderId).select("+cancellationLock").lean(),
    nextStatus === DELIVERY_STATUS.DELIVERED
      ? PaymentHistory.findOne({
          orderId: delivery.orderId,
          eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED,
          newStatus: PAYMENT_STATUS.PAID
        }).lean()
      : Promise.resolve(null)
  ]);
  if (!order || order.status === "CANCELLED" || order.cancellationLock) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Cancelled or cancelling orders cannot proceed through delivery.");
  }
  if (delivery.deliveryStatus !== expectedStatus) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", `Delivery must be ${expectedStatus} before changing to ${nextStatus}.`);
  }
  if (!canTransitionDelivery(delivery.deliveryStatus, nextStatus)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", `Cannot transition delivery from ${delivery.deliveryStatus} to ${nextStatus}.`);
  }
  if (nextStatus === DELIVERY_STATUS.DELIVERED && order.paymentMethod === PAYMENT_METHOD.COD) {
    const exactAmount = payableAmount(order);
    if (!codCollection || codCollection.amount !== exactAmount || order.paymentStatus !== PAYMENT_STATUS.PAID) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Confirm the exact COD cash collection before marking this delivery complete.");
    }
  }
  return { profile, delivery, order };
}

async function transitionDelivery(
  userId: string,
  deliveryId: string,
  expectedStatus: DeliveryStatus,
  nextStatus: DeliveryStatus,
  failureReason?: string,
  proofOfDelivery?: { note?: string; photo?: any; recordedAt: Date },
  prevalidated?: { profile: any; delivery: any; order: any }
) {
  const { profile, delivery, order } = prevalidated
    ?? await validateTransitionTarget(userId, deliveryId, expectedStatus, nextStatus);

  const transitionedAt = new Date();
  const isTerminal = nextStatus === DELIVERY_STATUS.DELIVERED
    || nextStatus === DELIVERY_STATUS.FAILED
    || nextStatus === DELIVERY_STATUS.CANCELLED;
  const timestampFields: Record<string, Date> = nextStatus === DELIVERY_STATUS.PICKED_UP
    ? { pickedUpAt: transitionedAt }
    : nextStatus === DELIVERY_STATUS.OUT_FOR_DELIVERY
      ? { startedAt: transitionedAt }
      : nextStatus === DELIVERY_STATUS.DELIVERED
        ? { deliveredAt: transitionedAt }
        : {};
  const updated = await Delivery.findOneAndUpdate(
    { _id: delivery._id, isActive: true, assignedRiderId: profile._id, deliveryStatus: expectedStatus, assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED, version: delivery.version },
    {
      $set: {
        deliveryStatus: nextStatus,
        ...timestampFields,
        ...(failureReason ? { failureReason } : {}),
        ...(proofOfDelivery ? { proofOfDelivery } : {}),
        ...(isTerminal ? {
          isActive: false,
          assignmentExpiresAt: null,
          riderLocationSharingEnabled: false,
          riderLocationConsentAt: null
        } : {})
      },
      ...(isTerminal ? { $unset: { riderLocation: "" } } : {}),
      $inc: { version: 1 }
    },
    { new: true }
  );
  if (!updated) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The delivery changed during this request.");

  const sideEffects: Promise<unknown>[] = [
    auditTransition(updated, nextStatus, profile.userId as mongoose.Types.ObjectId, "RIDER", transitionedAt, failureReason),
    notifySafely(`delivery-status:${updated._id}:${nextStatus}`, () =>
      notifyDeliveryStatus(updated._id, nextStatus, failureReason)
    )
  ];

  if (isTerminal) {
    emitCustomerDeliveryLocationCleared(updated.customerId.toString(), {
      orderId: updated.orderId.toString(),
      updatedAt: transitionedAt.toISOString()
    });
    sideEffects.push(
      CustomerDeliveryLocation.deleteOne({ orderId: updated.orderId }),
      RiderProfile.updateOne({ _id: profile._id }, { $unset: { availabilityLocation: "", currentLocation: "" } })
        .then(() => releaseRiderIfIdle(profile._id))
    );
    if (nextStatus === DELIVERY_STATUS.DELIVERED) {
      sideEffects.push(
        Order.updateOne(
          { _id: updated.orderId, status: { $ne: "CANCELLED" }, cancellationLock: { $exists: false } },
          { $set: { status: "DELIVERED" } }
        ).then(async () => {
          const deliveredOrder = { ...order, status: "DELIVERED" };
          await Promise.all([
            closeOrderChatsOnDelivery(updated.orderId.toString(), transitionedAt),
            ...(deliveredOrder.paymentStatus === PAYMENT_STATUS.PAID
              ? [
                  accrueCommissionForOrder({
                    order: deliveredOrder,
                    actorId: profile.userId,
                    actorRole: "RIDER",
                    providerReference: updated._id.toString()
                  }),
                  earnCompletedOrderPoints(deliveredOrder)
                ]
              : [])
          ]);
        })
      );
    }
  }

  await Promise.all(sideEffects);
  return currentExecution(updated.toObject());
}

export async function getCurrentRiderDelivery(userId: string) {
  const profile = await requireActiveApprovedRiderProfile(userId);
  const delivery = await Delivery.findOne({
    isActive: true,
    assignedRiderId: profile._id,
    assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED
  }).sort({ acceptedAt: -1, updatedAt: -1 }).lean();
  if (!delivery) return null;
  return currentExecution(delivery);
}

export async function pickupDelivery(userId: string, deliveryId: string) {
  return transitionDelivery(userId, deliveryId, DELIVERY_STATUS.ACCEPTED, DELIVERY_STATUS.PICKED_UP);
}

export async function startDelivery(userId: string, deliveryId: string) {
  return transitionDelivery(userId, deliveryId, DELIVERY_STATUS.PICKED_UP, DELIVERY_STATUS.OUT_FOR_DELIVERY);
}

export async function completeDelivery(userId: string, deliveryId: string, proofInput?: unknown) {
  let proofOfDelivery: { note?: string; photo?: any; recordedAt: Date } | undefined;
  let prevalidated: { profile: any; delivery: any; order: any } | undefined;
  if (proofInput !== undefined && proofInput !== null) {
    if (typeof proofInput !== "object" || Array.isArray(proofInput)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Proof of delivery must be a JSON object.");
    }
    const body = proofInput as Record<string, unknown>;
    const unsupported = Object.keys(body).filter((key) => !["note", "photo"].includes(key));
    if (unsupported.length) {
      throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
    }
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length > 500) {
      throw new RiderError(400, "VALIDATION_ERROR", "Delivery proof note must be 500 characters or fewer.", ["note"]);
    }
    let storedPhoto: any;
    if (body.photo !== undefined && body.photo !== null) {
      if (typeof body.photo !== "object" || Array.isArray(body.photo)) {
        throw new RiderError(400, "VALIDATION_ERROR", "Proof photo information is invalid.", ["photo"]);
      }
      const p = body.photo as Record<string, unknown>;
      if (typeof p.fileName !== "string" || typeof p.mimeType !== "string" || typeof p.base64 !== "string" ||
          !["image/jpeg", "image/png", "image/webp"].includes(p.mimeType)) {
        throw new RiderError(400, "VALIDATION_ERROR", "Proof photo must be a valid JPEG, PNG, or WebP image.", ["photo"]);
      }
      prevalidated = await validateTransitionTarget(userId, deliveryId, DELIVERY_STATUS.OUT_FOR_DELIVERY, DELIVERY_STATUS.DELIVERED);
      try {
        storedPhoto = await storeRiderDocument("PROOF_OF_DELIVERY", {
          fileName: p.fileName,
          mimeType: p.mimeType,
          base64: p.base64
        });
      } catch (err) {
        throw new RiderError(400, "VALIDATION_ERROR", err instanceof Error ? err.message : "Invalid proof photo.", ["photo"]);
      }
    }
    if (note || storedPhoto) {
      proofOfDelivery = {
        ...(note ? { note } : {}),
        ...(storedPhoto ? { photo: storedPhoto } : {}),
        recordedAt: new Date()
      };
    }
  }
  return transitionDelivery(userId, deliveryId, DELIVERY_STATUS.OUT_FOR_DELIVERY, DELIVERY_STATUS.DELIVERED, undefined, proofOfDelivery, prevalidated);
}

export async function readRiderProofPhoto(userId: string, deliveryId: string) {
  if (!mongoose.Types.ObjectId.isValid(deliveryId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Delivery ID is invalid.", ["deliveryId"]);
  }
  const profile = await RiderProfile.findOne({ userId }).select("_id").lean();
  if (!profile) throw new RiderError(403, "FORBIDDEN", "Rider access is required.");
  const delivery = await Delivery.findById(deliveryId).select("assignedRiderId proofOfDelivery.photo.mimeType proofOfDelivery.photo.originalName +proofOfDelivery.photo.storagePath").lean();
  if (!delivery) throw new RiderError(404, "NOT_FOUND", "Delivery was not found.");
  if (delivery.assignedRiderId?.toString() !== profile._id.toString()) {
    throw new RiderError(403, "FORBIDDEN", "This proof photo belongs to another rider.");
  }
  const photo = (delivery as any).proofOfDelivery?.photo;
  if (!photo?.storagePath) throw new RiderError(404, "NOT_FOUND", "No proof of delivery photo recorded.");
  return readSafeRiderDocument(photo.storagePath, photo.mimeType, photo.originalName);
}

export async function readCustomerOrderProofPhoto(customerId: string, orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  }
  const order = await Order.findOne({ _id: orderId, customerId }).select("_id").lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  const delivery = await Delivery.findOne({ orderId: order._id }).select("proofOfDelivery.photo.mimeType proofOfDelivery.photo.originalName +proofOfDelivery.photo.storagePath").lean();
  const photo = (delivery as any)?.proofOfDelivery?.photo;
  if (!photo?.storagePath) throw new RiderError(404, "NOT_FOUND", "No proof of delivery photo recorded.");
  return readSafeRiderDocument(photo.storagePath, photo.mimeType, photo.originalName);
}

export async function readCustomerOrderRiderPhoto(customerId: string, orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  }
  const order = await Order.findOne({
    _id: orderId,
    customerId,
    status: { $nin: ["CANCELLED", "DELIVERED", "COMPLETED"] }
  }).select("_id").lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Active order was not found.");
  const delivery = await Delivery.findOne({
    orderId: order._id,
    customerId,
    isActive: true,
    assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
    deliveryStatus: { $nin: [DELIVERY_STATUS.DELIVERED, DELIVERY_STATUS.FAILED, DELIVERY_STATUS.CANCELLED] }
  }).select("assignedRiderId").lean();
  if (!delivery?.assignedRiderId) throw new RiderError(404, "NOT_FOUND", "Assigned rider was not found.");
  const profile = await RiderProfile.findOne({ _id: delivery.assignedRiderId, status: "APPROVED" })
    .select("profilePhoto.mimeType profilePhoto.originalName +profilePhoto.storagePath")
    .lean();
  const photo = (profile as any)?.profilePhoto;
  if (!photo?.storagePath || !photo.mimeType?.startsWith("image/")) {
    throw new RiderError(404, "NOT_FOUND", "Rider profile photo is unavailable.");
  }
  return readSafeRiderDocument(photo.storagePath, photo.mimeType, photo.originalName);
}

export async function failDelivery(userId: string, deliveryId: string, reason: unknown) {
  if (typeof reason !== "string" || reason.trim().length < 5 || reason.trim().length > 1000) {
    throw new RiderError(400, "VALIDATION_ERROR", "Failure reason must contain 5–1000 characters.", ["reason"]);
  }
  await requireActiveApprovedRiderProfile(userId);
  const delivery = await Delivery.findById(deliveryId);
  if (!delivery) throw new RiderError(404, "NOT_FOUND", "Delivery was not found.");
  return transitionDelivery(userId, deliveryId, delivery.deliveryStatus as DeliveryStatus, DELIVERY_STATUS.FAILED, reason.trim());
}
