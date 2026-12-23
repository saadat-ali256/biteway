import mongoose from "mongoose";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { User } from "../models/User";
import { hashPassword } from "../utils/password";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import { ROLE_PERMISSIONS, type Permission } from "../utils/permissions";
import { disconnectNotificationUser } from "./notificationSocket";

const ASSIGNABLE_ADMIN_PERMISSIONS = new Set<Permission>(ROLE_PERMISSIONS.SUPER_ADMIN);

function adminUserDto(user: any) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    permissions: user.role === "SUPER_ADMIN"
      ? [...ROLE_PERMISSIONS.SUPER_ADMIN]
      : (user.customPermissions ?? [...ROLE_PERMISSIONS.ADMIN]),
    createdAt: user.createdAt
  };
}

export async function listAdminUsers() {
  const admins = await User.find({ role: { $in: ["SUPER_ADMIN", "ADMIN"] } })
    .select("name email role status customPermissions createdAt")
    .sort({ createdAt: -1 })
    .lean();
  return admins.map(adminUserDto);
}

export async function createAdminUser(administratorId: string, input: unknown) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (name.length < 2 || name.length > 100) {
    throw new RiderError(400, "VALIDATION_ERROR", "Name must be 2–100 characters.", ["name"]);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Enter a valid email address.", ["email"]);
  }
  if (password.length < 8 || password.length > 128) {
    throw new RiderError(400, "VALIDATION_ERROR", "Password must be 8–128 characters.", ["password"]);
  }
  const rawPerms = Array.isArray(body.permissions) ? body.permissions : [...ROLE_PERMISSIONS.ADMIN];
  const permissions = [...new Set(rawPerms.filter((p): p is Permission => typeof p === "string" && ASSIGNABLE_ADMIN_PERMISSIONS.has(p as Permission)))];
  if (permissions.length === 0) {
    throw new RiderError(400, "VALIDATION_ERROR", "Select at least one valid admin permission.", ["permissions"]);
  }
  if (await User.exists({ email })) {
    throw new AuthError(409, "DUPLICATE_KEY", "An account with this email already exists.");
  }
  const created = await User.create({
    name,
    email,
    passwordHash: await hashPassword(password),
    role: "ADMIN",
    status: "ACTIVE",
    emailVerified: true,
    customPermissions: permissions,
    tokenVersion: 0
  });
  await AdminAuditLog.create({
    administratorId,
    action: "ADMIN_USER_CREATE",
    entityType: "USER",
    entityId: created._id.toString(),
    at: new Date(),
    metadata: { email: created.email, permissions }
  });
  return adminUserDto(created);
}

export async function updateAdminUser(administratorId: string, userId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "User ID is invalid.", ["userId"]);
  }
  const target = await User.findById(userId).lean();
  if (!target || target.role !== "ADMIN") {
    throw new RiderError(404, "NOT_FOUND", "Admin user was not found.");
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const updates: Record<string, unknown> = {};
  if ("status" in body) {
    if (body.status !== "ACTIVE" && body.status !== "SUSPENDED") {
      throw new RiderError(400, "VALIDATION_ERROR", "Status must be ACTIVE or SUSPENDED.", ["status"]);
    }
    updates.status = body.status;
  }
  if ("permissions" in body) {
    if (!Array.isArray(body.permissions)) {
      throw new RiderError(400, "VALIDATION_ERROR", "permissions must be an array.", ["permissions"]);
    }
    const permissions = [...new Set(body.permissions.filter((p): p is Permission => typeof p === "string" && ASSIGNABLE_ADMIN_PERMISSIONS.has(p as Permission)))];
    if (permissions.length === 0) {
      throw new RiderError(400, "VALIDATION_ERROR", "Select at least one valid admin permission.", ["permissions"]);
    }
    updates.customPermissions = permissions;
  }
  const updateQuery: Record<string, unknown> = { $set: updates };
  if (updates.status === "SUSPENDED") {
    updateQuery.$inc = { tokenVersion: 1 };
  }
  const updated = await User.findByIdAndUpdate(userId, updateQuery, { new: true }).lean();
  if ("status" in updates || "customPermissions" in updates) {
    disconnectNotificationUser(userId);
  }
  await AdminAuditLog.create({
    administratorId,
    action: "ADMIN_USER_UPDATE",
    entityType: "USER",
    entityId: userId,
    at: new Date(),
    metadata: updates
  });
  return adminUserDto(updated);
}
