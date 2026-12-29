"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Header } from "@/components/layout/Header";
import { CustomerStateBanner, SkeletonCardGrid } from "@/components/loading/CustomerSkeletons";
import { MenuItemCard } from "@/components/restaurant/MenuItemCard";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import { formatConfirmedLocationSummary } from "@/services/locationService";
import { productDealCardModel } from "@/components/restaurant/productDealCardModel";
import { apiAssetUrl } from "@/services/apiClient";
import {
  getPublicDeals,
  getPublicProductDeals,
  trackDeal,
  type PromotionalDeal,
  type PublicProductDeal
} from "@/services/marketplaceService";
import { getRestaurantMenu } from "@/services/restaurantService";
import type { RestaurantMenu, RestaurantMenuItem } from "@/types/api";

interface DealCardEntry {
  key: string;
  title: string;
  menu: RestaurantMenu;
  item: RestaurantMenuItem;
}

export default function DealsPage() {
  const { confirmedLocation, locationRevision, hydrated, openLocationModal } = useCustomerLocation();
  const [productDeals, setProductDeals] = useState<PublicProductDeal[]>([]);
  const [menuDealCards, setMenuDealCards] = useState<DealCardEntry[]>([]);
  const [campaignDeals, setCampaignDeals] = useState<PromotionalDeal[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!hydrated) return;
    const controller = new AbortController();
    const coords = confirmedLocation
      ? { latitude: confirmedLocation.latitude, longitude: confirmedLocation.longitude }
      : null;
    setLoading(true);
    setError("");
    setProductDeals([]);
    setMenuDealCards([]);
    setCampaignDeals([]);
    Promise.allSettled([
      getPublicProductDeals(coords, controller.signal),
      getPublicDeals(coords, controller.signal)
    ])
      .then(async ([productResult, promoResult]) => {
        if (controller.signal.aborted) return;

        if (productResult.status === "rejected" && promoResult.status === "rejected") {
          const reason = productResult.reason ?? promoResult.reason;
          if (!(reason instanceof Error && reason.name === "AbortError")) {
            setError(reason instanceof Error ? reason.message : "Product deals could not be loaded.");
          }
          return;
        }

        const loadedProductDeals = productResult.status === "fulfilled" ? productResult.value : [];
        const loadedPublicDeals = promoResult.status === "fulfilled" ? promoResult.value : [];
        setProductDeals(loadedProductDeals);

        const menuDeals = loadedPublicDeals.filter((deal) => deal.id.startsWith("menu-deal-"));
        const campaigns = loadedPublicDeals.filter((deal) => !deal.id.startsWith("menu-deal-"));
        setCampaignDeals(campaigns);

        const productDealIds = new Set(loadedProductDeals.map((deal) => deal.productId));
        const menuDealItemIds = new Set(menuDeals.map((deal) => deal.id.replace(/^menu-deal-/, "")));
        const uniqueRestaurantIds = Array.from(new Set(menuDeals.map((deal) => deal.restaurantId)));

        if (uniqueRestaurantIds.length === 0) {
          setMenuDealCards([]);
          return;
        }

        const menuResults = await Promise.allSettled(
          uniqueRestaurantIds.map((restaurantId) => getRestaurantMenu(restaurantId, controller.signal))
        );
        if (controller.signal.aborted) return;

        const nextMenuDealCards: DealCardEntry[] = [];
        const seenItemIds = new Set<string>();
        menuResults.forEach((result) => {
          if (result.status !== "fulfilled") return;
          const menu = result.value;
          for (const item of menu.items) {
            const matchesDeal = item.isDeal === true || menuDealItemIds.has(item.id);
            if (!matchesDeal || !item.isAvailable || productDealIds.has(item.id) || seenItemIds.has(item.id)) {
              continue;
            }
            seenItemIds.add(item.id);
            nextMenuDealCards.push({
              key: `menu-deal-${menu.restaurant.id}-${item.id}`,
              title: item.name,
              menu,
              item
            });
          }
        });
        setMenuDealCards(nextMenuDealCards);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [confirmedLocation, hydrated, locationRevision, retry]);

  const allProductCards = useMemo<DealCardEntry[]>(() => {
    const couponCards = productDeals.map((deal) => {
      const card = productDealCardModel(deal);
      return {
        key: `${deal.offerId}-${deal.productId}`,
        title: deal.title,
        menu: card.menu,
        item: card.item
      };
    });
    return [...couponCards, ...menuDealCards];
  }, [productDeals, menuDealCards]);

  const categories = useMemo(
    () =>
      Array.from(
        new Set(
          allProductCards
            .map((entry) => entry.item.category)
            .filter((value): value is string => Boolean(value))
        )
      ).sort(),
    [allProductCards]
  );

  const visibleProductCards = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return allProductCards.filter((entry) =>
      (!category || entry.item.category === category) &&
      (!normalizedSearch ||
        `${entry.item.name} ${entry.menu.restaurant.name} ${entry.title}`.toLowerCase().includes(normalizedSearch))
    );
  }, [allProductCards, category, search]);

  const visibleCampaigns = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    if (category) return [];
    return campaignDeals.filter((deal) =>
      !normalizedSearch ||
      `${deal.title} ${deal.restaurantName ?? ""} ${deal.description}`.toLowerCase().includes(normalizedSearch)
    );
  }, [campaignDeals, category, search]);

  const hasAnyVisible = visibleProductCards.length > 0 || visibleCampaigns.length > 0;

  return <main className="commerce-page customer-menu-page">
    <Header />
    <section className="commerce-shell customer-menu-shell">
      <div className="customer-menu-heading">
        <div>
          <span className="commerce-eyebrow">BITEWAY DEALS</span>
          <h1>Good food, better offers.</h1>
          <p>Current product deals and restaurant promotions from approved restaurants.</p>
        </div>
        <Link className="commerce-action secondary" href="/restaurants">Explore restaurants</Link>
      </div>
      <div className="bw-loc-badge-row">
        <span>{confirmedLocation ? `Deals near: ${formatConfirmedLocationSummary(confirmedLocation)}` : "Showing deals across all areas"}</span>
        <button type="button" className="commerce-action secondary" onClick={openLocationModal}>
          {confirmedLocation ? "Change Location" : "Filter within 5 km"}
        </button>
      </div>
      <div className="deals-page-toolbar">
        <label><span className="sr-only">Search deals</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search dish, restaurant or offer" /></label>
        <label><span className="sr-only">Filter by category</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">All categories</option>{categories.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
      </div>
      <p className="deals-page-note">Only active, approved deals are shown. Any coupon discounts and final pricing are verified at checkout.</p>
      {loading && <SkeletonCardGrid count={6} columns={3} />}
      {error && (
        <CustomerStateBanner
          title="Deals could not be loaded"
          message={error}
          onRetry={() => setRetry((current) => current + 1)}
        />
      )}
      {!loading && !error && !hasAnyVisible && (
        confirmedLocation
          ? <div className="commerce-empty"><h2>No restaurants deliver to this location yet.</h2><p>No active deals deliver within 5 km of your selected location.</p><button type="button" className="commerce-action" onClick={openLocationModal}>Change Location</button></div>
          : <div className="commerce-empty"><h2>No deals found</h2><p>{search || category ? "Try a different search or category." : "There are no active deals right now. Check back soon."}</p></div>
      )}
      {!loading && !error && visibleProductCards.length > 0 && <>
        <div className="menu-catalog-results-heading"><h2>Active product deals</h2><span>{visibleProductCards.length} {visibleProductCards.length === 1 ? "offer" : "offers"}</span></div>
        <div className="menu-product-grid">{visibleProductCards.map((entry) => (
          <MenuItemCard key={entry.key} menu={entry.menu} item={entry.item} />
        ))}</div>
      </>}
      {!loading && !error && visibleCampaigns.length > 0 && <>
        <div className="menu-catalog-results-heading"><h2>Restaurant promotions</h2><span>{visibleCampaigns.length} {visibleCampaigns.length === 1 ? "offer" : "offers"}</span></div>
        <div className="menu-product-grid">
          {visibleCampaigns.map((deal) => (
            <article className="menu-product-card bw-card" key={deal.id}>
              <Link className="menu-product-image" href={`/restaurants/${encodeURIComponent(deal.restaurantId)}`}>
                {deal.imageUrl
                  ? <img src={apiAssetUrl(deal.imageUrl)} alt={deal.title} loading="lazy" />
                  : <span aria-hidden="true">🏷️</span>}
                <span className="menu-product-deal-badge">
                  {deal.discountPercent > 0
                    ? `${deal.discountPercent}% OFF`
                    : deal.badgeText && deal.badgeText !== "MENU DEAL"
                      ? deal.badgeText
                      : "DEAL"}
                </span>
              </Link>
              <div className="menu-product-body">
                <Link className="menu-product-title" href={`/restaurants/${encodeURIComponent(deal.restaurantId)}`}>{deal.title}</Link>
                <span className="menu-product-restaurant">{deal.restaurantName || "Featured restaurant"}</span>
                {deal.description && <p>{deal.description}</p>}
                <small className="menu-product-deal-expiry">
                  {deal.endsAt
                    ? `Valid until ${new Date(deal.endsAt).toLocaleDateString()}`
                    : `Active since ${new Date(deal.startsAt).toLocaleDateString()}`}
                </small>
                <div className="menu-product-footer">
                  <strong>{deal.discountPercent > 0 ? `${deal.discountPercent}% OFF` : (deal.badgeText || "PROMOTION")}</strong>
                  <Link
                    className="menu-product-add"
                    href={`/restaurants/${encodeURIComponent(deal.restaurantId)}`}
                    onClick={() => {
                      trackDeal(deal.id, "click").catch(() => undefined);
                    }}
                  >
                    Explore deal →
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      </>}
    </section>
  </main>;
}
