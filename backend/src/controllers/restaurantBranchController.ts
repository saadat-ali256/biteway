import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  addRestaurantBranch,
  deleteRestaurantBranch,
  listRestaurantBranches,
  updateRestaurantBranch
} from "../services/restaurantBranchService";

function ownerId(req: Request): string {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id.toString();
}

export async function getOwnedBranchesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Branches retrieved.", data: await listRestaurantBranches(ownerId(req)) });
  } catch (error) { next(error); }
}

export async function addOwnedBranchController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.status(201).json({ success: true, message: "Branch added.", data: await addRestaurantBranch(ownerId(req), req.body) });
  } catch (error) { next(error); }
}

export async function updateOwnedBranchController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Branch updated.", data: await updateRestaurantBranch(ownerId(req), req.params.branchId, req.body) });
  } catch (error) { next(error); }
}

export async function deleteOwnedBranchController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Branch removed.", data: await deleteRestaurantBranch(ownerId(req), req.params.branchId) });
  } catch (error) { next(error); }
}
