"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Header } from "@/components/layout/Header";
import { CustomerStateBanner, SkeletonCardGrid, SkeletonTwoColumnLayout } from "@/components/loading/CustomerSkeletons";
import { MenuItemCard } from "@/components/restaurant/MenuItemCard";
import { RestaurantMenuItemDialog } from "@/components/restaurant/RestaurantMenuItemDialog";
import { OrderItemSnapshotBreakdown } from "@/components/orders/OrderItemSnapshotBreakdown";
import { useAuth } from "@/components/auth/AuthProvider";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import {
  addCartItem,
  clearCart,
  confirmCartPrices,
  CUSTOMER_CART_AUTO_CLEARED_EVENT,
  CUSTOMER_CART_UPDATED_EVENT,
  getCachedCartSnapshot,
  getCart,
  publishCart,
  removeCartItem,
  updateCartItem
} from "@/services/cartService";
import "@/components/restaurant/customization-ui.css";
import { getRestaurantMenuCatalog } from "@/services/menuCatalogService";
import { getRestaurantPage, getRestaurantMenu } from "@/services/restaurantService";
import { apiAssetUrl } from "@/services/apiClient";
import { AssetImage } from "@/components/common/AssetImage";
import { getPlatformConfig, type PlatformConfig } from "@/services/marketplaceService";
import type { CustomerCart, RestaurantMenu, RestaurantMenuItem } from "@/types/api";
import { formatConfiguredDiscountPercent, formatPercentOff } from "@/utils/discount";
import styles from "./CartPage.module.css";

interface RecommendedDish {
  menu: RestaurantMenu;
  item: RestaurantMenuItem;
}

