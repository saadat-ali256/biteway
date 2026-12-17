import { AssignmentHistory } from "../models/AssignmentHistory";
import { Delivery } from "../models/Delivery";
import { DeliveryHistory } from "../models/DeliveryHistory";
import { OrderCancellationHistory } from "../models/OrderCancellationHistory";
import { PaymentHistory } from "../models/PaymentHistory";

export type TimelineAudience = "CUSTOMER" | "RESTAURANT_OWNER" | "RIDER" | "SUPER_ADMIN";
export type TimelineState = "COMPLETED" | "CURRENT" | "UPCOMING" | "FAILED" | "CANCELLED";

export interface OrderTimelineEvent {
  id: string;
  key: string;
  type: string;
  label: string;
  state: TimelineState;
  at: Date | null;
  status: string;
  actorRole?: string;
  reason?: string;
}

function eventDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value as string);
  return Number.isNaN(date.getTime()) ? null : date;
}

function buildTimeline(
  order: any,
  delivery: any,
  deliveryHistory: any[],
  assignments: any[],
  paymentEvents: any[],
  cancellation: any,
  audience: TimelineAudience,
  riderId?: string
): OrderTimelineEvent[] {
  const events: Array<OrderTimelineEvent & { sequence: number }> = [];
  let sequence = 0;
  const add = (event: Omit<OrderTimelineEvent, "id"> & { id?: string }) => {
    events.push({ ...event, id: event.id ?? `${order._id}:${event.key}:${sequence}`, sequence });
    sequence += 1;
  };

  const orderStages = ["PLACED", "ACCEPTED", "PREPARING", "READY"];
  const cancellationStatus = order.status === "CANCELLED" ? cancellation?.previousOrderStatus : undefined;
  const effectiveOrderStatus = cancellationStatus ?? order.status;
  const currentOrderIndex = orderStages.indexOf(effectiveOrderStatus);
  const terminalOrder = effectiveOrderStatus === "COMPLETED" || effectiveOrderStatus === "DELIVERED";
  const reachedOrderIndex = terminalOrder ? orderStages.length - 1 : Math.max(currentOrderIndex, 0);
  const statusHistory = order.statusHistory ?? [];
  const orderStageLabels: Record<string, string> = {
    PLACED: "Order placed",
    ACCEPTED: "Restaurant confirmation",
    PREPARING: "Preparation started",
    READY: order.type === "PICKUP" ? "Ready for pickup" : "Ready for delivery"
  };

  orderStages.forEach((stage, index) => {
    const historyEntry = statusHistory.find((entry: any) => entry.newStatus === stage);
    if (order.status === "CANCELLED" && (
      cancellationStatus ? index > reachedOrderIndex : stage !== "PLACED" && !historyEntry
    )) return;
    add({
      id: historyEntry?._id ? historyEntry._id.toString() : `${order._id}:ORDER_${stage}`,
      key: stage,
      type: `ORDER_${stage}`,
      label: orderStageLabels[stage],
      state: index < reachedOrderIndex ? "COMPLETED"
        : index === reachedOrderIndex && !terminalOrder && order.status !== "CANCELLED" ? "CURRENT"
          : index <= reachedOrderIndex ? "COMPLETED" : "UPCOMING",
      at: stage === "PLACED" ? eventDate(order.createdAt) : eventDate(historyEntry?.at),
      status: stage,
      ...(historyEntry?.actorRole ? { actorRole: historyEntry.actorRole } : {})
    });
  });

  if (order.status === "COMPLETED") {
    const completed = statusHistory.find((entry: any) => entry.newStatus === "COMPLETED");
    add({
      id: completed?._id ? completed._id.toString() : `${order._id}:ORDER_COMPLETED`,
      key: "COMPLETED",
      type: "ORDER_COMPLETED",
      label: "Pickup completed",
      state: "COMPLETED",
      at: eventDate(completed?.at),
      status: "COMPLETED",
      ...(completed?.actorRole ? { actorRole: completed.actorRole } : {})
    });
  }

  if (delivery) {
    add({
      id: `${delivery._id}:DELIVERY_CREATED`,
      key: "DELIVERY_CREATED",
      type: "DELIVERY_CREATED",
      label: "Delivery created",
      state: "COMPLETED",
      at: eventDate(delivery.createdAt),
      status: "CREATED"
    });
  }

  const isPrivilegedAudience = audience === "SUPER_ADMIN" || audience === "RIDER";
  const visibleAssignments = assignments.filter((attempt) => audience !== "RIDER" || !riderId || attempt.riderId?.toString() === riderId);
  if (isPrivilegedAudience) {
    for (const attempt of visibleAssignments) {
      const attemptId = attempt._id.toString();
      const actorRole = attempt.assignmentSource === "ADMIN" ? "SUPER_ADMIN" : "SYSTEM";
      add({
        id: `${attemptId}:OFFERED`,
        key: "ASSIGNMENT_OFFERED",
        type: "ASSIGNMENT_OFFERED",
        label: "Rider offer sent",
        state: "COMPLETED",
        at: eventDate(attempt.offeredAt),
        status: "OFFERED",
        actorRole
      });
      if (attempt.acceptedAt) {
        add({
          id: `${attemptId}:ACCEPTED`,
          key: "ASSIGNMENT_ACCEPTED",
          type: "ASSIGNMENT_ACCEPTED",
          label: "Rider accepted assignment",
          state: "COMPLETED",
          at: eventDate(attempt.acceptedAt),
          status: "ACCEPTED",
          actorRole: "RIDER"
        });
      }
      if (attempt.rejectedAt) {
        add({
          id: `${attemptId}:REJECTED`,
          key: "ASSIGNMENT_REJECTED",
          type: "ASSIGNMENT_REJECTED",
          label: "Rider declined assignment",
          state: "FAILED",
          at: eventDate(attempt.rejectedAt),
          status: "REJECTED",
          actorRole: "RIDER"
        });
      }
      if (attempt.timeoutAt) {
        add({
          id: `${attemptId}:TIMED_OUT`,
          key: "ASSIGNMENT_TIMED_OUT",
          type: "ASSIGNMENT_TIMED_OUT",
          label: "Rider offer expired",
          state: "FAILED",
          at: eventDate(attempt.timeoutAt),
          status: "TIMED_OUT",
          actorRole: "SYSTEM"
        });
      }
      if (attempt.cancelledAt) {
        add({
          id: `${attemptId}:CANCELLED`,
          key: "ASSIGNMENT_CANCELLED",
          type: "ASSIGNMENT_CANCELLED",
          label: "Rider offer cancelled",
          state: "CANCELLED",
          at: eventDate(attempt.cancelledAt),
          status: "CANCELLED",
          actorRole
        });
      }
    }
  }

  const acceptedAttempt = assignments
    .filter((attempt) => attempt.acceptedAt)
    .sort((left, right) => new Date(right.acceptedAt).getTime() - new Date(left.acceptedAt).getTime())[0];
  if (delivery && !events.some((event) => event.key === "ASSIGNMENT_ACCEPTED" || event.key === "RIDER_ASSIGNED")) {
    const acceptedHistory = deliveryHistory.find((entry) => entry.newStatus === "ACCEPTED");
    const wasAccepted = Boolean(delivery.acceptedAt || acceptedAttempt || acceptedHistory ||
      ["ACCEPTED", "PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERED"].includes(delivery.deliveryStatus));
    if (wasAccepted) {
      add({
        id: acceptedAttempt?._id ? `${acceptedAttempt._id}:ACCEPTED` : `${delivery._id}:RIDER_ASSIGNED`,
        key: "RIDER_ASSIGNED",
        type: "RIDER_ASSIGNED",
        label: "Rider assigned",
        state: "COMPLETED",
        at: eventDate(acceptedAttempt?.acceptedAt ?? delivery.acceptedAt ?? acceptedHistory?.at),
        status: "ACCEPTED",
        ...(acceptedAttempt?.assignmentSource ? { actorRole: acceptedAttempt.assignmentSource === "ADMIN" ? "SUPER_ADMIN" : "SYSTEM" } : {})
      });
    }
  }

  const deliveryEventDetails: Record<string, { key: string; label: string; field: string; state: TimelineState }> = {
    PICKED_UP: { key: "PICKED_UP", label: "Picked up", field: "pickedUpAt", state: "COMPLETED" },
    OUT_FOR_DELIVERY: { key: "OUT_FOR_DELIVERY", label: "On the way", field: "startedAt", state: "COMPLETED" },
    DELIVERED: { key: "DELIVERED", label: "Delivered", field: "deliveredAt", state: "COMPLETED" },
    FAILED: { key: "FAILED", label: "Delivery failed", field: "", state: "FAILED" },
    CANCELLED: { key: "DELIVERY_CANCELLED", label: "Delivery cancelled", field: "cancelledAt", state: "CANCELLED" }
  };
  const recordedDeliveryKeys = new Set<string>();
  for (const entry of deliveryHistory) {
    const detail = deliveryEventDetails[entry.newStatus];
    if (!detail) continue;
    recordedDeliveryKeys.add(entry.newStatus);
    add({
      id: entry._id.toString(),
      key: detail.key,
      type: `DELIVERY_${entry.newStatus}`,
      label: detail.label,
      state: entry.newStatus === delivery.deliveryStatus && !["DELIVERED", "FAILED", "CANCELLED"].includes(entry.newStatus)
        ? "CURRENT" : detail.state,
      at: eventDate(entry.at ?? (detail.field ? delivery[detail.field] : null)),
      status: entry.newStatus,
      ...(entry.actorRole ? { actorRole: entry.actorRole } : {}),
      ...(entry.failureReason ? { reason: entry.failureReason } : {})
    });
  }

  if (delivery) {
    const reachedDeliveryStatuses: Record<string, string[]> = {
      PICKED_UP: ["PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERED"],
      OUT_FOR_DELIVERY: ["OUT_FOR_DELIVERY", "DELIVERED"],
      DELIVERED: ["DELIVERED"],
      FAILED: ["FAILED"],
      CANCELLED: ["CANCELLED"]
    };
    for (const [status, detail] of Object.entries(deliveryEventDetails)) {
      const reached = Boolean(delivery[detail.field]) || reachedDeliveryStatuses[status]?.includes(delivery.deliveryStatus);
      if (!reached || recordedDeliveryKeys.has(status)) continue;
      add({
        id: `${delivery._id}:${status}`,
        key: detail.key,
        type: `DELIVERY_${status}`,
        label: detail.label,
        state: delivery.deliveryStatus === status && !["DELIVERED", "FAILED", "CANCELLED"].includes(status)
          ? "CURRENT" : detail.state,
        at: eventDate(detail.field ? delivery[detail.field] : null),
        status,
        ...(status === "FAILED" && delivery.failureReason ? { reason: delivery.failureReason } : {})
      });
    }
  }

  if (delivery && !["DELIVERED", "FAILED", "CANCELLED"].includes(delivery.deliveryStatus)) {
    const upcomingDeliveryEvents = [
      { key: "RIDER_ASSIGNED", label: "Rider assigned" },
      { key: "PICKED_UP", label: "Picked up" },
      { key: "OUT_FOR_DELIVERY", label: "On the way" },
      { key: "DELIVERED", label: "Delivered" }
    ];
    for (const upcoming of upcomingDeliveryEvents) {
      if (events.some((event) => event.key === upcoming.key || (upcoming.key === "RIDER_ASSIGNED" && event.key === "ASSIGNMENT_ACCEPTED"))) continue;
      const reached = upcoming.key === "RIDER_ASSIGNED"
        ? Boolean(delivery.acceptedAt)
        : Boolean(deliveryEventDetails[upcoming.key] && delivery[deliveryEventDetails[upcoming.key].field]) ||
          (upcoming.key === "PICKED_UP" && ["OUT_FOR_DELIVERY", "DELIVERED"].includes(delivery.deliveryStatus)) ||
          (upcoming.key === "OUT_FOR_DELIVERY" && delivery.deliveryStatus === "DELIVERED");
      add({
        key: upcoming.key,
        type: `DELIVERY_${upcoming.key}`,
        label: upcoming.label,
        state: reached ? "COMPLETED" : "UPCOMING",
        at: null,
        status: reached ? "COMPLETED" : "PENDING"
      });
    }
  }

  const paymentLabels: Record<string, string> = {
    PAYMENT_INITIATED: "Payment initiated",
    PAYMENT_PENDING: "Payment pending",
    PAYMENT_FAILED: "Payment failed",
    COD_COLLECTION_CONFIRMED: "Cash collected",
    PICKUP_CASH_COLLECTION_CONFIRMED: "Pickup cash collected",
    PAYMENT_CONFIRMED: "Payment confirmed",
    CASH_RETURN_CONFIRMED: "Cash returned"
  };
  for (const payment of paymentEvents) {
    const label = paymentLabels[payment.eventType];
    if (!label) continue;
    const state: TimelineState = payment.eventType === "PAYMENT_FAILED"
      ? "FAILED"
      : payment.eventType === "PAYMENT_PENDING" || payment.eventType === "PAYMENT_INITIATED"
        ? "CURRENT" : "COMPLETED";
    add({
      id: payment._id.toString(),
      key: payment.eventType,
      type: payment.eventType,
      label,
      state,
      at: eventDate(payment.occurredAt),
      status: payment.newStatus,
      actorRole: payment.actorRole
    });
  }

  if (cancellation) {
    add({
      id: cancellation._id.toString(),
      key: "CANCELLED",
      type: "ORDER_CANCELLED",
      label: "Order cancelled",
      state: "CANCELLED",
      at: eventDate(cancellation.occurredAt ?? order.cancelledAt),
      status: "CANCELLED",
      actorRole: cancellation.actorRole,
      reason: cancellation.reason
    });
  } else if (order.status === "CANCELLED") {
    add({
      id: `${order._id}:ORDER_CANCELLED`,
      key: "CANCELLED",
      type: "ORDER_CANCELLED",
      label: "Order cancelled",
      state: "CANCELLED",
      at: eventDate(order.cancelledAt),
      status: "CANCELLED"
    });
  }

  return events
    .sort((left, right) => {
      if (left.at && right.at) return left.at.getTime() - right.at.getTime() || left.sequence - right.sequence;
      if (left.at) return -1;
      if (right.at) return 1;
      return left.sequence - right.sequence;
    })
    .map(({ sequence: _sequence, ...event }) => event);
}

export async function getOrderLifecycle(order: any, audience: TimelineAudience, riderId?: string) {
  const [delivery, cancellation, paymentEvents] = await Promise.all([
    Delivery.findOne({ orderId: order._id }).lean(),
    OrderCancellationHistory.findOne({ orderId: order._id }).lean(),
    PaymentHistory.find({ orderId: order._id }).sort({ occurredAt: 1, _id: 1 }).lean()
  ]);
  const [deliveryHistory, assignments] = delivery ? await Promise.all([
    DeliveryHistory.find({ deliveryId: delivery._id }).sort({ at: 1, _id: 1 }).lean(),
    AssignmentHistory.find({ deliveryId: delivery._id }).sort({ offeredAt: 1, _id: 1 }).lean()
  ]) : [[], []];
  return {
    delivery,
    cancellation,
    deliveryHistory,
    timeline: buildTimeline(order, delivery, deliveryHistory, assignments, paymentEvents, cancellation, audience, riderId)
  };
}
