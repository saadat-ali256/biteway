import mongoose from "mongoose";
import { CustomerAddress } from "../models/CustomerAddress";
import { parseLocationPayload, toGeoJsonPoint, validateLatLng } from "../utils/geospatial";
import { RiderError } from "../utils/riderErrors";

const MAX_CUSTOMER_ADDRESSES = 5;

export interface AddressInput {
  label: "HOME" | "WORK" | "CUSTOM";
  customLabel?: string;
  recipientName: string;
  phone: string;
  country?: string;
  city?: string;
  area?: string;
  streetAddress: string;
  building?: string;
  apartment?: string;
  postalCode?: string;
  deliveryInstructions?: string;
  location?: { type: "Point"; coordinates: [number, number] };
  locationConfirmedAt?: Date;
  isDefault?: boolean;
}

export function validateAddressInput(body: unknown): AddressInput {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const input = body as Record<string, unknown>;
  const allowed = new Set(["label", "customLabel", "recipientName", "phone", "country", "city", "area", "streetAddress", "building", "apartment", "postalCode", "deliveryInstructions", "latitude", "longitude", "location", "isDefault"]);
  const unsupported = Object.keys(input).filter((key) => !allowed.has(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);

  const strings: Record<string, { value: unknown; min: number; max: number; required: boolean }> = {
    recipientName: { value: input.recipientName, min: 2, max: 100, required: true },
    phone: { value: input.phone, min: 7, max: 25, required: true },
    country: { value: input.country, min: 2, max: 80, required: false },
    city: { value: input.city, min: 2, max: 80, required: false },
    streetAddress: { value: input.streetAddress, min: 3, max: 300, required: true },
    customLabel: { value: input.customLabel, min: 1, max: 30, required: false },
    area: { value: input.area, min: 1, max: 100, required: false },
    building: { value: input.building, min: 1, max: 100, required: false },
    apartment: { value: input.apartment, min: 1, max: 100, required: false },
    postalCode: { value: input.postalCode, min: 1, max: 20, required: false },
    deliveryInstructions: { value: input.deliveryInstructions, min: 1, max: 500, required: false }
  };
  const cleaned: Record<string, string | undefined> = {};
  for (const [field, spec] of Object.entries(strings)) {
    if (spec.value === undefined) {
      if (spec.required) throw new RiderError(400, "VALIDATION_ERROR", `${field} is required.`, [field]);
      continue;
    }
    if (typeof spec.value !== "string") throw new RiderError(400, "VALIDATION_ERROR", `${field} must be a string.`, [field]);
    const value = spec.value.trim();
    if (!value && !spec.required) continue;
    if (value.length < spec.min || value.length > spec.max) {
      throw new RiderError(400, "VALIDATION_ERROR", `${field} must contain ${spec.min}-${spec.max} characters.`, [field]);
    }
    cleaned[field] = value;
  }
  if (input.label !== undefined && !["HOME", "WORK", "CUSTOM"].includes(String(input.label))) {
    throw new RiderError(400, "VALIDATION_ERROR", "Address label is invalid.", ["label"]);
  }
  if (input.label === "CUSTOM" && !cleaned.customLabel) {
    throw new RiderError(400, "VALIDATION_ERROR", "Custom address label is required.", ["customLabel"]);
  }
  if (input.isDefault !== undefined && typeof input.isDefault !== "boolean") {
    throw new RiderError(400, "VALIDATION_ERROR", "isDefault must be a boolean.", ["isDefault"]);
  }
  let parsedPoint = parseLocationPayload(input.location, "location");
  if (!parsedPoint && (input.latitude !== undefined || input.longitude !== undefined)) {
    parsedPoint = validateLatLng(input.latitude, input.longitude, "coordinates");
  }
  return {
    label: (input.label as AddressInput["label"] | undefined) ?? "HOME",
    ...(cleaned.customLabel ? { customLabel: cleaned.customLabel } : {}),
    recipientName: cleaned.recipientName!,
    phone: cleaned.phone!,
    ...(cleaned.country ? { country: cleaned.country } : {}),
    ...(cleaned.city ? { city: cleaned.city } : {}),
    ...(cleaned.area ? { area: cleaned.area } : {}),
    streetAddress: cleaned.streetAddress!,
    ...(cleaned.building ? { building: cleaned.building } : {}),
    ...(cleaned.apartment ? { apartment: cleaned.apartment } : {}),
    ...(cleaned.postalCode ? { postalCode: cleaned.postalCode } : {}),
    ...(cleaned.deliveryInstructions ? { deliveryInstructions: cleaned.deliveryInstructions } : {}),
    ...(parsedPoint ? { location: toGeoJsonPoint(parsedPoint), locationConfirmedAt: new Date() } : {}),
    isDefault: input.isDefault === true
  };
}

export async function listCustomerAddresses(customerId: string) {
  return CustomerAddress.find({ customerId }).sort({ isDefault: -1, createdAt: -1 }).lean();
}

async function ownedAddress(customerId: string, addressId: string) {
  if (!mongoose.Types.ObjectId.isValid(addressId)) throw new RiderError(400, "VALIDATION_ERROR", "Address ID is invalid.", ["addressId"]);
  const address = await CustomerAddress.findOne({ _id: addressId, customerId });
  if (!address) throw new RiderError(404, "NOT_FOUND", "Address was not found.");
  return address;
}

async function applyDefaultAddress(customerId: string, addressId: mongoose.Types.ObjectId) {
  await CustomerAddress.updateMany({ customerId, isDefault: true }, { $set: { isDefault: false } });
  await CustomerAddress.updateOne({ _id: addressId, customerId }, { $set: { isDefault: true } });
}

export async function createCustomerAddress(customerId: string, body: unknown) {
  const input = validateAddressInput(body);
  const addressCount = await CustomerAddress.countDocuments({ customerId });
  if (addressCount >= MAX_CUSTOMER_ADDRESSES) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "You can save up to 5 delivery addresses. Delete one before adding another.");
  }
  if (input.isDefault) await CustomerAddress.updateMany({ customerId, isDefault: true }, { $set: { isDefault: false } });
  const address = await CustomerAddress.create({ customerId, ...input });
  return address;
}

export async function updateCustomerAddress(customerId: string, addressId: string, body: unknown) {
  const address = await ownedAddress(customerId, addressId);
  const input = validateAddressInput(body);
  if (input.isDefault) await applyDefaultAddress(customerId, address._id);
  Object.assign(address, input, { isDefault: input.isDefault ? true : address.isDefault });
  await address.save();
  return address;
}

export async function setDefaultCustomerAddress(customerId: string, addressId: string) {
  const address = await ownedAddress(customerId, addressId);
  await applyDefaultAddress(customerId, address._id);
  return CustomerAddress.findById(address._id);
}

export async function deleteCustomerAddress(customerId: string, addressId: string) {
  const address = await ownedAddress(customerId, addressId);
  await CustomerAddress.deleteOne({ _id: address._id, customerId });
  return { deleted: true, id: addressId };
}

export async function getOwnedAddressForCustomer(customerId: string, addressId: string) {
  return ownedAddress(customerId, addressId);
}
