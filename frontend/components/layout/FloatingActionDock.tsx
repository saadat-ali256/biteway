"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Headphones,
  MessageCircle,
  MessageSquareHeart,
  Plus,
  ShoppingCart,
  Sparkles,
  X
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { CUSTOMER_CART_UPDATED_EVENT, getCart } from "@/services/cartService";
import {
  COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT,
  COMMUNITY_NOTIFICATION_RECEIVED_EVENT,
  getUnreadCommunityNotificationCount
} from "@/services/communityService";
import { getPublicPlatformFeatures } from "@/services/marketplaceService";
import {
  BITEWAY_OPEN_AI_EVENT,
  BITEWAY_OPEN_CHAT_EVENT,
  openFoodAiBox,
  openLiveChatBox
} from "@/services/floatingDockEvents";
import type { CustomerCart } from "@/types/api";
import "@/components/chat/floating-chat-dock.css";

const AUTH_ROUTES = ["/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/admin/login"];
const CUSTOMER_AI_PREFIXES = [
  "/search",
  "/menu",
  "/restaurants",
  "/cart",
  "/checkout",
  "/orders",
  "/account",
  "/support",
  "/notifications",
  "/community",
  "/deals"
];

export function FloatingActionDock() {
  const pathname = usePathname() ?? "/";
  const { user, loading } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [cartBouncing, setCartBouncing] = useState(false);
  const [cartCount, setCartCount] = useState(0);
  const [communityUnread, setCommunityUnread] = useState(0);
  const [aiEnabled, setAiEnabled] = useState(true);

  const isAuthPage = AUTH_ROUTES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const isAdminPage = pathname.startsWith("/admin");
  const isRiderPage = pathname.startsWith("/rider");
  const isRestaurantWorkspace = pathname.startsWith("/restaurant/dashboard");
  const isWorkspace = isRiderPage || isRestaurantWorkspace;

  const isCustomerRoute =
    !isAdminPage &&
    !isWorkspace &&
    !isAuthPage &&
    (pathname === "/" || CUSTOMER_AI_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`)));

  useEffect(() => {
    if (!isCustomerRoute) return;
    const controller = new AbortController();
    getPublicPlatformFeatures(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setAiEnabled(res.features.aiFoodAssistantEnabled !== false);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [isCustomerRoute]);

  useEffect(() => {
    if (loading || !user || isWorkspace || isAdminPage) {
      setCartCount(0);
      setCommunityUnread(0);
      return;
    }

    let active = true;
    const controller = new AbortController();

    const updateCart = (cart: CustomerCart) => {
      const total = cart.items.reduce((sum, item) => sum + item.quantity, 0);
      if (active) setCartCount(total);
    };

    const onCartUpdated = (event: Event) => {
      const cart = (event as CustomEvent<CustomerCart>).detail;
      if (cart && Array.isArray(cart.items)) updateCart(cart);
    };

    const refreshCommunity = () => {
      void getUnreadCommunityNotificationCount(controller.signal)
        .then((count) => {
          if (active && !controller.signal.aborted) setCommunityUnread(count);
        })
        .catch(() => undefined);
    };

    window.addEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartUpdated);
    const onCartBounce = (event: Event) => {
      const cart = (event as CustomEvent<CustomerCart>).detail;
      if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) return;
      setCartBouncing(true);
      window.setTimeout(() => setCartBouncing(false), 450);
    };
    window.addEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartBounce);
    window.addEventListener(COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT, refreshCommunity);
    window.addEventListener(COMMUNITY_NOTIFICATION_RECEIVED_EVENT, refreshCommunity);

    void getCart(controller.signal).then(updateCart).catch(() => undefined);
    refreshCommunity();

    return () => {
      active = false;
      controller.abort();
      window.removeEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartUpdated);
      window.removeEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartBounce);
      window.removeEventListener(COMMUNITY_NOTIFICATION_COUNT_CHANGED_EVENT, refreshCommunity);
      window.removeEventListener(COMMUNITY_NOTIFICATION_RECEIVED_EVENT, refreshCommunity);
    };
  }, [isAdminPage, isWorkspace, loading, user]);

  useEffect(() => {
    const closeMenu = () => setMenuOpen(false);
    window.addEventListener(BITEWAY_OPEN_CHAT_EVENT, closeMenu);
    window.addEventListener(BITEWAY_OPEN_AI_EVENT, closeMenu);
    return () => {
      window.removeEventListener(BITEWAY_OPEN_CHAT_EVENT, closeMenu);
      window.removeEventListener(BITEWAY_OPEN_AI_EVENT, closeMenu);
    };
  }, []);

  if (isAdminPage || isAuthPage) return null;

  const showCart = !loading && Boolean(user) && !isWorkspace && pathname !== "/cart" && !pathname.startsWith("/checkout");
  const showAi = isCustomerRoute && aiEnabled;
  const showCommunity = !isWorkspace && pathname !== "/community";

  return (
    <>
      {menuOpen && (
        <button
          type="button"
          className="bw-dock-backdrop"
          aria-label="Close quick menu"
          onClick={() => setMenuOpen(false)}
        />
      )}

      <div className={`bw-dock-wrap${isRiderPage ? " is-rider-mobile" : ""}`}>
        {/* Cart button stays outside as requested */}
        {showCart && (
          <Link
            href="/cart"
            className={`bw-dock-cart-outside${cartBouncing ? " bw-cart-bounce" : ""}`}
            aria-label={`Open cart (${cartCount} items)`}
            title="Cart"
          >
            <ShoppingCart size={21} strokeWidth={2.2} aria-hidden="true" />
            <span className="bw-dock-cart-badge">{cartCount > 99 ? "99+" : cartCount}</span>
            <span className="bw-dock-tip" aria-hidden="true">Cart</span>
          </Link>
        )}

        {/* Vertical layered capsule speed-dial */}
        {menuOpen ? (
          <div className="bw-pill-stack" role="menu" aria-label="Quick tools and chats">
            <button
              type="button"
              className="bw-pill-seg bw-pill-close"
              aria-label="Close quick menu"
              onClick={() => setMenuOpen(false)}
            >
              <X size={23} strokeWidth={2.3} />
              <span className="bw-dock-tip" aria-hidden="true">Close</span>
            </button>

            <button
              type="button"
              className="bw-pill-seg bw-pill-l2"
              role="menuitem"
              aria-label="Live Chat"
              onClick={() => {
                setMenuOpen(false);
                openLiveChatBox();
              }}
            >
              <MessageCircle size={21} strokeWidth={2.1} />
              <span className="bw-dock-tip" aria-hidden="true">Live Chat</span>
            </button>

            <button
              type="button"
              className="bw-pill-seg bw-pill-l3"
              role="menuitem"
              aria-label="Support Chat"
              onClick={() => {
                setMenuOpen(false);
                openLiveChatBox({
                  channelType: isRiderPage
                    ? "RIDER_SUPPORT"
                    : isRestaurantWorkspace
                      ? "RESTAURANT_SUPPORT"
                      : "CUSTOMER_SUPPORT"
                });
              }}
            >
              <Headphones size={21} strokeWidth={2.1} />
              <span className="bw-dock-tip" aria-hidden="true">Support Chat</span>
            </button>

            {showAi && (
              <button
                type="button"
                className="bw-pill-seg bw-pill-l4"
                role="menuitem"
                aria-label="Food AI"
                onClick={() => {
                  setMenuOpen(false);
                  openFoodAiBox();
                }}
              >
                <Sparkles size={21} strokeWidth={2.1} />
                <span className="bw-dock-tip" aria-hidden="true">Food AI</span>
              </button>
            )}

            {showCommunity && (
              <Link
                href="/community"
                className="bw-pill-seg bw-pill-l5"
                role="menuitem"
                aria-label="Community"
                onClick={() => setMenuOpen(false)}
              >
                <MessageSquareHeart size={21} strokeWidth={2.1} />
                {communityUnread > 0 && (
                  <span className="bw-pill-mini-badge">{communityUnread > 99 ? "99+" : communityUnread}</span>
                )}
                <span className="bw-dock-tip" aria-hidden="true">Community</span>
              </Link>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="bw-pill-fab"
            aria-expanded={false}
            aria-haspopup="menu"
            aria-label="Open quick actions menu"
            onClick={() => setMenuOpen(true)}
          >
            <Plus size={24} strokeWidth={2.4} />
            {communityUnread > 0 && showCommunity && (
              <span className="bw-pill-mini-badge">{communityUnread > 99 ? "99+" : communityUnread}</span>
            )}
            <span className="bw-dock-tip" aria-hidden="true">Chat &amp; Tools</span>
          </button>
        )}
      </div>
    </>
  );
}
