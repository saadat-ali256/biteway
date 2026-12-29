"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { MapPin, Search, ShoppingBag } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import { formatConfirmedLocationSummary } from "@/services/locationService";
import { BrandLogo } from "@/components/layout/BrandLogo";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { CUSTOMER_CART_UPDATED_EVENT, getCachedCartSnapshot, getCart } from "@/services/cartService";
import { getPublicAnnouncement, type PlatformAnnouncement } from "@/services/marketplaceService";
import { useMobileDrawerEffect } from "@/utils/useMobileDrawerEffect";
import type { CustomerCart } from "@/types/api";

type NavigationIconName = "home" | "search" | "menu" | "restaurant" | "deals" | "community" | "track" | "chat" | "account" | "cart";

function NavigationIcon({ name }: { name: NavigationIconName }) {
  const icon = {
    home: <><path d="m3 10 9-7 9 7" /><path d="M5 9v12h14V9M9 21v-7h6v7" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
    restaurant: <><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
    deals: <><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V4h9l8.6 8.6a.6.6 0 0 1 0 .8Z" /><circle cx="7.5" cy="8" r="1" /></>,
    community: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>,
    track: <><path d="M3 7h11v11H3zM14 11h4l3 3v4h-7z" /><circle cx="7.5" cy="19" r="1.5" /><circle cx="17.5" cy="19" r="1.5" /></>,
    chat: <><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></>,
    account: <><circle cx="12" cy="8" r="3.5" /><path d="M4.5 21a7.5 7.5 0 0 1 15 0" /></>,
    cart: <><path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.5a2 2 0 0 0 2-1.6L21 8H6" /><circle cx="10" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></>
  }[name];

  return <svg className="navigation-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg>;
}

