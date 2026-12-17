import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  createCustomerAddress,
  deleteCustomerAddress,
  listCustomerAddresses,
  setDefaultCustomerAddress,
  updateCustomerAddress
} from "../services/customerAddressService";

function customerId(req: Request): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return authenticated.authenticatedUserId.toString();
}

function publicAddress(address: any) {
  return {
    id: address._id.toString(),
    label: address.label,
    customLabel: address.customLabel,
    recipientName: address.recipientName,
    phone: address.phone,
    country: address.country,
    city: address.city,
    area: address.area,
    streetAddress: address.streetAddress,
    building: address.building,
    apartment: address.apartment,
    postalCode: address.postalCode,
    deliveryInstructions: address.deliveryInstructions,
    isDefault: address.isDefault,
    createdAt: address.createdAt,
    updatedAt: address.updatedAt
  };
}

export async function listAddresses(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const addresses = await listCustomerAddresses(customerId(req));
    res.json({ success: true, message: "Addresses retrieved successfully.", data: addresses.map(publicAddress) });
  } catch (error) { next(error); }
}

export async function createAddress(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const address = await createCustomerAddress(customerId(req), req.body);
    res.status(201).json({ success: true, message: "Address created successfully.", data: publicAddress(address) });
  } catch (error) { next(error); }
}

export async function updateAddress(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const address = await updateCustomerAddress(customerId(req), req.params.addressId, req.body);
    res.json({ success: true, message: "Address updated successfully.", data: publicAddress(address) });
  } catch (error) { next(error); }
}

export async function setDefaultAddress(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const address = await setDefaultCustomerAddress(customerId(req), req.params.addressId);
    res.json({ success: true, message: "Default address updated successfully.", data: address ? publicAddress(address) : null });
  } catch (error) { next(error); }
}

export async function deleteAddress(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Address deleted successfully.", data: await deleteCustomerAddress(customerId(req), req.params.addressId) });
  } catch (error) { next(error); }
}
