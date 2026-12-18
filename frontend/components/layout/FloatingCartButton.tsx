"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ShoppingCart } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { CUSTOMER_CART_UPDATED_EVENT, getCart } from "@/services/cartService";
import type { CustomerCart } from "@/types/api";

export function FloatingCartButton() {
  const pathname = usePathname();
  const { user, loading } = useAuth();
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (loading || !user) {
      setCount(0);
      return;
    }

    let active = true;
    const controller = new AbortController();
    const updateCount = (cart: CustomerCart) => {
      const total = cart.items.reduce((sum, item) => sum + item.quantity, 0);
      if (active) setCount(total);
    };

    const onCartUpdated = (event: Event) => {
      const cart = (event as CustomEvent<CustomerCart>).detail;
      if (cart && Array.isArray(cart.items)) {
        updateCount(cart);
      }
    };

    window.addEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartUpdated);
    getCart(controller.signal)
      .then(updateCount)
      .catch(() => undefined);

    return () => {
      active = false;
      controller.abort();
      window.removeEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartUpdated);
    };
  }, [loading, user?.email, user?.role]);

  if (loading || !user) return null;
  if (
    pathname.startsWith("/admin") ||
    pathname.startsWith("/rider") ||
    pathname.startsWith("/restaurant/dashboard") ||
    pathname === "/cart" ||
    pathname.startsWith("/checkout")
  ) {
    return null;
  }

  return (
    <Link
      href="/cart"
      className="bw-floating-cart-btn"
      aria-label={`Open cart (${count} items)`}
      title="Open Cart"
    >
      <ShoppingCart size={22} strokeWidth={2.1} aria-hidden="true" />
      <span className="bw-floating-cart-badge">{count > 99 ? "99+" : count}</span>
    </Link>
  );
}
