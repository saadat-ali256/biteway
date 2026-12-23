import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  createAdminManagedCustomizationGroup,
  createOwnedCustomizationGroup,
  deleteOwnedCustomizationGroup,
  listAdminCustomizations,
  listAdminManagedCustomizationGroups,
  listOwnedCustomizationGroups,
  setAdminCustomizationGroupDisabled,
  setAdminCustomizationOptionDisabled,
  updateAdminManagedCustomizationGroup,
  updateOwnedCustomizationGroup
} from "../services/productCustomizationService";

function actorId(req: Request): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return authenticated.authenticatedUserId.toString();
}

export async function getOwnedCustomizationGroupsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Customization groups retrieved.", data: await listOwnedCustomizationGroups(actorId(req)) });
  } catch (error) { next(error); }
}

export async function createOwnedCustomizationGroupController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const group = await createOwnedCustomizationGroup(actorId(req), req.body);
    res.status(201).json({ success: true, message: "Customization group created.", data: group });
  } catch (error) { next(error); }
}

export async function updateOwnedCustomizationGroupController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const group = await updateOwnedCustomizationGroup(actorId(req), req.params.groupId, req.body);
    res.json({ success: true, message: "Customization group updated.", data: group });
  } catch (error) { next(error); }
}

export async function deleteOwnedCustomizationGroupController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await deleteOwnedCustomizationGroup(actorId(req), req.params.groupId);
    res.json({ success: true, message: "Customization group deleted.", data: result });
  } catch (error) { next(error); }
}

export async function getAdminManagedCustomizationGroupsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Customization groups retrieved.", data: await listAdminManagedCustomizationGroups(req.params.restaurantId) });
  } catch (error) { next(error); }
}

export async function createAdminManagedCustomizationGroupController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const group = await createAdminManagedCustomizationGroup(req.params.restaurantId, actorId(req), req.body);
    res.status(201).json({ success: true, message: "Customization group created.", data: group });
  } catch (error) { next(error); }
}

export async function updateAdminManagedCustomizationGroupController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const group = await updateAdminManagedCustomizationGroup(req.params.restaurantId, req.params.groupId, actorId(req), req.body);
    res.json({ success: true, message: "Customization group updated.", data: group });
  } catch (error) { next(error); }
}

export async function listAdminCustomizationsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listAdminCustomizations(req.query as Record<string, unknown>);
    res.json({ success: true, message: "Platform customizations retrieved.", data });
  } catch (error) { next(error); }
}

export async function patchAdminCustomizationGroupStatusController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await setAdminCustomizationGroupDisabled(req.params.groupId, actorId(req), req.body);
    res.json({ success: true, message: "Customization group status updated.", data });
  } catch (error) { next(error); }
}

export async function patchAdminCustomizationOptionStatusController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await setAdminCustomizationOptionDisabled(req.params.groupId, req.params.optionId, actorId(req), req.body);
    res.json({ success: true, message: "Customization option status updated.", data });
  } catch (error) { next(error); }
}
