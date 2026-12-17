export type UserRole = "CUSTOMER" | "RESTAURANT" | "RESTAURANT_OWNER" | "RIDER" | "ADMIN" | "SUPER_ADMIN";
export type UserStatus = "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  avatarUrl?: string | null;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  createdAt: string;
}

export interface AuthResponse<T> {
  success: boolean;
  message: string;
  data: T;
}
