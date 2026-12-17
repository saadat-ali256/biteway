"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { CartSwitchConfirmDialog, useCartSwitchConfirmation } from "@/components/cart/CartSwitchConfirmDialog";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { addCartItemFromRestaurant } from "@/services/cartService";
import { apiAssetUrl } from "@/services/apiClient";
import type { RestaurantMenu, RestaurantMenuItem } from "@/types/api";
import { calculateMenuPriceBreakdown, formatConfiguredDiscountPercent } from "@/utils/discount";

type Props = {
  menu: RestaurantMenu;
  item: RestaurantMenuItem;
  onClose: () => void;
};

function price(cents: number, isLahorePreview = false) {
  if (isLahorePreview) {
    return `PKR ${new Intl.NumberFormat("en-PK", { maximumFractionDigits: 2 }).format(cents / 100)}`;
  }
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function RestaurantMenuItemDialog({ menu, item, onClose }: Props) {
  const router = useRouter();
  const { user } = useAuth();
  const cartSwitch = useCartSwitchConfirmation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [quantity, setQuantity] = useState(1);
  const [addedQuantity, setAddedQuantity] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [failedImage, setFailedImage] = useState(false);
  const [failedRestaurantLogo, setFailedRestaurantLogo] = useState(false);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  async function addItem() {
    if (!user) {
      router.push("/login");
      return;
    }
    setAdding(true);
    setError("");
    setNotice("");
    try {
      const cart = await addCartItemFromRestaurant(item.id, quantity, menu.restaurant.id, menu.restaurant.name, cartSwitch.confirmSwitch);
      if (!cart) return;
      setAddedQuantity(quantity);
      setNotice(`${quantity} × ${item.name} added to your cart.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to add this item.");
    } finally {
      setAdding(false);
    }
  }

  const productImageUrl = item.imageUrl ? apiAssetUrl(item.imageUrl) : null;
  const restaurantLogoUrl = menu.restaurant.logoUrl ? apiAssetUrl(menu.restaurant.logoUrl) : null;
  const canOrder = !menu.restaurant.catalogPreview && !item.isSuggested && menu.restaurant.isAvailable && item.isAvailable;
  const priceBreakdown = calculateMenuPriceBreakdown(item.price, item.discountPercent, item.activeDeal);
  const totalPriceForQuantity = item.activeDeal?.discountType === "BUY_ONE_GET_ONE"
    ? (quantity - Math.floor(quantity / 2)) * priceBreakdown.itemDiscountedPriceCents
    : quantity * priceBreakdown.finalPriceCents;

  return <dialog
    ref={dialogRef}
    className="product-view-dialog"
    aria-labelledby="product-view-title"
    onCancel={(event) => {
      event.preventDefault();
      onClose();
    }}
    onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}
  >
    <div className="product-view-dialog-content">
      <div className="product-view-dialog-body">
        <button className="product-view-dialog-close" type="button" aria-label="Close product details" autoFocus onClick={onClose}><X size={18} strokeWidth={2.2} aria-hidden="true" /></button>
        <div className="product-view-dialog-image">
          {productImageUrl && !failedImage
            ? <>
              <img src={productImageUrl} alt={item.isSuggested ? item.imageAltText || `Licensed stock photo illustrating ${item.name}; not confirmed by the restaurant` : item.name} onError={() => setFailedImage(true)} />
              {item.isSuggested && item.imageSourceType === "LICENSED" && item.imageSourceUrl && (
                <a className="product-view-image-credit" href={item.imageSourceUrl} target="_blank" rel="noreferrer">
                  Licensed stock photo · Not restaurant-confirmed · Source
                </a>
              )}
            </>
            : <div className="product-view-image-fallback"><span aria-hidden="true">🍽️</span>{item.isSuggested && <small>Authentic product photo unavailable</small>}</div>}
        </div>
        <div className="product-view-dialog-details">
          <div className="product-view-title-row">
            <div>
              <span className="product-view-category">{item.category || "Menu"}</span>
              <h2 id="product-view-title">{item.name}</h2>
            </div>
            <strong>
              {item.activeDeal?.discountType === "BUY_ONE_GET_ONE"
                ? `2 for ${price(priceBreakdown.itemDiscountedPriceCents, menu.restaurant.catalogPreview)}`
                : priceBreakdown.finalPriceCents < item.price
                  ? <><del>{price(item.price, menu.restaurant.catalogPreview)}</del> {price(priceBreakdown.finalPriceCents, menu.restaurant.catalogPreview)}</>
                  : item.isEstimated ? `Estimated Price: ${price(item.price, menu.restaurant.catalogPreview)}` : price(item.price, menu.restaurant.catalogPreview)}
            </strong>
          </div>
          <Link
            className="product-view-restaurant"
            href={`/restaurants/${encodeURIComponent(menu.restaurant.id)}`}
            aria-label={`Open ${menu.restaurant.name} restaurant`}
          >
            <span>
              {restaurantLogoUrl && !failedRestaurantLogo
                ? <img src={restaurantLogoUrl} alt="" onError={() => setFailedRestaurantLogo(true)} />
                : menu.restaurant.name.slice(0, 1).toUpperCase()}
            </span>
            By {menu.restaurant.name}
          </Link>
          <section className="product-view-description">
            <h3>Description</h3>
            <p>{item.description || "No description provided."}</p>
            {item.previewLabel && <p><strong>{item.previewLabel}</strong></p>}
            {item.activeDeal && <p className="product-view-deal"><strong>{item.activeDeal.discountType === "BUY_ONE_GET_ONE"
              ? "BUY 1 GET 1"
              : item.activeDeal.discountType === "PERCENT"
                ? `${item.activeDeal.discountValue}% OFF`
                : `${price(item.activeDeal.discountValue)} OFF`}</strong> {item.activeDeal.title}</p>}
            {item.activeDeal?.expiresAt && <p>Offer ends {new Date(item.activeDeal.expiresAt).toLocaleString()}.</p>}
            {priceBreakdown.itemDiscountCents > 0 && (
              <p><strong>Item discount:</strong> {formatConfiguredDiscountPercent(item.discountPercent)} · Save {price(priceBreakdown.itemDiscountCents, menu.restaurant.catalogPreview)} per item.</p>
            )}
            {priceBreakdown.dealDiscountCents > 0 && (
              <p><strong>Additional offer:</strong> Save {price(priceBreakdown.dealDiscountCents, menu.restaurant.catalogPreview)} per item.</p>
            )}
            {item.spiceLevel && item.spiceLevel !== "NONE" && <p><strong>Spice level:</strong> {item.spiceLevel}</p>}
            {(item.dietaryTags ?? []).length > 0 && <p><strong>Dietary:</strong> {(item.dietaryTags ?? []).join(", ")}</p>}
            {(item.ingredients ?? []).length > 0 && <p><strong>Ingredients:</strong> {(item.ingredients ?? []).join(", ")}</p>}
            {(item.allergens ?? []).length > 0 && <p><strong>Allergens:</strong> {(item.allergens ?? []).join(", ")}</p>}
            {(item.addons ?? []).length > 0 && (
              <div>
                <strong>Available add-ons:</strong>{" "}
                {(item.addons ?? []).map((a) => `${a.name} (+${price(a.priceCents, menu.restaurant.catalogPreview)})`).join(", ")}
              </div>
            )}
          </section>
          <div className="product-view-meta">
            <span>{menu.restaurant.catalogPreview ? "Preview only — not orderable" : canOrder ? "Available to order" : menu.restaurant.isAvailable ? "Currently unavailable" : "Restaurant is closed"}</span>
            <span>{menu.restaurant.catalogPreview ? "Restaurant participation not confirmed" : "Delivery or pickup at checkout"}</span>
          </div>
          {notice && <p className="product-view-notice" role="status">{notice}</p>}
          {error && <p className="product-view-error" role="alert">{error}</p>}
        </div>
      </div>
      <div className="product-view-dialog-footer">
        {user ? (
          <>
            <div className="product-view-quantity" aria-label="Quantity">
              <button type="button" aria-label="Decrease quantity" disabled={quantity <= 1 || adding} onClick={() => setQuantity((current) => Math.max(1, current - 1))}>−</button>
              <output aria-live="polite">{quantity}</output>
              <button type="button" aria-label="Increase quantity" disabled={quantity >= 100 || adding} onClick={() => setQuantity((current) => Math.min(100, current + 1))}>+</button>
            </div>
            {addedQuantity === quantity
              ? <Link className="product-view-add" href="/cart" style={{ textDecoration: "none" }}>
                <span>{price(totalPriceForQuantity, menu.restaurant.catalogPreview)}</span>
                <strong>View cart</strong>
              </Link>
              : <button className="product-view-add" type="button" disabled={!canOrder || adding} onClick={() => void addItem()}>
                <span>{price(totalPriceForQuantity, menu.restaurant.catalogPreview)}</span>
                <strong>{adding && <BiteWayLoading variant="button" message="Adding to cart" />}{adding ? "Adding…" : "Add to cart"}</strong>
              </button>}
          </>
        ) : (
          <Link className="product-view-add" href="/login" style={{ textDecoration: "none", width: "100%", justifyContent: "center" }}>
            <strong>Login to add to cart</strong>
          </Link>
        )}
      </div>
    </div>
    <CartSwitchConfirmDialog request={cartSwitch.request} onConfirm={cartSwitch.confirm} onCancel={cartSwitch.cancel} />
  </dialog>;
}
