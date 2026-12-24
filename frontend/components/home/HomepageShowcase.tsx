"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Bike,
  Clock3,
  CreditCard,
  Heart,
  Headset,
  MapPin,
  MessageCircle,
  ShieldCheck,
  ShoppingBag,
  Star,
  Truck
} from "lucide-react";
import { MenuItemCard } from "@/components/restaurant/MenuItemCard";
import { ScrollReveal } from "@/components/ui/ScrollReveal";
import { apiAssetUrl } from "@/services/apiClient";
import { trackDeal, type PromotionalDeal, type PublicProductDeal } from "@/services/marketplaceService";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import type { CommunityPost } from "@/types/community";
import type { Restaurant, RestaurantMenu, RestaurantMenuItem } from "@/types/api";
import { productDealCardModel } from "@/components/restaurant/productDealCardModel";
import styles from "./HomepageShowcase.module.css";

export interface HomepageDish {
  menu: RestaurantMenu;
  item: RestaurantMenuItem;
}

interface HomepageShowcaseProps {
  restaurants: Restaurant[];
  restaurantsLoading: boolean;
  restaurantError: string;
  dishes: HomepageDish[];
  dishesLoading: boolean;
  dishesError: string;
  deals: PromotionalDeal[];
  dealsLoading: boolean;
  dealsError: string;
  productDeals: PublicProductDeal[];
  productDealsLoading: boolean;
  productDealsError: string;
  deliveryFeeCents: number | null;
  deliveryFeeError: string;
  communityPosts: CommunityPost[];
  communityLoading: boolean;
  communityError: string;
}

const STEPS = [
  { title: "Choose Food", description: "Explore real menus from restaurants near you.", Icon: ShoppingBag },
  { title: "Place Order", description: "Choose your items and check out securely.", Icon: CreditCard },
  { title: "Get Delivery", description: "Follow your order as it makes its way to you.", Icon: Bike }
];

const BENEFITS = [
  { title: "Fast Delivery", description: "Clear preparation details and order updates.", Icon: Truck },
  { title: "Trusted Restaurants", description: "Menus and listings from approved partners.", Icon: ShieldCheck },
  { title: "Secure Payments", description: "Protected checkout for your BiteWay orders.", Icon: CreditCard },
  { title: "Live Tracking", description: "See rider location when it is shared for your order.", Icon: MapPin },
  { title: "24/7 Support", description: "Get help through BiteWay Support.", Icon: Headset }
];

