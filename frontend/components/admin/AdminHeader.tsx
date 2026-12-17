"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { Home } from "lucide-react";
import type { AuthUser } from "@/types/auth";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { AdminProfileAvatar } from "@/components/admin/AdminProfileAvatar";
import { AdminProfileEditor } from "@/components/admin/AdminProfileEditor";

export function AdminHeader({
  user,
  onMenuClick,
  menuOpen,
  section = "Overview"
}: {
  user: AuthUser;
  onMenuClick: () => void;
  menuOpen: boolean;
  section?: string;
}) {
  const [profileOpen, setProfileOpen] = useState(false);
  const closeProfile = useCallback(() => setProfileOpen(false), []);

  return <>
    <header className="admin-header">
      <button className="admin-menu-toggle" type="button" onClick={onMenuClick} aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen}>☰</button>
      <div className="admin-breadcrumb"><span>Workspace</span><b>/</b><strong>{section}</strong></div>
      <div className="admin-header-actions">
        <Link href="/" className="workspace-home-link" aria-label="Back to BiteWay home"><Home size={16} aria-hidden="true" /><span>Home</span></Link>
        <NotificationBell />
        <button
          className="admin-header-profile"
          type="button"
          onClick={() => setProfileOpen(true)}
          aria-label={`Edit Super Admin profile for ${user.name}; active session`}
          aria-haspopup="dialog"
        >
          <span className="admin-header-profile-copy"><strong>{user.name}</strong><small>Super Admin</small></span>
          <AdminProfileAvatar user={user} />
        </button>
      </div>
    </header>
    {profileOpen && <AdminProfileEditor user={user} onClose={closeProfile} />}
  </>;
}
