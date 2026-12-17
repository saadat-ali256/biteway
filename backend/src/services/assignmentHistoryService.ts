import mongoose from "mongoose";
import { canTransitionAssignment, type AssignmentStatus } from "../constants/deliveryStatus";
import { AssignmentHistory } from "../models/AssignmentHistory";

export async function transitionAssignmentAttempt(
  attemptId: string | mongoose.Types.ObjectId,
  expectedStatus: AssignmentStatus,
  nextStatus: AssignmentStatus,
  input: { at?: Date; rejectionReason?: string } = {}
) {
  if (!mongoose.Types.ObjectId.isValid(attemptId)) throw new Error("Assignment attempt ID is invalid.");
  if (!canTransitionAssignment(expectedStatus, nextStatus)) {
    throw new Error(`Assignment attempt cannot transition from ${expectedStatus} to ${nextStatus}.`);
  }
  const rejectionReason = input.rejectionReason?.trim();
  if (rejectionReason && (rejectionReason.length < 1 || rejectionReason.length > 1000)) {
    throw new Error("Assignment rejection reason must not exceed 1000 characters.");
  }

  const at = input.at ?? new Date();
  const set: Record<string, unknown> = { status: nextStatus, updatedAt: at };
  if (nextStatus === "ACCEPTED") set.acceptedAt = at;
  if (nextStatus === "REJECTED") {
    set.rejectedAt = at;
    if (rejectionReason) set.rejectionReason = rejectionReason;
  }
  if (nextStatus === "TIMED_OUT") set.timeoutAt = at;

  const result = await AssignmentHistory.collection.updateOne(
    { _id: new mongoose.Types.ObjectId(attemptId), status: expectedStatus },
    { $set: set }
  );
  if (result.modifiedCount !== 1) return null;
  return AssignmentHistory.findById(attemptId);
}