export function Header({ showSearch = true }: { showSearch?: boolean }) {
  const { user, loading } = useAuth();
  const { confirmedLocation, openLocationModal } = useCustomerLocation();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [drawerMounted, setDrawerMounted] = useState(false);
  const isHomePage = pathname === "/";
  const isCustomerRoute = isHomePage || (pathname === "/notifications" && user?.role === "CUSTOMER") || ["/search", "/chat", "/menu", "/restaurants", "/deals", "/community", "/cart", "/checkout", "/orders", "/account", "/support", "/login", "/register", "/forgot-password", "/reset-password", "/verify-email"].some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
  const [cartCount, setCartCount] = useState<number | null>(null);
  const [cartCountError, setCartCountError] = useState(false);
  const [announcement, setAnnouncement] = useState<PlatformAnnouncement | null>(null);
  const [announcementDismissed, setAnnouncementDismissed] = useState(false);
  const workspaceHref = user?.role === "SUPER_ADMIN" || user?.role === "ADMIN"
    ? "/admin/dashboard"
    : user?.role === "RIDER"
      ? "/rider/dashboard"
      : user?.role === "RESTAURANT_OWNER" || user?.role === "RESTAURANT"
        ? "/restaurant/dashboard"
        : "/account";
  const workspaceLabel = user?.role === "SUPER_ADMIN" || user?.role === "ADMIN"
    ? "Admin Dashboard"
    : user?.role === "RIDER"
      ? "Rider Dashboard"
      : user?.role === "RESTAURANT_OWNER" || user?.role === "RESTAURANT"
        ? "Owner Dashboard"
        : "Dashboard";
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const customerNavigation = [
    { label: "Home", href: "/", icon: "home" as const, active: pathname === "/" },
    { label: "Restaurants", href: "/restaurants", icon: "restaurant" as const, active: pathname === "/restaurants" },
    { label: "Menu", href: "/menu", icon: "menu" as const, active: pathname === "/menu" || pathname.startsWith("/restaurants/") },
    { label: "Deals", href: "/deals", icon: "deals" as const, active: pathname === "/deals" },
    { label: "Community", href: "/community", icon: "community" as const, active: pathname === "/community" || pathname.startsWith("/community/") },
    { label: "Orders", href: "/orders", icon: "track" as const, active: pathname.startsWith("/orders") }
  ];

  useMobileDrawerEffect(menuOpen, closeMenu, 921);

  useEffect(() => {
    if (!isHomePage) {
      setAnnouncement(null);
      return;
    }
    const controller = new AbortController();
    getPublicAnnouncement(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setAnnouncement(res.enabled && res.text.trim() ? res : null);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [isHomePage]);

  useEffect(() => {
    setDrawerMounted(true);
  }, []);

  useEffect(() => {
    closeMenu();
  }, [pathname]);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      setCartCount(0);
      setCartCountError(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    let updatedSinceLoad = false;
    const updateCount = (cart: CustomerCart) => {
      setCartCount(cart.items.reduce((count, item) => count + item.quantity, 0));
      setCartCountError(false);
    };
    const cachedCart = getCachedCartSnapshot();
    if (cachedCart) {
      updateCount(cachedCart);
    } else {
      setCartCount(null);
      setCartCountError(false);
    }
    const onCartUpdated = (event: Event) => {
      const cart = (event as CustomEvent<CustomerCart>).detail;
      if (cart && Array.isArray(cart.items)) {
        updatedSinceLoad = true;
        updateCount(cart);
      }
    };

    window.addEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartUpdated);
    getCart(controller.signal)
      .then((cart) => {
        if (active && !updatedSinceLoad) updateCount(cart);
      })
      .catch((requestError: unknown) => {
        if (active && !(requestError instanceof Error && requestError.name === "AbortError")) {
          setCartCountError(true);
        }
      });

    return () => {
      active = false;
      controller.abort();
      window.removeEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartUpdated);
    };
  }, [loading, user?.email, user?.role]);

  const accountHref = user ? workspaceHref : "/login";
  const accountLabel = user ? workspaceLabel : "Account";
  const cartLabel = cartCountError ? "Cart count unavailable" : `Cart${cartCount === null ? "" : `, ${cartCount} items`}`;
  const safeAnnouncementLink = announcement?.linkUrl && announcement.linkUrl.startsWith("/") && !announcement.linkUrl.startsWith("//")
    ? announcement.linkUrl
    : null;
  const mobileNavigation = [
    ...customerNavigation.map((item) => ({ ...item, href: item.href })),
    { label: "Cart", href: "/cart", icon: "cart" as const, active: pathname === "/cart" || pathname.startsWith("/checkout") },
    { label: "Search", href: "/search", icon: "search" as const, active: pathname === "/search" },
    ...(!loading && user
      ? [{ label: accountLabel, href: accountHref, icon: "account" as const, active: pathname === accountHref }]
      : [])
  ];

  const mobileDrawerOverlay = (
    <div className={`mobile-navigation-overlay${menuOpen ? " open" : ""}`} aria-hidden={!menuOpen} onClick={closeMenu}>
      <nav id="mobile-primary-navigation" className="mobile-navigation-drawer" aria-label="Mobile navigation" onClick={(event) => event.stopPropagation()}>
        <div className="mobile-navigation-heading">
          <Link className="mobile-navigation-logo" href="/" aria-label="BiteWay home" onClick={closeMenu}><BrandLogo className="mobile-brand-logo" pulse={loading} /></Link>
          <button className="mobile-navigation-close" type="button" aria-label="Close navigation menu" onClick={closeMenu}><span /></button>
        </div>
        <p className="mobile-navigation-caption">Good food is just a tap away</p>
        <div className="mobile-navigation-links">
          {mobileNavigation.map((item, index) => <Link
            aria-label={item.label}
            aria-current={item.active ? "page" : undefined}
            className={`mobile-navigation-link mobile-navigation-link-${index + 1}${item.active ? " current" : ""}`}
            href={item.href}
            key={item.label}
            onClick={closeMenu}
          >
            <span className="mobile-navigation-icon"><NavigationIcon name={item.icon} /></span>
            <span>{item.label}</span>
            <span className="mobile-navigation-arrow" aria-hidden="true">›</span>
          </Link>)}
        </div>
        {!loading && !user && (
          <div className="mobile-navigation-auth">
            <Link className="mobile-navigation-login" href="/login" onClick={closeMenu}>Login</Link>
            <Link className="mobile-navigation-signup" href="/register" onClick={closeMenu}>Sign Up</Link>
          </div>
        )}
      </nav>
    </div>
  );

  return <>
    {isHomePage && announcement && announcement.enabled && announcement.text.trim() && !announcementDismissed && (
      <div className={`bw-announcement-bar bw-announcement-${announcement.tone.toLowerCase()}`} role="region" aria-label="Platform announcement">
        <div className="bw-announcement-inner">
          <span className="bw-announcement-badge">{announcement.tone}</span>
          <span className="bw-announcement-text">{announcement.text}</span>
          {safeAnnouncementLink && <Link className="bw-announcement-link" href={safeAnnouncementLink}>Learn more →</Link>}
          <button type="button" className="bw-announcement-close" aria-label="Dismiss announcement" onClick={() => setAnnouncementDismissed(true)}>×</button>
        </div>
      </div>
    )}
    <header className={`header container home-header${isCustomerRoute ? " customer-header" : ""}`}>
      <Link className="logo" href="/" aria-label="BiteWay home" onClick={closeMenu}><BrandLogo className="header-brand-logo" pulse={loading} priority /></Link>
      <nav aria-label="Primary navigation" className="desktop-primary-navigation">
        {customerNavigation.map((item) => <Link aria-current={item.active ? "page" : undefined} className={item.active ? "current" : ""} href={item.href} key={item.label}>{item.label}</Link>)}
      </nav>
      <div className="headerActions">
        {isCustomerRoute && (
          <button
            type="button"
            className={`bw-header-loc-icon-btn bw-header-loc-pill${confirmedLocation ? " is-confirmed" : ""}`}
            onClick={openLocationModal}
            title={confirmedLocation ? `Delivering to: ${formatConfirmedLocationSummary(confirmedLocation)}` : "Set delivery location"}
            aria-label={confirmedLocation ? `Change delivery location (${formatConfirmedLocationSummary(confirmedLocation)})` : "Set delivery location"}
          >
            <MapPin size={15} aria-hidden="true" />
            <span className="bw-header-loc-text">
              {confirmedLocation
                ? (confirmedLocation.area || confirmedLocation.city || formatConfirmedLocationSummary(confirmedLocation))
                : "Set location"}
            </span>
            {confirmedLocation && <span className="bw-header-loc-dot" aria-hidden="true" />}
          </button>
        )}
        {isCustomerRoute && (
          <Link className="header-search" href="/search" aria-label="Search BiteWay">
            <Search size={18} aria-hidden="true" />
          </Link>
        )}
        {isCustomerRoute && (
          <Link className="bag" href="/cart" aria-label={cartLabel}>
            <ShoppingBag size={16} aria-hidden="true" />
            <span>Cart</span>
            {cartCount !== null && cartCount > 0 && (
              <span className="cart-count">{cartCount > 99 ? "99+" : cartCount}</span>
            )}
            {cartCountError && <span className="cart-count error" title="Cart count unavailable">!</span>}
          </Link>
        )}
        {!loading && !user && (
          <>
            <Link className="plain header-account" href="/login">Login</Link>
            <Link className="header-signup" href="/register">Sign Up</Link>
          </>
        )}
        {!loading && user && (
          <>
            <Link className="plain header-account" href={accountHref} aria-label={accountLabel}>
              <NavigationIcon name="account" />
              <span>{accountLabel}</span>
            </Link>
            <NotificationBell />
          </>
        )}
      </div>
      <button
        className="mobile-menu-toggle home-menu-toggle"
        type="button"
        aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
        aria-controls="mobile-primary-navigation"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((open) => !open)}
      ><span /><span /><span /></button>
    </header>
    {drawerMounted ? createPortal(mobileDrawerOverlay, document.body) : mobileDrawerOverlay}
  </>;
}
