"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ClipboardList, Home, Tag, User, UtensilsCrossed } from "lucide-react";

const HIDDEN_PREFIXES = [
  "/admin",
  "/restaurant/",
  "/rider",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-email"
];

export function MobileBottomNav() {
  const pathname = usePathname() ?? "/";
  if (HIDDEN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix))) {
    return null;
  }

  const items = [
    { href: "/", label: "Home", Icon: Home, active: pathname === "/" },
    { href: "/menu", label: "Menu", Icon: UtensilsCrossed, active: pathname === "/menu" || pathname.startsWith("/restaurants") },
    { href: "/deals", label: "Deals", Icon: Tag, active: pathname === "/deals" },
    { href: "/orders", label: "Orders", Icon: ClipboardList, active: pathname.startsWith("/orders") },
    { href: "/account", label: "Account", Icon: User, active: pathname === "/account" }
  ];

  return (
    <nav className="bw-mobile-bottom-nav" aria-label="Mobile quick navigation">
      {items.map(({ href, label, Icon, active }) => (
        <Link
          key={href}
          href={href}
          className={`bw-mobile-bottom-link${active ? " active" : ""}`}
          aria-current={active ? "page" : undefined}
        >
          <Icon size={19} strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" />
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}
