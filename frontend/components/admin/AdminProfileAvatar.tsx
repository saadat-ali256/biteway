"use client";

import { apiAssetUrl } from "@/services/apiClient";
import type { AuthUser } from "@/types/auth";

export function AdminProfileAvatar({ user, className = "" }: { user: Pick<AuthUser, "name" | "avatarUrl">; className?: string }) {
  return (
    <span className={`admin-avatar admin-avatar-status ${className}`.trim()}>
      {user.avatarUrl ? (
        <img src={apiAssetUrl(user.avatarUrl)} alt="" />
      ) : (
        user.name.trim().charAt(0).toUpperCase()
      )}
      <i aria-hidden="true" title="Active admin session" />
    </span>
  );
}