function price(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function isActiveDeal(deal: PromotionalDeal, now: number): boolean {
  const startsAt = Date.parse(deal.startsAt);
  const endsAt = deal.endsAt ? Date.parse(deal.endsAt) : null;
  return deal.status === "ACTIVE" &&
    Number.isFinite(startsAt) &&
    startsAt <= now &&
    (endsAt === null || Number.isFinite(endsAt) && endsAt > now);
}

export function HomepageShowcase({
  restaurants,
  restaurantsLoading,
  restaurantError,
  dishes,
  dishesLoading,
  dishesError,
  deals,
  dealsLoading,
  dealsError,
  productDeals,
  productDealsLoading,
  productDealsError,
  deliveryFeeCents,
  deliveryFeeError,
  communityPosts,
  communityLoading,
  communityError
}: HomepageShowcaseProps) {
  const { confirmedLocation, openLocationModal } = useCustomerLocation();
  const [favorites, setFavorites] = useState<{ restaurants: string[]; dishes: string[] }>({
    restaurants: [],
    dishes: []
  });
  const [favoritesReady, setFavoritesReady] = useState(false);
  const [favoriteNotice, setFavoriteNotice] = useState("");

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem("biteway-homepage-favorites");
      if (stored) {
        const parsed: unknown = JSON.parse(stored);
        if (typeof parsed === "object" && parsed !== null) {
          const value = parsed as Record<string, unknown>;
          setFavorites({
            restaurants: Array.isArray(value.restaurants) ? value.restaurants.filter((id): id is string => typeof id === "string") : [],
            dishes: Array.isArray(value.dishes) ? value.dishes.filter((id): id is string => typeof id === "string") : []
          });
        }
      }
    } catch {
      setFavoriteNotice("Saved favourites could not be loaded from this browser.");
    } finally {
      setFavoritesReady(true);
    }
  }, []);

  useEffect(() => {
    if (!favoritesReady) return;
    try {
      window.localStorage.setItem("biteway-homepage-favorites", JSON.stringify(favorites));
    } catch {
      setFavoriteNotice("Favourites are not being saved in this browser.");
    }
  }, [favorites, favoritesReady]);

  const featuredRestaurants = useMemo(() => {
    const unique = new Map<string, Restaurant>();
    for (const restaurant of restaurants) {
      if (!restaurant.catalogPreview && (restaurant.status === "APPROVED" || restaurant.status === "ACTIVE")) {
        unique.set(restaurant._id, restaurant);
      }
    }
    return Array.from(unique.values()).slice(0, 4);
  }, [restaurants]);

  const visibleDeals = useMemo(
    () => deals.filter((deal) => isActiveDeal(deal, Date.now())).slice(0, 6),
    [deals]
  );

  const percentOffCards = useMemo<HomepageDish[]>(() => {
    const seen = new Set<string>();
    const list: HomepageDish[] = [];
    for (const deal of productDeals) {
      const card = productDealCardModel(deal);
      if (seen.has(card.item.id)) continue;
      seen.add(card.item.id);
      list.push(card);
    }
    for (const dish of dishes) {
      if (seen.has(dish.item.id)) continue;
      if ((dish.item.discountPercent ?? 0) > 0 || Boolean(dish.item.activeDeal)) {
        seen.add(dish.item.id);
        list.push(dish);
      }
    }
    return list.slice(0, 8);
  }, [dishes, productDeals]);

  function toggleFavorite(type: "restaurants" | "dishes", id: string) {
    setFavoriteNotice("");
    setFavorites((current) => {
      const ids = current[type];
      return {
        ...current,
        [type]: ids.includes(id) ? ids.filter((savedId) => savedId !== id) : [...ids, id]
      };
    });
  }

  return <div className={styles.showcase}>
    <section className={styles.section} aria-labelledby="homepage-restaurants-title">
      <div className={styles.heading}>
        <div>
          <span className={styles.eyebrow}>GOOD FOOD, LOCAL FAVOURITES</span>
          <h2 id="homepage-restaurants-title">Featured restaurants</h2>
        </div>
        <Link className={styles.textLink} href="/restaurants">Explore all <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      {restaurantsLoading && <div className={styles.loadingState} role="status">Finding approved restaurants…</div>}
      {!restaurantsLoading && restaurantError && <p className={styles.errorState} role="alert">{restaurantError}</p>}
      {!restaurantsLoading && !restaurantError && featuredRestaurants.length === 0 && (
        confirmedLocation ? (
          <div className="bw-loc-empty-banner">
            <strong>No restaurants deliver to this location yet.</strong>
            <p className="bw-loc-modal-subtitle">No restaurants currently cover {confirmedLocation.displayAddress} within 5 km.</p>
            <button type="button" className="bw-loc-btn-primary" onClick={openLocationModal}>Change Location</button>
          </div>
        ) : (
          <p className={styles.emptyState}>Approved restaurants will appear here when available.</p>
        )
      )}
      {!restaurantsLoading && featuredRestaurants.length > 0 && <div className={styles.restaurantGrid}>
        {featuredRestaurants.map((restaurant) => {
          const image = restaurant.coverImageUrl || restaurant.logoUrl;
          const saved = favorites.restaurants.includes(restaurant._id);
          return <article className={styles.restaurantCard} key={restaurant._id}>
            <Link className={styles.restaurantImageLink} href={`/restaurants/${encodeURIComponent(restaurant._id)}`} aria-label={`View ${restaurant.name} menu`}>
              {image
                ? <img src={apiAssetUrl(image)} alt="" loading="lazy" decoding="async" />
                : <span className={styles.imageFallback}><ShoppingBag size={36} aria-hidden="true" /></span>}
              <span className={`${styles.availability} ${restaurant.isAvailable ? styles.available : styles.unavailable}`}>
                {restaurant.isAvailable ? "Open now" : "Currently unavailable"}
              </span>
            </Link>
            <button
              className={styles.favoriteButton}
              type="button"
              aria-label={saved ? `Remove ${restaurant.name} from favourites` : `Add ${restaurant.name} to favourites`}
              aria-pressed={saved}
              disabled={!favoritesReady}
              onClick={() => toggleFavorite("restaurants", restaurant._id)}
            >
              <Heart size={18} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
            </button>
            <div className={styles.restaurantBody}>
              <div className={styles.restaurantTitleRow}>
                <h3>{restaurant.name}</h3>
                {typeof restaurant.averageRating === "number"
                  ? <span className={styles.rating}><Star size={14} fill="currentColor" aria-hidden="true" /> {restaurant.averageRating.toFixed(1)}</span>
                  : <span className={styles.noRating}>No reviews yet</span>}
              </div>
              <p className={styles.restaurantCuisine}>{restaurant.cuisineCategory || "Restaurant"}</p>
              <div className={styles.restaurantMeta}>
                {restaurant.reviewCount ? <span>{restaurant.reviewCount} reviews</span> : <span>New on BiteWay</span>}
                <span><Clock3 size={14} aria-hidden="true" /> {restaurant.defaultPrepMinutes ? `Prep ~${restaurant.defaultPrepMinutes} min · ` : ""}Delivery ETA at checkout</span>
                <span title={restaurant.address}><MapPin size={14} aria-hidden="true" /> {restaurant.deliveryArea || restaurant.address}</span>
              </div>
              <div className={styles.restaurantFooter}>
                <span>{deliveryFeeCents === null ? "Delivery fee at checkout" : `Delivery ${price(deliveryFeeCents)}`}</span>
                <Link href={`/restaurants/${encodeURIComponent(restaurant._id)}`}>View menu <ArrowRight size={14} aria-hidden="true" /></Link>
              </div>
            </div>
          </article>;
        })}
      </div>}
      {deliveryFeeError && <p className={styles.feedback} role="status">Delivery fees could not be loaded; the current fee will be shown before checkout.</p>}
      {favoriteNotice && <p className={styles.feedback} role="status">{favoriteNotice}</p>}
    </section>

    <ScrollReveal>
    <section id="flash-deals" className={`${styles.section} ${styles.flashDealsSection}`} aria-labelledby="homepage-flash-deals-title">
      <div className={styles.heading}>
        <div>
          <span className={styles.flashBadge}>% OFF DEALS</span>
          <h2 id="homepage-flash-deals-title">Dishes on % Off</h2>
          <p className={styles.flashSubtitle}>Product discounts apply automatically when you add them — promo coupons apply only when you enter a code at checkout.</p>
        </div>
        <Link className={styles.textLink} href="/deals">View all % off deals <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      {productDealsLoading && dishesLoading && <div className={styles.loadingState} role="status">Loading % off product deals…</div>}
      {!productDealsLoading && productDealsError && <p className={styles.errorState} role="alert">{productDealsError}</p>}
      {!productDealsLoading && percentOffCards.length === 0 && (
        <p className={styles.emptyState}>No % off product deals are active right now. Check back soon or apply a coupon code at checkout.</p>
      )}
      {percentOffCards.length > 0 && (
        <div className={styles.foodGrid}>
          {percentOffCards.map((card) => (
            <div className={styles.foodCard} key={`flash-${card.menu.restaurant.id}-${card.item.id}`}>
              <MenuItemCard menu={card.menu} item={card.item} />
            </div>
          ))}
        </div>
      )}
    </section>
    </ScrollReveal>

    <ScrollReveal delayMs={60}>
    <section id="deals" className={`${styles.section} ${styles.offersSection}`} aria-labelledby="homepage-offers-title">
      <div className={styles.heading}>
        <div>
          <span className={styles.eyebrow}>RESTAURANT CAMPAIGNS</span>
          <h2 id="homepage-offers-title">Deals &amp; promotions</h2>
        </div>
        <Link className={styles.textLink} href="/deals">View all deals <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      {dealsLoading && visibleDeals.length === 0 && <div className={styles.loadingState} role="status">Checking restaurant campaigns…</div>}
      {!dealsLoading && dealsError && <p className={styles.errorState} role="alert">{dealsError}</p>}
      {!dealsLoading && visibleDeals.length === 0 && (
        <p className={styles.emptyState}>There are no active restaurant campaigns right now. Check back soon.</p>
      )}
      {!dealsLoading && !dealsError && visibleDeals.length > 0 && <div className={styles.offerGrid}>
        {visibleDeals.map((deal, index) => <Link
          key={deal.id}
          href={`/restaurants/${encodeURIComponent(deal.restaurantId)}`}
          className={`${styles.offerCard} ${styles[`offerTone${index % 3}`]}`}
          onClick={() => {
            trackDeal(deal.id, "click").catch((error: unknown) => {
              console.error("Could not track homepage deal click.", error);
            });
          }}
        >
          {deal.imageUrl && (
            <div className={styles.offerMedia}>
              <img src={apiAssetUrl(deal.imageUrl)} alt={deal.title} loading="lazy" decoding="async" />
            </div>
          )}
          <div className={styles.offerTopRow}>
            <span className={styles.offerBadge}>{deal.badgeText && deal.badgeText !== "MENU DEAL" ? deal.badgeText : "FEATURED"}</span>
            {deal.discountPercent > 0 && <strong className={styles.offerPercent}>{deal.discountPercent}%<small>OFF ALL ITEMS</small></strong>}
          </div>
          <div className={styles.offerCopy}>
            <span>{deal.title}</span>
            <h3>{deal.restaurantName || "Featured Restaurant"}</h3>
            {deal.description && <p>{deal.description}</p>}
          </div>
          <span className={styles.offerAction}>
            {deal.discountPercent > 0 ? `Order with ${deal.discountPercent}% off` : "Explore restaurant"} <ArrowRight size={15} aria-hidden="true" />
          </span>
        </Link>)}
      </div>}
    </section>
    </ScrollReveal>

    <ScrollReveal delayMs={60}>
    <section className={styles.section} aria-labelledby="homepage-food-title">
      <div className={styles.heading}>
        <div>
          <span className={styles.eyebrow}>FROM REAL RESTAURANT MENUS</span>
          <h2 id="homepage-food-title">Popular food items</h2>
        </div>
        <Link className={styles.textLink} href="/menu">Browse the menu <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      {dishesLoading && <div className={styles.loadingState} role="status">Loading available menu items…</div>}
      {!dishesLoading && dishesError && <p className={styles.errorState} role="alert">{dishesError}</p>}
      {!dishesLoading && !dishesError && dishes.length === 0 && <p className={styles.emptyState}>Available dishes will appear here when restaurants publish their menus.</p>}
      {!dishesLoading && dishes.length > 0 && <div className={styles.foodGrid}>
        {dishes.slice(0, 8).map(({ menu, item }) => {
          const saved = favorites.dishes.includes(item.id);
          return <div className={styles.foodCard} key={`${menu.restaurant.id}-${item.id}`}>
            <button
              className={styles.favoriteButton}
              type="button"
              aria-label={saved ? `Remove ${item.name} from favourites` : `Add ${item.name} to favourites`}
              aria-pressed={saved}
              disabled={!favoritesReady}
              onClick={() => toggleFavorite("dishes", item.id)}
            >
              <Heart size={18} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
            </button>
            <MenuItemCard menu={menu} item={item} />
          </div>;
        })}
      </div>}
      {favoriteNotice && <p className={styles.feedback} role="status">{favoriteNotice}</p>}
    </section>
    </ScrollReveal>

    <ScrollReveal delayMs={60}>
    <section className={styles.howSection} aria-labelledby="homepage-how-title">
      <div className={styles.centeredHeading}>
        <span className={styles.eyebrow}>GOOD FOOD, MADE SIMPLE</span>
        <h2 id="homepage-how-title">How BiteWay works</h2>
        <p>From choosing a meal to following your delivery, it’s easy to get started.</p>
      </div>
      <div className={styles.stepGrid}>
        {STEPS.map(({ title, description, Icon }, index) => <article className={styles.step} key={title}>
          <span className={styles.stepIcon}><Icon size={24} aria-hidden="true" /></span>
          <span className={styles.stepCount}>0{index + 1}</span>
          <h3>{title}</h3>
          <p>{description}</p>
        </article>)}
      </div>
    </section>
    </ScrollReveal>

    <ScrollReveal delayMs={60}>
    <section className={styles.trackingSection} aria-labelledby="homepage-tracking-title">
      <div className={styles.trackingArt} aria-hidden="true">
        <div className={styles.mapLine} />
        <span className={`${styles.mapPin} ${styles.mapPinStart}`}><MapPin size={22} fill="currentColor" /></span>
        <span className={styles.riderMarker}><Bike size={30} /></span>
        <span className={`${styles.mapPin} ${styles.mapPinEnd}`}><MapPin size={22} fill="currentColor" /></span>
        <span className={styles.trackingCard}><Truck size={18} /> Order updates</span>
        <span className={styles.illustrationLabel}>Illustration · not live GPS</span>
      </div>
      <div className={styles.trackingCopy}>
        <span className={styles.eyebrow}>FROM THE KITCHEN TO YOUR DOOR</span>
        <h2 id="homepage-tracking-title">Your order, in view.</h2>
        <p>Open your orders to follow status updates and see rider location when it is shared for your delivery. BiteWay never invents a live location.</p>
        <Link className={styles.primaryButton} href="/orders">Track an order <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
    </section>
    </ScrollReveal>

    <ScrollReveal delayMs={60}>
    <section className={styles.communitySection} aria-labelledby="homepage-community-title">
      <div className={styles.heading}>
        <div>
          <span className={styles.eyebrow}>GOOD FOOD IS BETTER SHARED</span>
          <h2 id="homepage-community-title">BiteWay Food Community</h2>
        </div>
        <Link className={styles.textLink} href="/community">Join the community <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
      <p className={styles.sectionIntro}>Real food moments and conversations from BiteWay members.</p>
      {communityLoading && <div className={styles.loadingState} role="status">Loading community posts…</div>}
      {!communityLoading && communityError && <p className={styles.errorState} role="alert">{communityError}</p>}
      {!communityLoading && !communityError && communityPosts.length === 0 && (
        <p className={styles.emptyState}>Fresh food stories will appear here when the community shares them.</p>
      )}
      {!communityLoading && communityPosts.length > 0 && <div className={styles.communityGrid}>
        {communityPosts.slice(0, 3).map((post) => {
          const profileLink = post.author?.username
            ? `/community/profile/${encodeURIComponent(post.author.username)}`
            : "/community";
          const mediaUrl = post.images?.[0]?.thumbnailUrl || post.images?.[0]?.url;
          return <article className={`${styles.communityCard}${mediaUrl ? "" : ` ${styles.communityCardTextOnly}`}`} key={post.id}>
            {mediaUrl && (
              <Link className={styles.communityMedia} href={`/community/posts/${encodeURIComponent(post.id)}`}>
                <img src={apiAssetUrl(mediaUrl)} alt={post.caption || "Community food post"} loading="lazy" decoding="async" />
              </Link>
            )}
            <div className={styles.communityBody}>
              <Link className={styles.communityAuthor} href={profileLink}>
                <span className={styles.authorAvatar}>{(post.author?.displayName || "B").charAt(0).toUpperCase()}</span>
                <span><strong>{post.author?.displayName || "BiteWay Member"}</strong><small>@{post.author?.username || "community"}</small></span>
              </Link>
              <Link className={styles.communityCaption} href={`/community/posts/${encodeURIComponent(post.id)}`}>
                {post.caption || "A BiteWay community moment"}
              </Link>
              <div className={styles.communityStats}>
                <span><Heart size={15} aria-hidden="true" /> {post.likesCount} likes</span>
                <span><MessageCircle size={15} aria-hidden="true" /> {post.commentsCount} comments</span>
              </div>
            </div>
          </article>;
        })}
      </div>}
    </section>
    </ScrollReveal>

    <section className={styles.benefitsSection} aria-labelledby="homepage-benefits-title">
      <div className={styles.heading}>
        <div>
          <span className={styles.eyebrow}>THE BITEWAY PROMISE</span>
          <h2 id="homepage-benefits-title">A better way to order</h2>
        </div>
      </div>
      <div className={styles.benefitGrid}>
        {BENEFITS.map(({ title, description, Icon }) => <article className={styles.benefit} key={title}>
          <span><Icon size={21} aria-hidden="true" /></span>
          <h3>{title}</h3>
          <p>{description}</p>
        </article>)}
      </div>
    </section>
  </div>;
}
