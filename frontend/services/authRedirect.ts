import type { AuthUser } from "@/types/auth";

export function sanitizeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\") || next.startsWith("/\\")) {
    return null;
  }
  return next;
}

export function isAuthorizedDestinationForRole(role: AuthUser["role"], path: string): boolean {
  if (path.startsWith("/admin")) {
    return role === "SUPER_ADMIN" || role === "ADMIN";
  }
  if (path.startsWith("/restaurant/dashboard")) {
    return role === "RESTAURANT_OWNER" || role === "RESTAURANT" || role === "SUPER_ADMIN" || role === "ADMIN";
  }
  if (path.startsWith("/rider/dashboard")) {
    return role === "RIDER" || role === "SUPER_ADMIN" || role === "ADMIN";
  }
  return true;
}

export function defaultDestinationForRole(
  role: AuthUser["role"],
  safeNext: string | null,
  customerFallback = "/"
): string {
  if (safeNext && isAuthorizedDestinationForRole(role, safeNext)) {
    return safeNext;
  }
  if (role === "SUPER_ADMIN" || role === "ADMIN") return "/admin/dashboard";
  if (role === "RESTAURANT_OWNER" || role === "RESTAURANT") return "/restaurant/dashboard";
  if (role === "RIDER") return "/rider/dashboard";
  return customerFallback;
}

export function loginDestinationForRole(
  role: AuthUser["role"],
  safeNext: string | null
): string {
  return defaultDestinationForRole(role, safeNext);
}