function price(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export default function CartPage() {
  const router = useRouter();
  const { user, loading: sessionLoading } = useAuth();
  const { confirmedLocation } = useCustomerLocation();
  const [cart, setCart] = useState<CustomerCart | null>(() => getCachedCartSnapshot());
  const [autoClearedNotice, setAutoClearedNotice] = useState("");
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig | null>(null);
  const [loading, setLoading] = useState(() => !getCachedCartSnapshot());
  const [platformConfigLoading, setPlatformConfigLoading] = useState(true);
  const [platformConfigError, setPlatformConfigError] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [cartRetry, setCartRetry] = useState(0);
  const cartMutationSeqRef = useRef(0);
  const [editingCartLine, setEditingCartLine] = useState<CustomerCart["items"][number] | null>(null);
  const [undoItem, setUndoItem] = useState<{
    name: string;
    menuItemId: string;
    quantity: number;
    selections: Array<{ groupId: string; optionId: string }>;
    specialInstructions: string;
  } | null>(null);
  const [recommendations, setRecommendations] = useState<RecommendedDish[]>([]);
  const [recommendationsLoading, setRecommendationsLoading] = useState(false);
  const [recommendationsError, setRecommendationsError] = useState("");
  const [recommendationsRetry, setRecommendationsRetry] = useState(0);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login?next=%2Fcart");
      return;
    }

    const controller = new AbortController();
    const cachedCart = getCachedCartSnapshot();
    if (cachedCart) {
      setCart(cachedCart);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setPlatformConfigLoading(true);
    setPlatformConfigError("");
    setError("");
    getCart(controller.signal)
      .then((freshCart) => {
        if (!controller.signal.aborted) setCart(freshCart);
      })
      .catch((requestError: unknown) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load your cart.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    getPlatformConfig(controller.signal)
      .then(setPlatformConfig)
      .catch((requestError: unknown) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setPlatformConfigError(requestError instanceof Error
            ? requestError.message
            : "Unable to load the delivery fee. Please refresh and try again.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setPlatformConfigLoading(false);
      });
    router.prefetch("/checkout");
    return () => controller.abort();
  }, [cartRetry, router, sessionLoading, user]);

  useEffect(() => {
    function onCartUpdated(event: Event) {
      const updatedCart = (event as CustomEvent<CustomerCart>).detail;
      if (updatedCart && Array.isArray(updatedCart.items)) {
        setCart(updatedCart);
        if (updatedCart.items.length > 0) setAutoClearedNotice("");
      }
    }

    function onCartAutoCleared(event: Event) {
      const detail = (event as CustomEvent<{ reason?: string | null; previousRestaurantName?: string | null }>).detail;
      const name = detail?.previousRestaurantName ? `${detail.previousRestaurantName} does not deliver` : "Selected restaurant does not deliver";
      setAutoClearedNotice(detail?.reason || `${name} to your new delivery location, so your cart was automatically emptied.`);
    }

    window.addEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartUpdated);
    window.addEventListener(CUSTOMER_CART_AUTO_CLEARED_EVENT, onCartAutoCleared);
    return () => {
      window.removeEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartUpdated);
      window.removeEventListener(CUSTOMER_CART_AUTO_CLEARED_EVENT, onCartAutoCleared);
    };
  }, []);

  const hasCart = cart !== null;
  const cartRestaurantId = cart?.restaurant?.id ?? null;
  const cartItemIds = cart?.items.map((item) => item.menuItemId).sort().join(",") ?? "";
  const deliveryFeeCents = platformConfig?.deliveryFeeCents ?? null;
  const platformFeeCents = platformConfig
    ? Math.round((cart?.subtotal ?? 0) * platformConfig.platformFeePercent / 100)
    : null;
  const orderTotalCents = cart && deliveryFeeCents !== null && platformFeeCents !== null
    ? Math.max(0, cart.subtotal + deliveryFeeCents + platformFeeCents - (cart.discountCents ?? 0))
    : null;
  const itemSavingsCents = cart?.items.reduce((sum, item) => sum + (item.itemDiscountCents ?? 0), 0) ?? 0;
  const totalSavingsCents = itemSavingsCents + (cart?.discountCents ?? 0);

  useEffect(() => {
    if (!hasCart) return;

    const controller = new AbortController();
    const selectedItemIds = new Set(cartItemIds.split(",").filter(Boolean));
    setRecommendationsLoading(true);
    setRecommendationsError("");

    const loadRecommendations = async () => {
      if (cartRestaurantId) {
        const menu = await getRestaurantMenu(cartRestaurantId, controller.signal);
        return menu.items
          .filter((item) => item.isAvailable && !selectedItemIds.has(item.id))
          .map((item) => ({ menu, item }))
          .slice(0, 4);
      }

      const { restaurants } = await getRestaurantPage(
        {
          limit: 4,
          sortBy: "createdAt",
          sortOrder: "desc",
          ...(confirmedLocation ? { latitude: confirmedLocation.latitude, longitude: confirmedLocation.longitude } : {})
        },
        controller.signal
      );
      const catalog = await getRestaurantMenuCatalog(restaurants, controller.signal);
      if (catalog.failedRestaurantNames.length > 0) {
        setRecommendationsError(`Some menus could not be loaded: ${catalog.failedRestaurantNames.join(", ")}.`);
      }
      return catalog.menus
        .flatMap((menu) => menu.items
          .filter((item) => menu.restaurant.isAvailable && item.isAvailable && !selectedItemIds.has(item.id))
          .map((item) => ({ menu, item })))
        .slice(0, 4);
    };

    loadRecommendations()
      .then((items) => {
        if (!controller.signal.aborted) setRecommendations(items);
      })
      .catch((requestError: unknown) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setRecommendationsError(requestError instanceof Error ? requestError.message : "Recommended dishes could not be loaded.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setRecommendationsLoading(false);
      });

    return () => controller.abort();
  }, [cartItemIds, cartRestaurantId, confirmedLocation, hasCart, recommendationsRetry]);

  async function changeItem(id: string, operation: () => Promise<CustomerCart>, optimisticCart?: CustomerCart | null) {
    const seq = ++cartMutationSeqRef.current;
    const rollbackCart = cart;
    setError("");
    if (optimisticCart) {
      setCart(optimisticCart);
      publishCart(optimisticCart);
    } else {
      setBusy(id);
    }
    try {
      const serverCart = await operation();
      if (seq === cartMutationSeqRef.current) {
        setCart(serverCart);
      }
    } catch (requestError) {
      if (seq === cartMutationSeqRef.current && rollbackCart) {
        setCart(rollbackCart);
        publishCart(rollbackCart);
      }
      setError(requestError instanceof Error ? requestError.message : "Unable to update your cart.");
    } finally {
      if (!optimisticCart) setBusy("");
    }
  }

  function buildOptimisticCartWithQty(current: CustomerCart, lineId: string, nextQty: number): CustomerCart {
    const nextItems = current.items.map((entry) => {
      if (entry.lineId !== lineId) return entry;
      const unit = entry.discountedUnitPrice ?? entry.unitPrice;
      const prevQty = Math.max(1, entry.quantity);
      const nextLineTotal = typeof unit === "number" ? unit * nextQty : entry.lineTotal;
      const nextItemDiscount = Math.round(((entry.itemDiscountCents ?? 0) / prevQty) * nextQty);
      return {
        ...entry,
        quantity: nextQty,
        lineTotal: nextLineTotal,
        itemDiscountCents: nextItemDiscount
      };
    });
    const nextSubtotal = nextItems.reduce((sum, entry) => sum + (entry.lineTotal ?? 0), 0);
    return {
      ...current,
      items: nextItems,
      subtotal: nextSubtotal,
      total: Math.max(0, nextSubtotal - (current.discountCents ?? 0))
    };
  }

  function buildOptimisticCartRemoved(current: CustomerCart, lineId: string): CustomerCart {
    const nextItems = current.items.filter((entry) => entry.lineId !== lineId);
    const nextSubtotal = nextItems.reduce((sum, entry) => sum + (entry.lineTotal ?? 0), 0);
    return {
      ...current,
      ...(nextItems.length === 0 ? { restaurant: null } : {}),
      items: nextItems,
      subtotal: nextSubtotal,
      total: nextItems.length === 0 ? 0 : Math.max(0, nextSubtotal - (current.discountCents ?? 0)),
      isValid: nextItems.length > 0 && nextItems.every((entry) => entry.isAvailable)
    };
  }

  function buildOptimisticEmptyCart(current: CustomerCart): CustomerCart {
    return {
      ...current,
      restaurant: null,
      items: [],
      subtotal: 0,
      discountCents: 0,
      priceChanges: [],
      hasPriceChanges: false,
      appliedOffer: null,
      total: 0,
      isValid: false
    };
  }

  if (sessionLoading || loading) {
    return (
      <main className={`commerce-page ${styles.cartPage}`} aria-busy="true">
        <Header showSearch />
        <div className={styles.shell}>
          <div className="bw-skel-line bw-skel-line--short bw-shimmer" />
          <SkeletonTwoColumnLayout />
        </div>
      </main>
    );
  }

  return <main className={`commerce-page ${styles.cartPage}`}>
    <Header showSearch />
    <div className={styles.shell}>
      <nav className={styles.breadcrumbs} aria-label="Breadcrumb">
        <Link href="/">Home</Link><span aria-hidden="true">/</span><span aria-current="page">Cart</span>
      </nav>

      <section className={styles.hero} aria-labelledby="cart-title">
        <div className={styles.heroCopy}>
          <span className={styles.eyebrow}>MADE FOR YOUR CRAVINGS</span>
          <h1 id="cart-title">YOUR CART</h1>
          <p>Your favourite food is just one step away!</p>
          <Link className={styles.browseLink} href="/menu">Continue browsing <span aria-hidden="true">→</span></Link>
        </div>
        <div className={styles.heroArtwork} aria-hidden="true">
          <img src="/images/biteway-carousel-burger.svg" alt="" />
          <span className={styles.heroBadge}>Fresh picks<br /><strong>just for you</strong></span>
        </div>
      </section>

      {error && <p className={styles.error} role="alert">{error}</p>}
      {autoClearedNotice && <p className={styles.error} role="status">{autoClearedNotice}</p>}
      {!cart
        ? <section className={styles.loadError}>
          <h2>We couldn’t load your cart</h2>
          <p>Please try again. Your saved cart has not been changed.</p>
          <button type="button" className={styles.secondaryButton} onClick={() => setCartRetry((c) => c + 1)}>Try again</button>
        </section>
        : <>
          {cart.restaurant?.isAvailable === false && <p className={styles.error} role="status">This restaurant is not accepting new orders right now.</p>}
          {platformConfigError && <p className={styles.error} role="alert">Delivery fee couldn’t be loaded: {platformConfigError} Refresh the cart before checkout.</p>}
          {cart.hasPriceChanges && cart.priceChanges && cart.priceChanges.length > 0 && (
            <div className="bw-price-change-banner" role="status">
              <strong>Menu prices updated since you added items to your cart</strong>
              {cart.priceChanges.map((change) => (
                <small key={change.lineId}>
                  {change.name}: {price(change.previousUnitPriceCents)} → <strong>{price(change.currentUnitPriceCents)}</strong> each
                </small>
              ))}
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void changeItem("confirm-prices", () => confirmCartPrices())}
              >
                Acknowledge updated prices
              </button>
            </div>
          )}
          {undoItem && (
            <div className="bw-undo-toast" role="status">
              <span>Removed <strong>{undoItem.name}</strong> from your cart.</span>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void changeItem("undo-remove", async () => {
                  const restored = await addCartItem(undoItem.menuItemId, undoItem.quantity, {
                    ...(undoItem.selections.length ? { selections: undoItem.selections } : {}),
                    ...(undoItem.specialInstructions ? { specialInstructions: undoItem.specialInstructions } : {})
                  });
                  setUndoItem(null);
                  return restored;
                })}
              >
                Undo
              </button>
            </div>
          )}

          {!cart.items.length
            ? <section className={styles.emptyCart}>
              <img src="/images/biteway-carousel-burger.svg" alt="" />
              <span className={styles.eyebrow}>A LITTLE ROOM FOR SOMETHING DELICIOUS</span>
              <h2>Your cart is feeling lonely!</h2>
              <p>Discover delicious meals and add your favourites.</p>
              <Link className={styles.primaryButton} href="/menu">EXPLORE MENU <span aria-hidden="true">→</span></Link>
            </section>
            : <>
              {deliveryFeeCents === 0 && <div className={styles.deliveryBanner}>
                <span aria-hidden="true">✦</span>
                <p><strong>Good news!</strong> No delivery fee has been added to this order.</p>
              </div>}
              {deliveryFeeCents !== null && deliveryFeeCents > 0 && <div className={styles.deliveryBanner}>
                <span aria-hidden="true">✦</span>
                <p><strong>Delivery fee:</strong> {price(deliveryFeeCents)} is included in your estimated total.</p>
              </div>}

              <div className={styles.cartLayout}>
                <section className={styles.itemsSection} aria-labelledby="cart-items-title">
                  <div className={styles.sectionHeading}>
                    <div>
                      <span className={styles.eyebrow}>{cart.restaurant?.name || "YOUR ORDER"}</span>
                      <h2 id="cart-items-title">Your items <span>({cart.items.length})</span></h2>
                    </div>
                    <Link href="/menu">Add more <span aria-hidden="true">+</span></Link>
                  </div>

                  <div className={styles.itemList} aria-busy={!!busy}>
                    {cart.items.map((item) => <article
                      className={`${styles.cartItem} ${!item.isAvailable ? styles.unavailable : ""}`}
                      key={item.lineId || item.menuItemId}
                    >
                      <div className={styles.itemImage}>
                        {item.imageUrl
                          ? <AssetImage path={item.imageUrl} alt="" fallback={<span aria-hidden="true">🍽️</span>} />
                          : <span aria-hidden="true">🍽️</span>}
                      </div>
                      <div className={styles.itemInfo}>
                        <span className={styles.itemCategory}>{item.category || "BITEWAY FAVOURITE"}</span>
                        <h3>{item.name}</h3>
                        <p>{item.description || (item.isAvailable ? "Made fresh for your order." : "This item is no longer available.")}</p>
                        <OrderItemSnapshotBreakdown
                          basePriceCents={item.basePriceCents}
                          selectedOptions={(item.selections ?? []).map((sel) => ({
                            name: sel.groupName,
                            value: sel.optionName,
                            additionalPrice: sel.priceCents
                          }))}
                          specialInstructions={item.specialInstructions}
                          quantity={item.quantity}
                          unitPriceCents={item.unitPrice ?? 0}
                        />
                        {item.priceChanged && item.previousUnitPriceCents != null && item.unitPrice !== null && (
                          <small className={styles.error}>
                            Price changed: {price(item.previousUnitPriceCents)} → {price(item.unitPrice)} each
                          </small>
                        )}
                        {item.unitPrice === null
                          ? <strong className={styles.itemPrice}>Price unavailable</strong>
                          : <div>
                            <strong className={styles.itemPrice}>
                              {(item.itemDiscountCents ?? 0) > 0 || (item.discountCents ?? 0) > 0
                                ? <><s>{price(item.originalUnitPrice ?? item.unitPrice)}</s> {price(item.discountedUnitPrice ?? item.unitPrice)}</>
                                : price(item.unitPrice)}
                            </strong>
                            {(item.itemDiscountCents ?? 0) > 0 && (
                              <small>{`${price(item.itemDiscountCents ?? 0)} saved · ${formatConfiguredDiscountPercent(item.discountPercent)}`}</small>
                            )}
                            {(item.discountCents ?? 0) > 0 && (
                              <small>{`${price(item.discountCents ?? 0)} saved · ${formatPercentOff(item.discountCents ?? 0, (item.unitPrice ?? 0) * item.quantity)}`}</small>
                            )}
                          </div>}
                        {!item.isAvailable && (
                          <small className={styles.error}>
                            {item.unavailabilityReason || "Unavailable — edit customization or remove this item to continue."}
                          </small>
                        )}
                      </div>
                      <div className={styles.itemControls}>
                        <div className={styles.quantity} aria-label={`Quantity for ${item.name}`}>
                          <button
                            type="button"
                            aria-label={`Decrease ${item.name} quantity`}
                            disabled={!!busy || !item.isAvailable || item.quantity <= 1}
                            onClick={() => void changeItem(
                              item.lineId,
                              () => updateCartItem(item.lineId, item.quantity - 1),
                              buildOptimisticCartWithQty(cart, item.lineId, item.quantity - 1)
                            )}
                          >−</button>
                          <output aria-live="polite">{item.quantity}</output>
                          <button
                            type="button"
                            aria-label={`Increase ${item.name} quantity`}
                            disabled={!!busy || !item.isAvailable || item.quantity >= 100}
                            onClick={() => void changeItem(
                              item.lineId,
                              () => updateCartItem(item.lineId, item.quantity + 1),
                              buildOptimisticCartWithQty(cart, item.lineId, item.quantity + 1)
                            )}
                          >+</button>
                        </div>
                        <strong className={styles.lineTotal}>{item.lineTotal === null ? "—" : price(item.lineTotal)}</strong>
                        {((item.customizationGroups?.length ?? 0) > 0 || Boolean(item.specialInstructions)) && item.basePriceCents != null && (
                          <button
                            type="button"
                            className={styles.secondaryButton}
                            disabled={!!busy}
                            onClick={() => setEditingCartLine(item)}
                          >Edit customization</button>
                        )}
                        <button
                          type="button"
                          className={styles.removeButton}
                          disabled={!!busy}
                          onClick={() => void changeItem(
                            item.lineId,
                            async () => {
                              const updated = await removeCartItem(item.lineId);
                              if (item.isAvailable) {
                                setUndoItem({
                                  name: item.name,
                                  menuItemId: item.menuItemId,
                                  quantity: item.quantity,
                                  selections: (item.selections ?? []).map((s) => ({ groupId: s.groupId, optionId: s.optionId })),
                                  specialInstructions: item.specialInstructions ?? ""
                                });
                              }
                              return updated;
                            },
                            buildOptimisticCartRemoved(cart, item.lineId)
                          )}
                        >Remove</button>
                      </div>
                    </article>)}
                  </div>
                  <button
                    type="button"
                    className={styles.clearButton}
                    disabled={!!busy}
                    onClick={() => void changeItem("clear", clearCart, buildOptimisticEmptyCart(cart))}
                  >Clear cart</button>
                </section>

                <aside className={styles.summary} aria-labelledby="order-summary-title">
                  <span className={styles.eyebrow}>ALMOST THERE</span>
                  <h2 id="order-summary-title">Order summary</h2>
                  <div className={styles.summaryLine}><span>Subtotal after item discounts</span><strong>{price(cart.subtotal)}</strong></div>
                  {itemSavingsCents > 0 && <div className={styles.summaryLine}>
                    <span>Product savings</span>
                    <strong>{price(itemSavingsCents)}</strong>
                  </div>}
                  <div className={styles.summaryLine}>
                    <span>Delivery fee</span>
                    <strong>{deliveryFeeCents === null
                      ? platformConfigLoading ? "Loading…" : "Unavailable"
                      : deliveryFeeCents === 0 ? "Free" : price(deliveryFeeCents)}</strong>
                  </div>
                  {platformConfig && platformConfig.platformFeePercent > 0 && <div className={styles.summaryLine}>
                    <span>Platform fee ({platformConfig.platformFeePercent}%)</span>
                    <strong>{price(platformFeeCents ?? 0)}</strong>
                  </div>}
                  {(cart.discountCents ?? 0) > 0 && <div className={styles.summaryLine}>
                    <span>{cart.appliedOffer?.title || "Offer"} savings</span>
                    <strong>{price(cart.discountCents ?? 0)} · {formatPercentOff(cart.discountCents ?? 0, cart.appliedOffer?.originalSubtotalCents ?? cart.subtotal)}</strong>
                  </div>}
                  {totalSavingsCents > 0 && <div className={styles.summaryLine}>
                    <span>Total saved</span>
                    <strong>{price(totalSavingsCents)}</strong>
                  </div>}
                  <div className={styles.summaryTotal}><span>Total</span><strong>{orderTotalCents === null ? "—" : price(orderTotalCents)}</strong></div>
                  {!cart.isValid && <p className={styles.error}>
                    {cart.restaurant?.isAvailable === false
                      ? "Checkout is unavailable while this restaurant is closed."
                      : "Remove unavailable items before checkout."}
                  </p>}
                  <Link
                    className={`${styles.checkoutButton} ${!cart.isValid || !platformConfig ? styles.disabled : ""}`}
                    aria-disabled={!cart.isValid || !platformConfig}
                    href={cart.isValid && platformConfig ? "/checkout" : "#"}
                    onClick={(event) => {
                      if (!cart.isValid || !platformConfig) event.preventDefault();
                    }}
                  >PROCEED TO CHECKOUT <span aria-hidden="true">→</span></Link>
                  <p className={styles.secureNote}><span aria-hidden="true">✓</span> Secure checkout · Your order total is calculated by BiteWay.</p>
                </aside>
              </div>
            </>}
        </>}

      <section className={styles.recommendations} aria-labelledby="recommendations-title">
        <div className={styles.sectionHeading}>
          <div>
            <span className={styles.eyebrow}>A FEW MORE GOOD THINGS</span>
            <h2 id="recommendations-title">You May Also Like</h2>
          </div>
          <Link href="/menu">Explore menu <span aria-hidden="true">→</span></Link>
        </div>
        {recommendationsLoading && <SkeletonCardGrid count={4} columns={4} compact />}
        {recommendationsError && (
          <CustomerStateBanner
            title="Recommendations could not be loaded"
            message={recommendationsError}
            onRetry={() => setRecommendationsRetry((retry) => retry + 1)}
          />
        )}
        {!recommendationsLoading && recommendations.length > 0 && <div className={styles.recommendationGrid}>
          {recommendations.map(({ menu, item }) => <MenuItemCard key={`${menu.restaurant.id}-${item.id}`} menu={menu} item={item} />)}
        </div>}
        {!recommendationsLoading && !recommendationsError && recommendations.length === 0 && <p className={styles.recommendationStatus}>No recommendations are available right now.</p>}
      </section>

    </div>
    {editingCartLine && cart?.restaurant && editingCartLine.basePriceCents != null && (
      <RestaurantMenuItemDialog
        menu={{
          restaurant: {
            id: cart.restaurant.id,
            name: cart.restaurant.name,
            description: null,
            address: cart.restaurant.address,
            cuisineCategory: cart.restaurant.cuisineCategory,
            operatingHours: null,
            status: cart.restaurant.status,
            isAvailable: cart.restaurant.isAvailable,
            logoUrl: null,
            coverImageUrl: null
          },
          items: []
        }}
        item={{
          id: editingCartLine.menuItemId,
          name: editingCartLine.name,
          description: editingCartLine.description,
          category: editingCartLine.category,
          price: editingCartLine.basePriceCents,
          isAvailable: true,
          discountPercent: editingCartLine.discountPercent,
          customizationGroups: editingCartLine.customizationGroups ?? [],
          isCustomizable: (editingCartLine.customizationGroups?.length ?? 0) > 0,
          imageUrl: editingCartLine.imageUrl,
          selectedOptions: []
        }}
        mode="edit"
        editLineId={editingCartLine.lineId}
        initialSelections={(editingCartLine.selections ?? []).map((s) => ({
          groupId: s.groupId,
          optionId: s.optionId
        }))}
        initialQuantity={editingCartLine.quantity}
        initialSpecialInstructions={editingCartLine.specialInstructions ?? ""}
        onCartUpdated={(updated) => setCart(updated)}
        onClose={() => setEditingCartLine(null)}
      />
    )}
  </main>;
}
