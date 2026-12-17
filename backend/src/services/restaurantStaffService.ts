import mongoose from "mongoose";
import { Restaurant } from "../models/Restaurant";
import { RestaurantStaff } from "../models/RestaurantStaff";
import { RiderError } from "../utils/riderErrors";

async function ownedRestaurant(ownerId: string) {
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  return restaurant;
}

function staffDto(staff: any) {
  return {
    id: staff._id.toString(),
    restaurantId: staff.restaurantId.toString(),
    name: staff.name,
    email: staff.email,
    phone: staff.phone ?? "",
    staffRole: staff.staffRole,
    isActive: staff.isActive,
    createdAt: staff.createdAt
  };
}

export async function listOwnedStaff(ownerId: string) {
  const restaurant = await ownedRestaurant(ownerId);
  const rows = await RestaurantStaff.find({ restaurantId: restaurant._id }).sort({ createdAt: -1 }).lean();
  return rows.map(staffDto);
}

export async function addOwnedStaff(ownerId: string, input: unknown) {
  const restaurant = await ownedRestaurant(ownerId);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim().slice(0, 25) : "";
  const staffRole = body.staffRole;
  if (name.length < 2 || name.length > 100) {
    throw new RiderError(400, "VALIDATION_ERROR", "Staff name must be 2–100 characters.", ["name"]);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Enter a valid staff email address.", ["email"]);
  }
  if (staffRole !== "MANAGER" && staffRole !== "KITCHEN" && staffRole !== "CASHIER") {
    throw new RiderError(400, "VALIDATION_ERROR", "staffRole must be MANAGER, KITCHEN, or CASHIER.", ["staffRole"]);
  }
  const created = await RestaurantStaff.create({
    restaurantId: restaurant._id,
    name,
    email,
    phone,
    staffRole,
    isActive: true
  });
  return staffDto(created);
}

export async function updateOwnedStaff(ownerId: string, staffId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(staffId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Staff ID is invalid.", ["staffId"]);
  }
  const restaurant = await ownedRestaurant(ownerId);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const updates: Record<string, unknown> = {};
  if ("staffRole" in body) {
    if (body.staffRole !== "MANAGER" && body.staffRole !== "KITCHEN" && body.staffRole !== "CASHIER") {
      throw new RiderError(400, "VALIDATION_ERROR", "Invalid staff role.", ["staffRole"]);
    }
    updates.staffRole = body.staffRole;
  }
  if ("isActive" in body) {
    if (typeof body.isActive !== "boolean") throw new RiderError(400, "VALIDATION_ERROR", "isActive must be boolean.", ["isActive"]);
    updates.isActive = body.isActive;
  }
  const updated = await RestaurantStaff.findOneAndUpdate(
    { _id: staffId, restaurantId: restaurant._id },
    { $set: updates },
    { new: true }
  ).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Staff member was not found.");
  return staffDto(updated);
}

export async function removeOwnedStaff(ownerId: string, staffId: string) {
  if (!mongoose.Types.ObjectId.isValid(staffId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Staff ID is invalid.", ["staffId"]);
  }
  const restaurant = await ownedRestaurant(ownerId);
  const deleted = await RestaurantStaff.findOneAndDelete({ _id: staffId, restaurantId: restaurant._id }).lean();
  if (!deleted) throw new RiderError(404, "NOT_FOUND", "Staff member was not found.");
}
