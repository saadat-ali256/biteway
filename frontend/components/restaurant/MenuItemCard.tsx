"use client";

import { useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth/AuthProvider";
import { CartSwitchConfirmDialog, useCartSwitchConfirmation } from "@/components/cart/CartSwitchConfirmDialog";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { addCartItemFromRestaurant } from "@/services/cartService";
import { apiAssetUrl } from "@/services/apiClient";
import { AssetImage } from "@/components/common/AssetImage";
import { RestaurantMenuItemDialog } from "@/components/restaurant/RestaurantMenuItemDialog";
import type { RestaurantMenu, RestaurantMenuItem } from "@/types/api";
import { calculateMenuPriceBreakdown, formatConfiguredDiscountPercent } from "@/utils/discount";

function price(cents: number, isLahorePreview = false): string {
  if (isLahorePreview) {
    return `PKR ${new Intl.NumberFormat("en-PK", { maximumFractionDigits: 2 }).format(cents / 100)}`;
  }
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function dealBadge(item: RestaurantMenuItem): string {
  const deal = item.activeDeal;
  if (!deal) return "";
  if (deal.discountType === "BUY_ONE_GET_ONE") return "BUY 1 GET 1";
  return deal.discountType === "PERCENT" ? `${deal.discountValue}% OFF` : `${price(deal.discountValue)} OFF`;
}

export function MenuItemCard({ menu, item }: { menu: RestaurantMenu; item: RestaurantMenuItem }) {
  const { user } = useAuth();
  const cartSwitch = useCartSwitchConfirmation();
  const [viewingItem, setViewingItem] = useState(false);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const [cartError, setCartError] = useState("");
  const canOrder = !menu.restaurant.catalogPreview && !item.isSuggested && menu.restaurant.isAvailable && item.isAvailable;
  const priceBreakdown = calculateMenuPriceBreakdown(item.price, item.discountPercent, item.activeDeal);

  async function quickAdd() {
    if (!user || !canOrder || adding) return;
    setAdding(true);
    setCartError("");
    setAdded(false);
    try {
      const cart = await addCartItemFromRestaurant(item.id, 1, menu.restaurant.id, menu.restaurant.name, cartSwitch.confirmSwitch);
      if (cart) setAdded(true);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : "Unable to add item.");
    } finally {
      setAdding(false);
    }
  }

  return   <article className={`menu-product-card bw-card${canOrder ? "" : " unavailable"}`}>
    <button className="menu-product-image" type="button" aria-label={`View ${item.name} from ${menu.restaurant.name}`} onClick={() => setViewingItem(true)}>
      {item.imageUrl
        ? <>
          <AssetImage
            path={item.imageUrl}
            alt={item.isSuggested ? item.imageAltText || `Licensed stock photo illustrating ${item.name}; not confirmed by the restaurant` : item.name}
            loading="lazy"
            fallback={<span aria-hidden="true">🍽️</span>}
          />
          {item.isSuggested && item.imageSourceType === "LICENSED" && item.imageSourceUrl && (
            <span className="menu-product-image-credit">
              Licensed stock photo · Not restaurant-confirmed
            </span>
          )}
        </>
        : <span aria-hidden="true">🍽️</span>}
      {(item.activeDeal || item.isDeal || (item.discountPercent ?? 0) > 0) && (
        <span className="menu-product-deal-badge">
          {item.activeDeal
            ? dealBadge(item)
            : formatConfiguredDiscountPercent(item.discountPercent) ?? "DEAL"}
        </span>
      )}
      {!canOrder && <span className="menu-product-unavailable bw-badge bw-status bw-status--unavailable">{menu.restaurant.catalogPreview ? "Preview — ordering disabled" : "Unavailable"}</span>}
    </button>
    <div className="menu-product-body">
      <button className="menu-product-title" type="button" onClick={() => setViewingItem(true)}>{item.name}</button>
      <span className="menu-product-restaurant">{menu.restaurant.name}</span>
      {item.description && <p>{item.description}</p>}
      {item.activeDeal && <small className="menu-product-deal-title">{item.activeDeal.title}</small>}
      {item.activeDeal?.expiresAt && <small className="menu-product-deal-expiry">Ends {new Date(item.activeDeal.expiresAt).toLocaleDateString()}</small>}
      {item.previewLabel && <small className="menu-product-preview-disclosure">{item.previewLabel}</small>}
      <div className="menu-product-footer">
        <strong className={item.activeDeal || priceBreakdown.itemDiscountCents > 0 ? "menu-product-deal-price" : ""}>
          {item.activeDeal?.discountType === "BUY_ONE_GET_ONE"
            ? `2 for ${price(priceBreakdown.itemDiscountedPriceCents, menu.restaurant.catalogPreview)}`
            : priceBreakdown.finalPriceCents < item.price
              ? <><del>{price(item.price, menu.restaurant.catalogPreview)}</del> {price(priceBreakdown.finalPriceCents, menu.restaurant.catalogPreview)}</>
              : item.isEstimated ? `Estimated Price: ${price(item.price, menu.restaurant.catalogPreview)}` : price(item.price, menu.restaurant.catalogPreview)}
        </strong>
        {priceBreakdown.itemDiscountCents > 0 && (
          <small style={{ display: "block", color: "#0f766e", fontWeight: 700 }}>
            {formatConfiguredDiscountPercent(item.discountPercent)} · Save {price(priceBreakdown.itemDiscountCents, menu.restaurant.catalogPreview)} per item
          </small>
        )}
        {priceBreakdown.dealDiscountCents > 0 && (
          <small style={{ display: "block", color: "#0f766e", fontWeight: 700 }}>
            Additional offer · Save {price(priceBreakdown.dealDiscountCents, menu.restaurant.catalogPreview)} per item
          </small>
        )}
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          {user && canOrder && (
            adding ? (
              <button type="button" className="menu-product-add" disabled>
                <BiteWayLoading variant="button" message="Adding to cart" />
                Adding…
              </button>
            ) : added ? (
              <Link className="menu-product-add" href="/cart">View cart</Link>
            ) : (
              <button type="button" className="menu-product-add" onClick={() => void quickAdd()}>
                Add to cart
              </button>
            )
          )}
          <button type="button" className="menu-product-add" aria-haspopup="dialog" onClick={() => setViewingItem(true)}>
            View details
          </button>
        </div>
      </div>
      {cartError && <small style={{ display: "block", marginTop: 6, color: "#b91c1c" }}>{cartError}</small>}
    </div>
    {viewingItem && <RestaurantMenuItemDialog menu={menu} item={item} onClose={() => setViewingItem(false)} />}
    <CartSwitchConfirmDialog request={cartSwitch.request} onConfirm={cartSwitch.confirm} onCancel={cartSwitch.cancel} />
  </article>;
}
