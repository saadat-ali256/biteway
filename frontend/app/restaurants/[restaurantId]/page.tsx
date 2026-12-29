"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowDownWideNarrow, ArrowRight, Bike, Clock3, Eye, Heart, MapPin, Minus, Plus, Search, ShoppingBag, Sparkles, Star, Trash2, UtensilsCrossed } from "lucide-react";
import "@/components/restaurant/customization-ui.css";
import { useAuth } from "@/components/auth/AuthProvider";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import { Header } from "@/components/layout/Header";
import { CustomerStateBanner, SkeletonCardGrid } from "@/components/loading/CustomerSkeletons";
import { RestaurantMenuItemDialog } from "@/components/restaurant/RestaurantMenuItemDialog";
import { calculateMenuPriceBreakdown } from "@/utils/discount";
import { formatEstimatedDeliveryWindow, getRestaurantOpenStatus } from "@/utils/restaurantHours";
import { ReviewSection } from "@/components/restaurant/ReviewSection";
import { checkRestaurantDeliveryEligibility, type DeliveryEligibilityResult } from "@/services/locationService";
import {
  CUSTOMER_CART_UPDATED_EVENT,
  getCachedCartSnapshot,
  getCart,
  removeCartItem,
  updateCartItem
} from "@/services/cartService";
import { getRestaurantMenu } from "@/services/restaurantService";
import { apiAssetUrl } from "@/services/apiClient";
import type { CustomerCart, RestaurantMenu, RestaurantMenuItem } from "@/types/api";
import { getOrderReview, getPlatformConfig, getRestaurantReviews, submitOrderReview, type CustomerReview, type RestaurantReviewsResult } from "@/services/marketplaceService";
import { listCustomerOrders } from "@/services/orderService";
import { getCustomerPreferencesDashboard, recordRecentlyViewed, toggleFavoriteMenuItem, toggleFavoriteRestaurant } from "@/services/customerDashboardService";

type MenuSort = "popular" | "name" | "price-low" | "price-high";

