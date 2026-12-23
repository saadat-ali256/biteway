"use client";

import { useState } from "react";
import { Sparkles, Star } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { AssetImage } from "@/components/common/AssetImage";
import { RestaurantMenuItemDialog } from "@/components/restaurant/RestaurantMenuItemDialog";
import type { RestaurantMenu, RestaurantMenuItem } from "@/types/api";
import { calculateMenuPriceBreakdown, formatConfiguredDiscountPercent } from "@/utils/discount";
import "@/components/restaurant/customization-ui.css";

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
  const [viewingItem, setViewingItem] = useState(false);
  const canOrder = !menu.restaurant.catalogPreview && !item.isSuggested && menu.restaurant.isAvailable && item.isAvailable;
  const startingPrice = item.hasVariableVariantPricing && typeof item.startingPriceCents === "number"
    ? item.startingPriceCents
    : item.price;
  const priceBreakdown = calculateMenuPriceBreakdown(startingPrice, item.discountPercent, item.activeDeal);
  const isCustomizable = Boolean(item.isCustomizable || (item.customizationGroups?.length ?? 0) > 0);

  return (
    <article className={`menu-product-card bw-card${canOrder ? "" : " unavailable"}`}>
      <button
        className="menu-product-image"
        type="button"
        aria-label={`Customize ${item.name} from ${menu.restaurant.name}`}
        onClick={() => setViewingItem(true)}
      >
        {item.imageUrl ? (
          <>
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
        ) : (
          <span aria-hidden="true">🍽️</span>
        )}
        {(item.activeDeal || item.isDeal || (item.discountPercent ?? 0) > 0) && (
          <span className="menu-product-deal-badge">
            {item.activeDeal
              ? dealBadge(item)
              : formatConfiguredDiscountPercent(item.discountPercent) ?? "DEAL"}
          </span>
        )}
        {!canOrder && (
          <span className="menu-product-unavailable bw-badge bw-status bw-status--unavailable">
            {menu.restaurant.catalogPreview ? "Preview — ordering disabled" : "Unavailable"}
          </span>
        )}
      </button>
      <div className="menu-product-body">
        <button className="menu-product-title" type="button" onClick={() => setViewingItem(true)}>{item.name}</button>
        <span className="menu-product-restaurant">{menu.restaurant.name}</span>
        <div className="bw-cust-badges">
          {isCustomizable && (
            <span className="bw-chip bw-chip--customizable">
              <Sparkles size={11} aria-hidden="true" /> Customizable
            </span>
          )}
          {item.isBestseller && <span className="bw-chip bw-chip--bestseller">Bestseller</span>}
          {item.rating && item.rating.reviewCount > 0 && (
            <span className="bw-chip bw-chip--rating">
              <Star size={11} fill="currentColor" aria-hidden="true" />
              {item.rating.averageRating.toFixed(1)} ({item.rating.reviewCount})
            </span>
          )}
        </div>
        {item.description && <p>{item.description}</p>}
        {item.activeDeal && <small className="menu-product-deal-title">{item.activeDeal.title}</small>}
        {item.activeDeal?.expiresAt && <small className="menu-product-deal-expiry">Ends {new Date(item.activeDeal.expiresAt).toLocaleDateString()}</small>}
        {item.previewLabel && <small className="menu-product-preview-disclosure">{item.previewLabel}</small>}
        <div className="menu-product-footer">
          <div>
            {item.hasVariableVariantPricing && (
              <span className="bw-price-starting">
                Starting from {price(priceBreakdown.finalPriceCents, menu.restaurant.catalogPreview)}
              </span>
            )}
            <strong className={item.activeDeal || priceBreakdown.itemDiscountCents > 0 ? "menu-product-deal-price" : ""}>
              {item.activeDeal?.discountType === "BUY_ONE_GET_ONE"
                ? `2 for ${price(priceBreakdown.itemDiscountedPriceCents, menu.restaurant.catalogPreview)}`
                : priceBreakdown.finalPriceCents < startingPrice
                  ? <><del>{price(startingPrice, menu.restaurant.catalogPreview)}</del> {price(priceBreakdown.finalPriceCents, menu.restaurant.catalogPreview)}</>
                  : item.isEstimated
                    ? `Estimated Price: ${price(startingPrice, menu.restaurant.catalogPreview)}`
                    : price(startingPrice, menu.restaurant.catalogPreview)}
            </strong>
          </div>
          {priceBreakdown.itemDiscountCents > 0 && (
            <small className="csp-inline-b5a64b611c01">
              {formatConfiguredDiscountPercent(item.discountPercent)} · Save {price(priceBreakdown.itemDiscountCents, menu.restaurant.catalogPreview)} per item
            </small>
          )}
          {priceBreakdown.dealDiscountCents > 0 && (
            <small className="csp-inline-b5a64b611c01">
              Additional offer · Save {price(priceBreakdown.dealDiscountCents, menu.restaurant.catalogPreview)} per item
            </small>
          )}
          <div className="csp-inline-1a730369c4ea">
            <button
              type="button"
              className="menu-product-add"
              aria-haspopup="dialog"
              disabled={!canOrder && !menu.restaurant.catalogPreview}
              onClick={() => setViewingItem(true)}
            >
              {!canOrder
                ? "Unavailable"
                : !user
                  ? "View & order"
                  : isCustomizable
                    ? "Customize & Add"
                    : "Add"}
            </button>
          </div>
        </div>
      </div>
      {viewingItem && <RestaurantMenuItemDialog menu={menu} item={item} onClose={() => setViewingItem(false)} />}
    </article>
  );
}
