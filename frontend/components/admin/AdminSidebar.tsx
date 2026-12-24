"use client";

import Link from "next/link";
import {
  Banknote,
  ClipboardList,
  LayoutDashboard,
  MapPin,
  Megaphone,
  MessageCircle,
  MessageSquareHeart,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Star,
  Store,
  Tags,
  Users,
  Bike,
  X
} from "lucide-react";
import { BrandLogo } from "@/components/layout/BrandLogo";
import { AdminProfileAvatar } from "@/components/admin/AdminProfileAvatar";
import { useMobileDrawerEffect } from "@/utils/useMobileDrawerEffect";
import type { AuthUser } from "@/types/auth";

export function AdminSidebar({
  user,
  open,
  onClose,
  onLogout,
  loggingOut,
  currentSection = "overview"
}: {
  user: AuthUser;
  open: boolean;
  onClose: () => void;
  onLogout: () => void;
  loggingOut: boolean;
  currentSection?: "overview" | "homepage" | "community" | "support" | "restaurants" | "locations" | "customizations" | "customers" | "riders" | "payments" | "payouts" | "cash-returns" | "orders" | "promotions" | "reviews" | "users" | "security" | "settings";
}) {
  useMobileDrawerEffect(open, onClose, 851);

  const sections = [
    { href: "/admin/dashboard", key: "overview", icon: LayoutDashboard, label: "Overview" },
    { href: "/admin/homepage", key: "homepage", icon: Megaphone, label: "CMS" },
    { href: "/admin/community", key: "community", icon: MessageSquareHeart, label: "Community" },
    { href: "/admin/support", key: "support", icon: MessageCircle, label: "Support inbox" },
    { href: "/admin/restaurants", key: "restaurants", icon: Store, label: "Restaurants" },
    { href: "/admin/locations", key: "locations", icon: MapPin, label: "Locations & GPS" },
    { href: "/admin/customizations", key: "customizations", icon: SlidersHorizontal, label: "Customizations" },
    { href: "/admin/customers", key: "customers", icon: Users, label: "Customers" },
    { href: "/admin/riders", key: "riders", icon: Bike, label: "Riders" },
    { href: "/admin/payments", key: "payments", icon: Banknote, label: "Payments" },
    { href: "/admin/payouts", key: "payouts", icon: Banknote, label: "Payout Management" },
    { href: "/admin/cash-returns", key: "cash-returns", icon: Banknote, label: "Rider cash" },
    { href: "/admin/orders", key: "orders", icon: ClipboardList, label: "Orders" },
    { href: "/admin/promotions", key: "promotions", icon: Tags, label: "Promotions & coupons" },
    { href: "/admin/reviews", key: "reviews", icon: Star, label: "Reviews & support" },
    { href: "/admin/users", key: "users", icon: Users, label: "Admin users" },
    { href: "/admin/security", key: "security", icon: ShieldAlert, label: "Security & audit" },
    { href: "/admin/settings", key: "settings", icon: Settings, label: "System settings" }
  ] as const;

  return <>
    {open && <button className="admin-menu-backdrop" type="button" aria-label="Close navigation" onClick={onClose} />}
    <nav className={`admin-navigation-menu${open ? " open" : ""}`} aria-label="Admin navigation">
      <div className="admin-drawer-head">
        <Link href="/admin/dashboard" className="admin-brand" onClick={onClose}>
          <BrandLogo className="admin-brand-logo" pulse={loggingOut} />
          <span className="admin-brand-copy"><small>ADMIN</small></span>
        </Link>
        <button type="button" className="admin-drawer-close" aria-label="Close navigation menu" onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="admin-nav-label">WORKSPACE</div>
      <div className="admin-nav">
        {sections.map((section, index) => (
          <div key={section.key}>
            {index === 3 && <div className="admin-nav-label secondary">MANAGEMENT</div>}
            <Link
              href={section.href}
              className={`admin-nav-item${currentSection === section.key ? " active" : ""}`}
              onClick={onClose}
            >
              <span className="admin-nav-icon"><section.icon size={17} strokeWidth={1.8} aria-hidden="true" /></span><span>{section.label}</span>
            </Link>
          </div>
        ))}
      </div>
      <div className="admin-sidebar-bottom">
        <div className="admin-user">
          <AdminProfileAvatar user={user} />
          <span className="admin-user-copy"><strong>{user.name}</strong><small>Super Administrator</small></span>
        </div>
        <button className="admin-logout" type="button" onClick={() => { onClose(); onLogout(); }} disabled={loggingOut}>
          <span>↪</span>{loggingOut ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </nav>
  </>;
}