function price(cents: number, isLahorePreview = false) {
  if (isLahorePreview) {
    return `PKR ${new Intl.NumberFormat("en-PK", { maximumFractionDigits: 2 }).format(cents / 100)}`;
  }
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export default function RestaurantMenuPage() {
  const { user } = useAuth();
  const { confirmedLocation, openLocationModal } = useCustomerLocation();
  const params = useParams<{ restaurantId: string }>();
  const restaurantId = Array.isArray(params.restaurantId) ? params.restaurantId[0] : params.restaurantId;
  const [deliveryEligibility, setDeliveryEligibility] = useState<DeliveryEligibilityResult | null>(null);
  const [menu, setMenu] = useState<RestaurantMenu | null>(null);
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [error, setError] = useState("");
  const [failedCoverSrc, setFailedCoverSrc] = useState<string | null>(null);
  const [failedLogoSrc, setFailedLogoSrc] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [viewingItem, setViewingItem] = useState<RestaurantMenuItem | null>(null);
  const [failedItemImages, setFailedItemImages] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<MenuSort>("popular");
  const [availableOnly, setAvailableOnly] = useState(false);
  const [deliveryFeeCents, setDeliveryFeeCents] = useState<number | null>(null);
  const [cart, setCart] = useState<CustomerCart | null>(() => getCachedCartSnapshot());
  const [cartBusyLineId, setCartBusyLineId] = useState("");
  const [reviewsData, setReviewsData] = useState<RestaurantReviewsResult | null>(null);
  const [reviewsError, setReviewsError] = useState("");
  const [eligibleReviewOrderId, setEligibleReviewOrderId] = useState<string | null>(null);
  const [reviewEligibilityLoading, setReviewEligibilityLoading] = useState(true);
  const [reviewEligibilityReason, setReviewEligibilityReason] = useState("Please sign in and complete an order from this restaurant before writing a review.");
  const [favoriteRestaurantIds, setFavoriteRestaurantIds] = useState<string[]>([]);
  const [favoriteMenuItemIds, setFavoriteMenuItemIds] = useState<string[]>([]);
  const [favoriteBusy, setFavoriteBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setMenu(null);
    setSelectedCategory(null);
    setSearch("");
    setSort("popular");
    setLoading(true);
    setError("");
    setFailedCoverSrc(null);
    setFailedLogoSrc(null);
    setFailedItemImages(new Set());
    setReviewsData(null);
    setReviewsError("");
    getRestaurantMenu(
      restaurantId,
      confirmedLocation ? { latitude: confirmedLocation.latitude, longitude: confirmedLocation.longitude } : null,
      controller.signal
    )
      .then((loadedMenu) => {
        setMenu(loadedMenu);
        if (typeof window !== "undefined") {
          const itemId = new URLSearchParams(window.location.search).get("item");
          if (itemId) {
            const matched = loadedMenu.items.find((entry) => entry.id === itemId && entry.isAvailable);
            if (matched) setViewingItem(matched);
          }
        }
      })
      .catch((requestError) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load this menu.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    getRestaurantReviews(restaurantId, controller.signal)
      .then(setReviewsData)
      .catch((requestError) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setReviewsError(requestError instanceof Error ? requestError.message : "Unable to load restaurant reviews.");
        }
      });
    return () => controller.abort();
  }, [confirmedLocation, restaurantId, retryCount]);

  useEffect(() => {
    const controller = new AbortController();
    getPlatformConfig(controller.signal)
      .then((cfg) => {
        if (!controller.signal.aborted) setDeliveryFeeCents(cfg.deliveryFeeCents);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!user || user.role !== "CUSTOMER") {
      setCart(null);
      return;
    }
    const controller = new AbortController();
    const cached = getCachedCartSnapshot();
    if (cached) setCart(cached);
    getCart(controller.signal)
      .then((nextCart) => {
        if (!controller.signal.aborted) setCart(nextCart);
      })
      .catch(() => undefined);
    const onCartUpdated = (event: Event) => {
      const updated = (event as CustomEvent<CustomerCart>).detail;
      if (updated && Array.isArray(updated.items)) setCart(updated);
    };
    window.addEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartUpdated);
    return () => {
      controller.abort();
      window.removeEventListener(CUSTOMER_CART_UPDATED_EVENT, onCartUpdated);
    };
  }, [user]);

  useEffect(() => {
    if (!confirmedLocation || !restaurantId) {
      setDeliveryEligibility(null);
      return;
    }
    const controller = new AbortController();
    void checkRestaurantDeliveryEligibility(
      restaurantId,
      confirmedLocation.latitude,
      confirmedLocation.longitude,
      controller.signal
    )
      .then((res) => {
        if (!controller.signal.aborted) setDeliveryEligibility(res);
      })
      .catch(() => {
        if (!controller.signal.aborted) setDeliveryEligibility(null);
      });
    return () => controller.abort();
  }, [confirmedLocation, restaurantId]);

  const userId = user?.id;
  const userRole = user?.role;

  useEffect(() => {
    if (!userId || userRole !== "CUSTOMER" || !restaurantId) return;
    getCustomerPreferencesDashboard()
      .then((dashboard) => {
        setFavoriteRestaurantIds(dashboard.favoriteRestaurantIds);
        setFavoriteMenuItemIds(dashboard.favoriteMenuItemIds);
      })
      .catch(() => undefined);
    void recordRecentlyViewed("RESTAURANT", restaurantId).catch(() => undefined);
  }, [restaurantId, userId, userRole]);

  const handleToggleFavoriteRestaurant = async () => {
    if (!user || user.role !== "CUSTOMER" || !restaurantId || favoriteBusy) return;
    setFavoriteBusy(true);
    try {
      const result = await toggleFavoriteRestaurant(restaurantId);
      setFavoriteRestaurantIds(result.favoriteRestaurantIds);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update favorite restaurant.");
    } finally {
      setFavoriteBusy(false);
    }
  };

  const handleToggleFavoriteDish = async (menuItemId: string) => {
    if (!user || user.role !== "CUSTOMER" || favoriteBusy) return;
    setFavoriteBusy(true);
    try {
      const result = await toggleFavoriteMenuItem(menuItemId);
      setFavoriteMenuItemIds(result.favoriteMenuItemIds);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update favorite dish.");
    } finally {
      setFavoriteBusy(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    setEligibleReviewOrderId(null);
    setReviewEligibilityLoading(true);
    setReviewEligibilityReason("Please complete an order from this restaurant before writing a review.");

    if (!user) {
      setReviewEligibilityLoading(false);
      setReviewEligibilityReason("Please sign in and complete an order from this restaurant before writing a review.");
      return () => controller.abort();
    }
    if (user.role !== "CUSTOMER") {
      setReviewEligibilityLoading(false);
      setReviewEligibilityReason("Only customers can review restaurants.");
      return () => controller.abort();
    }

    void listCustomerOrders({ limit: 20 }, controller.signal)
      .then(async (history) => {
        if (controller.signal.aborted) return;
        const eligibleOrders = history.orders
          .filter((order) =>
            order.restaurantId === restaurantId &&
            ["DELIVERED", "COMPLETED"].includes(order.status)
          )
          .slice(0, 5);
        if (eligibleOrders.length === 0) {
          setReviewEligibilityReason("You can review this restaurant only after a delivered or completed order.");
          return;
        }
        const existingReviews = await Promise.all(
          eligibleOrders.map((eligibleOrder) => getOrderReview(eligibleOrder.id, controller.signal))
        );
        if (controller.signal.aborted) return;
        const unreviewedIdx = existingReviews.findIndex((existing) => !existing);
        if (unreviewedIdx >= 0) {
          setEligibleReviewOrderId(eligibleOrders[unreviewedIdx].id);
          return;
        }
        setReviewEligibilityReason("You have already reviewed this restaurant for your completed orders.");
      })
      .catch((requestError: unknown) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setReviewEligibilityReason(requestError instanceof Error ? requestError.message : "Unable to check your order eligibility.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setReviewEligibilityLoading(false);
      });
    return () => controller.abort();
  }, [restaurantId, user?.id, user?.role]);

  if (loading) {
    return (
      <main className="commerce-page restaurant-menu-page" aria-busy="true">
        <Header />
        <section className="commerce-shell restaurant-menu-shell">
          <div className="bw-skel-panel">
            <div className="bw-skel-thumb bw-shimmer" />
            <div className="bw-skel-line bw-skel-line--title bw-shimmer" />
            <div className="bw-skel-line bw-skel-line--mid bw-shimmer" />
          </div>
          <SkeletonCardGrid count={8} columns={4} />
        </section>
      </main>
    );
  }
  if (!menu) {
    return (
      <main className="commerce-page restaurant-menu-page">
        <Header />
        <section className="commerce-shell restaurant-menu-shell">
          <CustomerStateBanner
            title="Restaurant menu unavailable"
            message={error || "This restaurant menu could not be loaded."}
            onRetry={() => setRetryCount((c) => c + 1)}
            action={<Link className="commerce-action" href="/restaurants">Browse restaurants</Link>}
          />
        </section>
      </main>
    );
  }
  const categories = Array.from(new Set(menu.items.map((item) => item.category?.trim() || "Menu")));
  const categoryCounts = categories.reduce<Record<string, number>>((acc, categoryName) => {
    acc[categoryName] = menu.items.filter((item) => (item.category?.trim() || "Menu") === categoryName).length;
    return acc;
  }, {});
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const openState = getRestaurantOpenStatus(menu.restaurant);
  const etaWindow = formatEstimatedDeliveryWindow(menu.restaurant.defaultPrepMinutes, menu.restaurant.distanceKm);
  const isSameRestaurantCart = Boolean(cart && cart.items.length > 0 && cart.restaurant?.id === menu.restaurant.id);
  const isOtherRestaurantCart = Boolean(cart && cart.items.length > 0 && cart.restaurant?.id !== menu.restaurant.id);
  const visibleItems = menu.items
    .filter((item) => selectedCategory === null || (item.category?.trim() || "Menu") === selectedCategory)
    .filter((item) => !availableOnly || item.isAvailable)
    .filter((item) => !normalizedSearch || `${item.name} ${item.description ?? ""}`.toLocaleLowerCase().includes(normalizedSearch))
    .sort((first, second) => {
      if (sort === "name") return first.name.localeCompare(second.name);
      if (sort === "price-low") return first.price - second.price;
      if (sort === "price-high") return second.price - first.price;
      return 0;
    });
  const visibleCategories = selectedCategory === null
    ? sort === "popular" ? categories : ["All dishes"]
    : [selectedCategory];
  const coverSrc = menu.restaurant.coverImageUrl ? apiAssetUrl(menu.restaurant.coverImageUrl) : null;
  const previewImageSrc = menu.restaurant.catalogPreview && menu.restaurant.previewImageUrl
    ? apiAssetUrl(menu.restaurant.previewImageUrl)
    : null;
  const heroImageSrc = coverSrc || previewImageSrc;
  const logoSrc = menu.restaurant.logoUrl ? apiAssetUrl(menu.restaurant.logoUrl) : null;
  const showCover = Boolean(heroImageSrc && failedCoverSrc !== heroImageSrc);
  const showLogo = Boolean(logoSrc && failedLogoSrc !== logoSrc);
  const operatingHours = menu.restaurant.operatingHours?.trim() || (menu.restaurant.operatingSchedule
    ? Object.entries(menu.restaurant.operatingSchedule)
      .map(([day, hours]) => `${day[0].toUpperCase()}${day.slice(1)}: ${hours.closed ? "Closed" : [hours.open, hours.close].filter(Boolean).join("–") || "Not set"}`)
      .join(" · ")
    : "Hours not provided");
  const reviewLabel = reviewsData
    ? reviewsData.averageRating === null
      ? "No reviews yet"
      : `${reviewsData.averageRating.toFixed(1)} · ${reviewsData.reviewCount} ${reviewsData.reviewCount === 1 ? "review" : "reviews"}`
    : "Rating unavailable";

  return <main className="commerce-page restaurant-menu-page"><Header /><section className="commerce-shell restaurant-menu-shell">
    {menu.restaurant.catalogPreview && (
      <section role="status" className="csp-inline-0fa59ec2e51a">
        <strong>Preview only — orders are not being accepted</strong>
        <div>Restaurant participation is unconfirmed. Suggested menu items and estimated PKR prices are not confirmed by this restaurant.</div>
      </section>
    )}
    <section className="restaurant-profile-hero" aria-label={`${menu.restaurant.name} restaurant profile`}>
      {showCover
        ? <img className="restaurant-profile-cover" src={heroImageSrc ?? undefined} alt={previewImageSrc ? "Licensed stock photo, not this restaurant branch" : `${menu.restaurant.name} cover`} onError={() => setFailedCoverSrc(heroImageSrc)} />
        : <div className="restaurant-profile-cover-fallback" aria-hidden="true" />}
      <div className="restaurant-profile-cover-shade" />
      {previewImageSrc && menu.restaurant.previewImageSourceUrl && (
        <a
          className="restaurant-profile-stock-image-label"
          href={menu.restaurant.previewImageSourceUrl}
          target="_blank"
          rel="noreferrer"
        >Licensed stock photo — not this branch · Pexels</a>
      )}
      <div className="restaurant-profile-hero-actions">
        <Link className="restaurant-profile-icon-link" href="/restaurants" aria-label="Back to restaurants">←</Link>
        <div className="csp-inline-a2a02c650cfb">
          {user?.role === "CUSTOMER" && !menu.restaurant.catalogPreview && (
            <button
              type="button"
              className="restaurant-profile-cart-link"
              disabled={favoriteBusy}
              onClick={() => void handleToggleFavoriteRestaurant()}
              aria-pressed={favoriteRestaurantIds.includes(restaurantId)}
            >
              <Heart
                size={15}
                fill={favoriteRestaurantIds.includes(restaurantId) ? "currentColor" : "none"}
                aria-hidden="true"
                className="csp-inline-7a18d59b6f12"
              />
              {favoriteRestaurantIds.includes(restaurantId) ? "Saved" : "Save"}
            </button>
          )}
          <Link className="restaurant-profile-cart-link" href="/cart">View cart</Link>
        </div>
      </div>
      <div className="restaurant-profile-identity">
        <div className="restaurant-profile-avatar">
          {showLogo
            ? <img src={logoSrc ?? undefined} alt={`${menu.restaurant.name} logo`} onError={() => setFailedLogoSrc(logoSrc)} />
            : <span aria-hidden="true">{menu.restaurant.name.slice(0, 1).toUpperCase()}</span>}
        </div>
        <div className="restaurant-profile-title">
          <span className="commerce-eyebrow">{menu.restaurant.cuisineCategory || "Restaurant"}</span>
          <h1>{menu.restaurant.name}</h1>
          <div className="restaurant-profile-highlights">
            {reviewsData?.averageRating !== null && reviewsData?.averageRating !== undefined && <span><Star size={15} fill="currentColor" aria-hidden="true" />{reviewsData.averageRating.toFixed(1)} ({reviewsData.reviewCount})</span>}
            <span><Clock3 size={15} aria-hidden="true" />{etaWindow}</span>
            <span><Bike size={16} aria-hidden="true" />{menu.restaurant.catalogPreview ? "Catalog preview — ordering disabled" : deliveryFeeCents === null ? "Delivery or pickup at checkout" : deliveryFeeCents === 0 ? "Free delivery" : `${price(deliveryFeeCents)} delivery`}</span>
          </div>
        </div>
        <span className={`restaurant-profile-availability${menu.restaurant.catalogPreview ? " preview" : openState.isOpen ? " available" : ""}`} role="status">
          {openState.label}
        </span>
      </div>
    </section>
    <section className="restaurant-profile-summary" aria-label="Restaurant information">
      <div className="restaurant-profile-description">
        <span className="restaurant-section-kicker">About the restaurant</span>
        <p>{menu.restaurant.description || "Browse the menu and choose your favourite dishes."}</p>
      </div>
      <div className="restaurant-profile-facts">
        <div className="restaurant-profile-fact"><MapPin size={18} aria-hidden="true" /><span><strong>Address</strong>{menu.restaurant.address}</span></div>
        <div className="restaurant-profile-fact"><Clock3 size={18} aria-hidden="true" /><span><strong>Opening hours</strong>{operatingHours}</span></div>
        <div className="restaurant-profile-fact"><Star size={18} aria-hidden="true" /><span><strong>Rating &amp; reviews</strong>{reviewLabel}</span></div>
        <div className="restaurant-profile-fact"><Bike size={18} aria-hidden="true" /><span><strong>Delivery</strong>{menu.restaurant.catalogPreview ? `Suggested only, not verified: up to ${menu.restaurant.deliveryCoverageKm} km${menu.restaurant.deliveryArea ? ` (${menu.restaurant.deliveryArea})` : ""} · Est. prep ~${menu.restaurant.defaultPrepMinutes} mins` : menu.restaurant.deliveryCoverageKm ? `Up to ${menu.restaurant.deliveryCoverageKm} km${menu.restaurant.deliveryArea ? ` (${menu.restaurant.deliveryArea})` : ""}` : "Delivery or pickup at checkout"}{!menu.restaurant.catalogPreview && menu.restaurant.defaultPrepMinutes ? ` · Est. prep ~${menu.restaurant.defaultPrepMinutes} mins` : ""}</span></div>
      </div>
    </section>
    {(menu.restaurant.galleryImages ?? []).length > 0 && (
      <section className="commerce-category restaurant-menu-category csp-inline-3d4e930ca5ea" aria-label="Restaurant gallery" >
        <h3 className="csp-inline-0bf71d0a184a">Gallery</h3>
        <div className="csp-inline-b0c34b3ff4e1">
          {(menu.restaurant.galleryImages ?? []).map((img) => (
            <img
              key={img.documentId}
              src={apiAssetUrl(img.url)}
              alt={img.originalName || `${menu.restaurant.name} gallery photo`}
              className="csp-inline-193e5ac3f8c0"
            />
          ))}
        </div>
      </section>
    )}
    {error && <p className="commerce-error" role="alert">{error}</p>}
    {deliveryEligibility && !deliveryEligibility.eligible && (
      <div className="bw-loc-empty-banner" role="status">
        <strong>This product cannot be delivered to your selected location.</strong>
        <p className="bw-loc-modal-subtitle">
          {deliveryEligibility.reason || `${menu.restaurant.name} is outside your current delivery radius.`}
        </p>
        <button type="button" className="bw-loc-btn-primary" onClick={openLocationModal}>
          Change Location
        </button>
      </div>
    )}
    {reviewsError && <p className="restaurant-reviews-error" role="status">{reviewsError}</p>}
    {menu.items.length === 0 ? <section className="restaurant-menu-empty" aria-label="Menu unavailable">
      <div className="restaurant-menu-empty-icon"><UtensilsCrossed size={26} aria-hidden="true" /></div>
      <span className="restaurant-section-kicker">The menu is on its way</span>
      <h2>No dishes published yet</h2>
      <p>This restaurant hasn’t added any menu items. Please check back soon.</p>
      <Link href="/restaurants" className="bw-button bw-button-secondary">Explore other restaurants</Link>
    </section> : <>
      <div className="restaurant-menu-workspace">
        <aside className="restaurant-menu-sidebar" aria-label="Menu categories sidebar">
          <div className="restaurant-menu-sidebar-card">
            <h2>Categories</h2>
            <nav className="restaurant-menu-sidebar-list">
              <button
                type="button"
                className={selectedCategory === null ? "active" : ""}
                aria-pressed={selectedCategory === null}
                onClick={() => setSelectedCategory(null)}
              >
                <span>All dishes</span>
                <small>{menu.items.length}</small>
              </button>
              {categories.map((category) => (
                <button
                  key={category}
                  type="button"
                  className={selectedCategory === category ? "active" : ""}
                  aria-pressed={selectedCategory === category}
                  onClick={() => setSelectedCategory(category)}
                >
                  <span>{category}</span>
                  <small>{categoryCounts[category] ?? 0}</small>
                </button>
              ))}
            </nav>
          </div>
        </aside>

        <section className="restaurant-menu-section" aria-label="Restaurant menu">
        <div className="restaurant-menu-heading">
          <div>
            <span className="restaurant-section-kicker">Made fresh for you</span>
            <h2>Explore the menu</h2>
          </div>
          <span className="restaurant-menu-count">{visibleItems.length} of {menu.items.length} {menu.items.length === 1 ? "dish" : "dishes"}</span>
        </div>
        <nav className="restaurant-menu-categories" aria-label="Menu categories">
          <button type="button" className={selectedCategory === null ? "active" : ""} aria-pressed={selectedCategory === null} onClick={() => setSelectedCategory(null)}>All dishes</button>
          {categories.map((category) => <button key={category} type="button" className={selectedCategory === category ? "active" : ""} aria-pressed={selectedCategory === category} onClick={() => setSelectedCategory(category)}>{category}</button>)}
        </nav>
        <div className="commerce-menu-toolbar restaurant-menu-toolbar">
          <label className="restaurant-menu-search">
            <Search size={17} aria-hidden="true" />
            <span className="visually-hidden">Search menu</span>
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search dishes" />
          </label>
          <button
            type="button"
            className={`commerce-action ${availableOnly ? "" : "secondary"}`}
            aria-pressed={availableOnly}
            onClick={() => setAvailableOnly((prev) => !prev)}
          >
            Available only
          </button>
          <label className="restaurant-menu-sort">
            <ArrowDownWideNarrow size={16} aria-hidden="true" />
            <span className="visually-hidden">Sort menu</span>
            <select value={sort} onChange={(event) => setSort(event.target.value as MenuSort)}>
              <option value="popular">Recommended</option>
              <option value="name">Name</option>
              <option value="price-low">Price: low to high</option>
              <option value="price-high">Price: high to low</option>
            </select>
          </label>
        </div>
        {visibleItems.length === 0 ? <div className="restaurant-menu-no-results" role="status">
          <Search size={23} aria-hidden="true" />
          <h3>No matching dishes</h3>
          <p>Try a different search or category.</p>
          <button type="button" className="commerce-action secondary" onClick={() => { setSearch(""); setSelectedCategory(null); setAvailableOnly(false); }}>Clear filters</button>
        </div> : visibleCategories.map((category) => {
          const categoryItems = category === "All dishes"
            ? visibleItems
            : visibleItems.filter((item) => (item.category?.trim() || "Menu") === category);
          if (categoryItems.length === 0) return null;
          return <section key={category} className="commerce-category restaurant-menu-category">
            <h3>{category}</h3><div className="commerce-grid">
              {categoryItems.map((item) => {
                const outOfRadius = Boolean(deliveryEligibility && !deliveryEligibility.eligible);
                const canOrder = !outOfRadius && !menu.restaurant.catalogPreview && !item.isSuggested && menu.restaurant.isAvailable && item.isAvailable;
                const imageSrc = item.imageUrl ? apiAssetUrl(item.imageUrl) : null;
                const isCustomizable = Boolean(item.isCustomizable || (item.customizationGroups?.length ?? 0) > 0);
                const startingPrice = item.hasVariableVariantPricing && typeof item.startingPriceCents === "number"
                  ? item.startingPriceCents
                  : item.price;
                const priceBreakdown = calculateMenuPriceBreakdown(startingPrice, item.discountPercent, item.activeDeal);
                return <article key={item.id} className={`commerce-menu-card ${!canOrder ? "unavailable" : ""}`}>
                  <div className="commerce-menu-image">
                    {imageSrc && !failedItemImages.has(item.id)
                      ? <>
                        <img src={imageSrc} alt={item.isSuggested ? item.imageAltText || `Licensed stock photo illustrating ${item.name}; not confirmed by the restaurant` : item.name} loading="lazy" onError={() => setFailedItemImages((current) => new Set(current).add(item.id))} />
                        {item.isSuggested && item.imageSourceType === "LICENSED" && (
                          <a
                            className="commerce-menu-image-credit"
                            href={item.imageSourceUrl ?? undefined}
                            target="_blank"
                            rel="noreferrer"
                          >Licensed stock photo · Not restaurant-confirmed</a>
                        )}
                      </>
                      : <div className="commerce-menu-image-placeholder">
                        <UtensilsCrossed size={30} aria-hidden="true" />
                        {item.isSuggested && <small>Authentic product photo unavailable</small>}
                      </div>}
                  </div>
                  <div className="commerce-menu-details"><div className="commerce-item-heading"><h3>{item.name}{(item.discountPercent ?? 0) > 0 ? ` · ${item.discountPercent}% OFF` : ""}</h3><strong>
                    {item.hasVariableVariantPricing && <span className="bw-price-starting">Starting from</span>}
                    {item.activeDeal?.discountType === "BUY_ONE_GET_ONE"
                      ? `2 for ${price(priceBreakdown.itemDiscountedPriceCents, menu.restaurant.catalogPreview)}`
                      : priceBreakdown.finalPriceCents < startingPrice
                        ? <><del>{price(startingPrice, menu.restaurant.catalogPreview)}</del> {price(priceBreakdown.finalPriceCents, menu.restaurant.catalogPreview)}</>
                        : item.isEstimated ? `Estimated Price: ${price(startingPrice, menu.restaurant.catalogPreview)}` : price(startingPrice, menu.restaurant.catalogPreview)}
                  </strong></div>
                    {(isCustomizable || item.isBestseller || (item.rating && item.rating.reviewCount > 0)) && (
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
                    )}
                    <p>{item.description || "No description provided."}</p>
                    {priceBreakdown.itemDiscountCents > 0 && <small className="csp-inline-a94820835629">Save {price(priceBreakdown.itemDiscountCents, menu.restaurant.catalogPreview)} per item · {item.discountPercent}% off</small>}
                    {priceBreakdown.dealDiscountCents > 0 && <small className="csp-inline-a94820835629">Additional offer saves {price(priceBreakdown.dealDiscountCents, menu.restaurant.catalogPreview)} per item</small>}
                    {item.previewLabel && <small className="csp-inline-86979e1976c1">{item.previewLabel}</small>}
                    {((item.dietaryTags?.length ?? 0) > 0 || (item.allergens?.length ?? 0) > 0 || (item.spiceLevel && item.spiceLevel !== "NONE") || (item.addons?.length ?? 0) > 0) && (
                      <small className="csp-inline-761093c4dd58">
                        {[
                          ...(item.dietaryTags ?? []),
                          ...(item.spiceLevel && item.spiceLevel !== "NONE" ? [`Spice: ${item.spiceLevel}`] : []),
                          ...(item.allergens?.length ? [`Allergens: ${item.allergens.join(", ")}`] : []),
                          ...(item.addons?.length ? [`+${item.addons.length} add-on${item.addons.length === 1 ? "" : "s"}`] : [])
                        ].join(" · ")}
                      </small>
                    )}
                    <div className="commerce-menu-bottom">
                      <small className={canOrder ? "available" : "unavailable"}>{deliveryEligibility && !deliveryEligibility.eligible ? "Outside delivery radius" : menu.restaurant.catalogPreview ? "Ordering disabled for preview" : !menu.restaurant.isAvailable ? "Restaurant closed" : item.isAvailable ? "Available" : "Unavailable"}</small>
                      <div className="commerce-menu-actions">
                        {user?.role === "CUSTOMER" && !menu.restaurant.catalogPreview && !item.isSuggested && (
                          <button
                            type="button"
                            className="commerce-action secondary"
                            aria-label={favoriteMenuItemIds.includes(item.id) ? `Remove ${item.name} from favorites` : `Save ${item.name} to favorites`}
                            aria-pressed={favoriteMenuItemIds.includes(item.id)}
                            disabled={favoriteBusy}
                            onClick={() => void handleToggleFavoriteDish(item.id)}
                          >
                            <Heart
                              size={14}
                              fill={favoriteMenuItemIds.includes(item.id) ? "currentColor" : "none"}
                              aria-hidden="true"
                            />
                          </button>
                        )}
                        <button
                          type="button"
                          className="commerce-action secondary"
                          aria-label={`View details for ${item.name}`}
                          aria-haspopup="dialog"
                          onClick={() => setViewingItem(item)}
                        ><Eye size={14} aria-hidden="true" />View</button>
                        <button
                          type="button"
                          className="commerce-action"
                          aria-label={`Add ${item.name} to cart`}
                          aria-haspopup="dialog"
                          disabled={!canOrder}
                          onClick={() => setViewingItem(item)}
                        >{isCustomizable ? "Customize & Add" : "Add"}</button>
                      </div>
                    </div>
                  </div>
                </article>;
              })}
            </div>
          </section>;
        })}
      </section>

      <aside className="restaurant-menu-cart-aside" aria-label="Your order summary">
        <div className="restaurant-menu-cart-card">
          <div className="restaurant-menu-cart-head">
            <div>
              <span className="restaurant-section-kicker">YOUR CART</span>
              <h2>{isSameRestaurantCart ? menu.restaurant.name : "Order bag"}</h2>
            </div>
            <ShoppingBag size={19} aria-hidden="true" />
          </div>

          {!user ? (
            <div className="restaurant-menu-cart-empty">
              <p>Sign in to add dishes from {menu.restaurant.name} to your BiteWay cart.</p>
              <Link className="commerce-action" href={`/login?next=${encodeURIComponent(`/restaurants/${restaurantId}`)}`}>
                Sign in to order
              </Link>
            </div>
          ) : isOtherRestaurantCart && cart ? (
            <div className="restaurant-menu-cart-empty">
              <p>
                Your cart currently has items from <strong>{cart.restaurant?.name || "another restaurant"}</strong>. Adding a dish here will let you switch restaurants.
              </p>
              <Link className="commerce-action secondary" href="/cart">View current cart</Link>
            </div>
          ) : isSameRestaurantCart && cart ? (
            <>
              <div className="restaurant-menu-cart-items">
                {cart.items.map((line) => (
                  <div className="restaurant-menu-cart-line" key={line.lineId}>
                    <div className="restaurant-menu-cart-line-info">
                      <strong>{line.name}</strong>
                      {(line.selections?.length ?? 0) > 0 && (
                        <small>{line.selections!.map((s) => s.optionName).join(", ")}</small>
                      )}
                      <span>{line.lineTotal !== null ? price(line.lineTotal) : "—"}</span>
                    </div>
                    <div className="restaurant-menu-cart-qty">
                      <button
                        type="button"
                        aria-label={`Decrease ${line.name} quantity`}
                        disabled={cartBusyLineId === line.lineId}
                        onClick={async () => {
                          setCartBusyLineId(line.lineId);
                          try {
                            const updated = line.quantity <= 1
                              ? await removeCartItem(line.lineId)
                              : await updateCartItem(line.lineId, line.quantity - 1);
                            setCart(updated);
                          } finally {
                            setCartBusyLineId("");
                          }
                        }}
                      >
                        {line.quantity <= 1 ? <Trash2 size={12} aria-hidden="true" /> : <Minus size={12} aria-hidden="true" />}
                      </button>
                      <span>{line.quantity}</span>
                      <button
                        type="button"
                        aria-label={`Increase ${line.name} quantity`}
                        disabled={cartBusyLineId === line.lineId || line.quantity >= 100}
                        onClick={async () => {
                          setCartBusyLineId(line.lineId);
                          try {
                            const updated = await updateCartItem(line.lineId, line.quantity + 1);
                            setCart(updated);
                          } finally {
                            setCartBusyLineId("");
                          }
                        }}
                      >
                        <Plus size={12} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="restaurant-menu-cart-totals">
                <div><span>Subtotal</span><strong>{price(cart.subtotal)}</strong></div>
                {deliveryFeeCents !== null && (
                  <div><span>Delivery fee</span><strong>{deliveryFeeCents === 0 ? "Free" : price(deliveryFeeCents)}</strong></div>
                )}
              </div>
              <Link className="commerce-action restaurant-menu-cart-cta" href="/checkout">
                Checkout <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <Link className="restaurant-menu-cart-secondary" href="/cart">Review full cart</Link>
            </>
          ) : (
            <div className="restaurant-menu-cart-empty">
              <p>Your bag is empty. Select any dish from the menu to customize and add it.</p>
              <span className="restaurant-menu-cart-meta">
                {deliveryFeeCents === 0
                  ? "Free delivery available"
                  : deliveryFeeCents !== null
                    ? `Delivery ${price(deliveryFeeCents)} · Est. ${etaWindow}`
                    : `Est. ${etaWindow}`}
              </span>
            </div>
          )}
        </div>
      </aside>
      </div>
    </>}
    <ReviewSection
      title="Restaurant reviews"
      placeholder={`Share your experience with ${menu.restaurant.name}…`}
      reviewsData={reviewsData}
      loadError={reviewsError}
      eligibilityLoading={reviewEligibilityLoading}
      canSubmit={Boolean(eligibleReviewOrderId)}
      canSubmitReason={reviewEligibilityReason}
      onSubmitReview={(rating, comment) => {
        if (!eligibleReviewOrderId) {
          return Promise.reject(new Error(reviewEligibilityReason));
        }
        return submitOrderReview(eligibleReviewOrderId, rating, comment);
      }}
      onReviewAdded={(created: CustomerReview) => {
        setReviewsData((current) => {
          const nextReviews = [created, ...(current?.reviews ?? [])];
          const count = nextReviews.length;
          const averageRating = count > 0
            ? Math.round((nextReviews.reduce((sum, r) => sum + r.rating, 0) / count) * 10) / 10
            : null;
          return { averageRating, reviewCount: count, reviews: nextReviews };
        });
      }}
    />
  </section>
  {viewingItem && <RestaurantMenuItemDialog menu={menu} item={viewingItem} onClose={() => setViewingItem(null)} />}
  </main>;
}
