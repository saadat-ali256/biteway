export const DELIVERY_STATUS = {
  PENDING_ASSIGNMENT: "PENDING_ASSIGNMENT",
  OFFERED: "OFFERED",
  ASSIGNED: "ASSIGNED",
  ACCEPTED: "ACCEPTED",
  PICKED_UP: "PICKED_UP",
  OUT_FOR_DELIVERY: "OUT_FOR_DELIVERY",
  DELIVERED: "DELIVERED",
  FAILED: "FAILED",
  CANCELLED: "CANCELLED"
} as const;

export type DeliveryStatus = typeof DELIVERY_STATUS[keyof typeof DELIVERY_STATUS];

export const ASSIGNMENT_STATUS = {
  PENDING: "PENDING",
  OFFERED: "OFFERED",
  ACCEPTED: "ACCEPTED",
  REJECTED: "REJECTED",
  RELEASED: "RELEASED",
  TIMED_OUT: "TIMED_OUT",
  CANCELLED: "CANCELLED",
  EXHAUSTED: "EXHAUSTED",
  OPEN: "OPEN"
} as const;

export type AssignmentStatus = typeof ASSIGNMENT_STATUS[keyof typeof ASSIGNMENT_STATUS];

const deliveryTransitions: Record<DeliveryStatus, readonly DeliveryStatus[]> = {
  PENDING_ASSIGNMENT: ["OFFERED", "ACCEPTED", "FAILED", "CANCELLED"],
  OFFERED: ["ASSIGNED", "ACCEPTED", "PENDING_ASSIGNMENT", "FAILED", "CANCELLED"],
  ASSIGNED: ["ACCEPTED", "PENDING_ASSIGNMENT", "FAILED", "CANCELLED"],
  ACCEPTED: ["PENDING_ASSIGNMENT", "PICKED_UP", "FAILED", "CANCELLED"],
  PICKED_UP: ["OUT_FOR_DELIVERY", "FAILED"],
  OUT_FOR_DELIVERY: ["DELIVERED", "FAILED"],
  DELIVERED: [],
  FAILED: [],
  CANCELLED: []
};

const assignmentTransitions: Record<AssignmentStatus, readonly AssignmentStatus[]> = {
  PENDING: ["OFFERED", "CANCELLED", "EXHAUSTED", "OPEN"],
  OFFERED: ["ACCEPTED", "REJECTED", "TIMED_OUT", "CANCELLED", "OPEN"],
  ACCEPTED: ["CANCELLED", "RELEASED"],
  REJECTED: [],
  RELEASED: [],
  TIMED_OUT: [],
  CANCELLED: [],
  EXHAUSTED: ["ACCEPTED"],
  OPEN: ["ACCEPTED", "CANCELLED"]
};

export function canTransitionDelivery(from: DeliveryStatus, to: DeliveryStatus): boolean {
  return deliveryTransitions[from].includes(to);
}

export function canTransitionAssignment(from: AssignmentStatus, to: AssignmentStatus): boolean {
  return assignmentTransitions[from].includes(to);
}
