import type { Request } from "express";
import type { Types } from "mongoose";

export type UserRole = "CUSTOMER" | "RESTAURANT" | "RESTAURANT_OWNER" | "RIDER" | "ADMIN" | "SUPER_ADMIN";
export type RbacRole = "CUSTOMER" | "RESTAURANT" | "RIDER" | "ADMIN" | "SUPER_ADMIN";
export type UserStatus = "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  avatarUrl?: string | null;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  permissions?: string[];
  createdAt: Date;
}

export interface AuthenticatedRequest extends Request {
  authenticatedUserId?: Types.ObjectId;
  authenticatedUserRole?: UserRole;
  authenticatedUserStatus?: UserStatus;
  authenticatedUserPermissions?: string[];
}
