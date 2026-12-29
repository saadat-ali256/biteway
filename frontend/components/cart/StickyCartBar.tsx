"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShoppingBag } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { CUSTOMER_CART_UPDATED_EVENT, getCachedCartSnapshot, getCart } from "@/services/cartService";
import type { CustomerCart } from "@/types/api";
import "@/components/restaurant/customization-ui.css";

const SHOW_ON_ROUTES = ["/", "/menu", "/restaurants", "/deals", "/search"];

function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function StickyCartBar() {
  const { user, loading } = useAuth();
  const pathname = usePathname() ?? "/";
  const [cart, setCart] = useState<CustomerCart | null>(null);
  const [bumping, setBumping] = useState(false);
  const prevCountRef = useRef(0);

  const visibleRoute = SHOW_ON_ROUTES.some((route) =>
    route === "/" ? pathname === "/" : pathname === route || pathname.startsWith(`${route}/`)
  );

  useEffect(() => {
    if (!visibleRoute || loading || !user || user.role !== "CUSTOMER") {
      setCart(null);
      return;
    }
    const cached = getCachedCartSnapshot();
    if (cached) {
      prevCountRef.current = cached.items.reduce((sum, entry) => sum + entry.quantity, 0);
      setCart(cached);
    }
    const controller = new AbortController();
    getCart(controller.signal).then(setCart).catch(() => undefined);

    const onUpdated = (event: Event) => {
      const updated = (event as CustomEvent<CustomerCart>).detail;
      if (updated && Array.isArray(updated.items)) {
        const nextCount = updated.items.reduce((sum, entry) => sum + entry.quantity, 0);
        if (nextCount !== prevCountRef.current) {
          setBumping(true);
          window.setTimeout(() => setBumping(false), 320);
        }
        prevCountRef.current = nextCount;
        setCart(updated);
      }
    };
    window.addEventListener(CUSTOMER_CART_UPDATED_EVENT, onUpdated);
    return () => {
      controller.abort();
      window.removeEventListener(CUSTOMER_CART_UPDATED_EVENT, onUpdated);
    };
    }, [loading, user?.id, user?.role, visibleRoute]);

  if (!visibleRoute || !cart || cart.items.length === 0) return null;
  const itemCount = cart.items.reduce((sum, entry) => sum + entry.quantity, 0);
  if (itemCount === 0) return null;

  return (
    <Link
      href="/cart"
      className={`bw-sticky-cart-bar${bumping ? " is-bumping" : ""}`}
      aria-label={`View cart, ${itemCount} items, subtotal ${formatMoney(cart.total)}`}
    >
      <span className="bw-sticky-cart-left">
        <span className="bw-sticky-cart-badge">{itemCount}</span>
        <span className="bw-sticky-cart-meta">
          <strong>{cart.restaurant?.name || "Your BiteWay order"}</strong>
          <small>{itemCount} {itemCount === 1 ? "item" : "items"} · Subtotal {formatMoney(cart.total)}</small>
        </span>
      </span>
      <span className="bw-sticky-cart-cta">
        <ShoppingBag size={15} className="bw-sticky-cart-icon" aria-hidden="true" />
        View Cart →
      </span>
    </Link>
  );
}
