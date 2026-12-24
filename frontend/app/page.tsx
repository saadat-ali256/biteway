"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import { formatConfirmedLocationSummary } from "@/services/locationService";
import { AssetImage } from "@/components/common/AssetImage";
import { HomepageShowcase, type HomepageDish } from "@/components/home/HomepageShowcase";
import { HeroProductShowcase } from "@/components/home/HeroProductShowcase";
import { Header } from "@/components/layout/Header";
import { CustomerFooter } from "@/components/layout/CustomerFooter";
import { GlobalSearchBar } from "@/components/search/GlobalSearchBar";
import { defaultHomepageContent } from "@/constants/home";
import { apiAssetUrl } from "@/services/apiClient";
import { getCommunityFeed } from "@/services/communityService";
import { getPlatformConfig, getPublicDeals, getPublicProductDeals, trackDeal, type PromotionalDeal, type PublicProductDeal } from "@/services/marketplaceService";
import { getRestaurantMenuCatalog } from "@/services/menuCatalogService";
import { listCustomerOrders, reorderCustomerOrder, type CustomerOrder } from "@/services/orderService";
import { getRestaurantHighlights, getRestaurantPage } from "@/services/restaurantService";
import { getHomepageSettings, type HeroShowcaseSettings, type HeroShowcaseSlide, type HomepageAdVideo, type HomepageContent, type HomepagePromotion } from "@/services/siteSettingsService";
import type { CommunityPost } from "@/types/community";
import type { Restaurant, RestaurantMenu } from "@/types/api";
import styles from "./HomePage.module.css";

interface CarouselSlide {
  id: string;
  imageUrl: string;
  altText: string;
  linkUrl: string | null;
  isLocal: boolean;
}

const DEFAULT_CAROUSEL_SLIDES: CarouselSlide[] = [
  {
    id: "biteway-burger-art",
    imageUrl: "/images/biteway-carousel-burger.svg",
    altText: "Original BiteWay burger illustration",
    linkUrl: "/menu",
    isLocal: true
  },
  {
    id: "biteway-bowl-art",
    imageUrl: "/images/biteway-carousel-bowl.svg",
    altText: "Original BiteWay fresh bowl illustration",
    linkUrl: "/menu",
    isLocal: true
  },
  {
    id: "biteway-pizza-art",
    imageUrl: "/images/biteway-carousel-pizza.svg",
    altText: "Original BiteWay pizza illustration",
    linkUrl: "/menu",
    isLocal: true
  },
  {
    id: "biteway-drink-art",
    imageUrl: "/images/biteway-carousel-drink.svg",
    altText: "Original BiteWay drink and fries illustration",
    linkUrl: "/menu",
    isLocal: true
  }
];

function price(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export default function HomePage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const { confirmedLocation, locationRevision, hydrated, openLocationModal, clearLocation } = useCustomerLocation();
  const [lastCompletedOrder, setLastCompletedOrder] = useState<CustomerOrder | null>(null);
  const [lastOrderLoading, setLastOrderLoading] = useState(false);
  const [lastOrderError, setLastOrderError] = useState("");
  const [reorderingLastOrder, setReorderingLastOrder] = useState(false);
  const [reorderLastOrderError, setReorderLastOrderError] = useState("");
  const [homepage, setHomepage] = useState<HomepageContent>(defaultHomepageContent);
  const [homepageImageUrl, setHomepageImageUrl] = useState<string | null>(null);
  const [heroShowcase, setHeroShowcase] = useState<HeroShowcaseSettings>({ enabled: true, autoPlay: true, intervalMs: 4200, items: [] });
  const [homepageAdVideos, setHomepageAdVideos] = useState<HomepageAdVideo[]>([]);
  const [homepageAdVideoIndex, setHomepageAdVideoIndex] = useState(0);
  const [homepageAdVideoEnabled, setHomepageAdVideoEnabled] = useState(false);
  const [promotions, setPromotions] = useState<HomepagePromotion[]>([]);
  const [homepageError, setHomepageError] = useState("");
  const [locationQuery, setLocationQuery] = useState("");
  const [locationOpen, setLocationOpen] = useState(false);
  const locationContainerRef = useRef<HTMLDivElement>(null);
  const [deals, setDeals] = useState<PromotionalDeal[]>([]);
  const [dealsLoading, setDealsLoading] = useState(true);
  const [dealsError, setDealsError] = useState("");
  const [productDeals, setProductDeals] = useState<PublicProductDeal[]>([]);
  const [productDealsLoading, setProductDealsLoading] = useState(true);
  const [productDealsError, setProductDealsError] = useState("");
  const [recommendedRestaurants, setRecommendedRestaurants] = useState<Restaurant[]>([]);
  const [trendingDishes, setTrendingDishes] = useState<HomepageDish[]>([]);
  const [highlightsLoading, setHighlightsLoading] = useState(true);
  const [highlightsError, setHighlightsError] = useState("");
  const [communityHighlights, setCommunityHighlights] = useState<CommunityPost[]>([]);
  const [communityLoading, setCommunityLoading] = useState(true);
  const [communityError, setCommunityError] = useState("");
  const [deliveryFeeCents, setDeliveryFeeCents] = useState<number | null>(null);
  const [deliveryFeeError, setDeliveryFeeError] = useState("");
  const trackedDealImpressions = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (authLoading || user?.role !== "CUSTOMER") {
      setLastCompletedOrder(null);
      setLastOrderLoading(false);
      setLastOrderError("");
      return;
    }

    const controller = new AbortController();
    setLastOrderLoading(true);
    setLastOrderError("");
    Promise.all([
      listCustomerOrders({ status: "COMPLETED", limit: 1 }, controller.signal),
      listCustomerOrders({ status: "DELIVERED", limit: 1 }, controller.signal)
    ]).then(([completedOrders, deliveredOrders]) => {
      if (controller.signal.aborted) return;
      const mostRecent = [...completedOrders.orders, ...deliveredOrders.orders]
        .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))[0] ?? null;
      setLastCompletedOrder(mostRecent);
    }).catch((requestError: unknown) => {
      if (!controller.signal.aborted && !(requestError instanceof Error && requestError.name === "AbortError")) {
        setLastOrderError(requestError instanceof Error ? requestError.message : "Your last order could not be loaded.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLastOrderLoading(false);
    });

    return () => controller.abort();
  }, [authLoading, user]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (locationContainerRef.current && !locationContainerRef.current.contains(event.target as Node)) {
        setLocationOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLocationOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const [carouselImageError, setCarouselImageError] = useState("");
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const locationSuggestions = useMemo(() => {
    const seen = new Map<string, string>();
    const addLocation = (raw?: string | null) => {
      const clean = raw?.trim();
      if (!clean || clean.length < 2) return;
      const key = clean.toLowerCase();
      if (!seen.has(key)) seen.set(key, clean);
    };
    for (const r of restaurants) {
      addLocation(r.deliveryArea);
      if (r.address) {
        r.address.split(",").forEach((part) => {
          const trimmed = part.trim();
          if (trimmed.length >= 3 && trimmed.length <= 40) addLocation(trimmed);
        });
      }
    }
    ["Lahore", "Gulberg", "DHA Lahore", "Johar Town", "Model Town", "Bahria Town"].forEach(addLocation);
    const q = locationQuery.trim().toLowerCase();
    const all = Array.from(seen.values());
    if (!q) return all.slice(0, 8);
    return all.filter((item) => item.toLowerCase().includes(q)).slice(0, 8);
  }, [restaurants, locationQuery]);
  const [menus, setMenus] = useState<RestaurantMenu[]>([]);
  const [menuLoading, setMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState("");
  const [menuWarning, setMenuWarning] = useState("");
  const [menuRetry, setMenuRetry] = useState(0);
  const [carouselPaused, setCarouselPaused] = useState(false);
  const categoryRail = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    getHomepageSettings(controller.signal)
      .then((settings) => {
        setHomepage(settings.content);
        setHomepageImageUrl(settings.imageUrl);
        setPromotions(settings.promotions);
        setHomepageAdVideos(settings.adVideos);
        setHomepageAdVideoIndex(0);
        setHomepageAdVideoEnabled(settings.adVideoEnabled);
        setHeroShowcase(settings.heroShowcase);
      })
      .catch((requestError: unknown) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setHomepageError(requestError instanceof Error ? requestError.message : "Homepage settings could not be loaded.");
        }
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const controller = new AbortController();
    const coords = confirmedLocation
      ? { latitude: confirmedLocation.latitude, longitude: confirmedLocation.longitude }
      : null;
    setDeals([]);
    setProductDeals([]);
    setRecommendedRestaurants([]);
    setTrendingDishes([]);
    setDealsError("");
    setProductDealsError("");
    setHighlightsError("");
    setCommunityError("");
    setDeliveryFeeError("");
    setDealsLoading(true);
    setProductDealsLoading(true);
    setHighlightsLoading(true);
    setCommunityLoading(true);

    getPublicDeals(coords, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setDeals(res);
        res.slice(0, 6).forEach((deal) => {
          if (!trackedDealImpressions.current.has(deal.id)) {
            trackedDealImpressions.current.add(deal.id);
            trackDeal(deal.id, "impression").catch(() => undefined);
          }
        });
      })
      .catch((requestError: unknown) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setDealsError(requestError instanceof Error ? requestError.message : "Current offers could not be loaded.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setDealsLoading(false);
      });
    getPublicProductDeals(coords, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setProductDeals(res);
      })
      .catch((requestError: unknown) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setProductDealsError(requestError instanceof Error ? requestError.message : "Product deals could not be loaded.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setProductDealsLoading(false);
      });

    getRestaurantHighlights(coords, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setRecommendedRestaurants(res.recommendedRestaurants);
        setTrendingDishes(res.trendingDishes.map(({ menu, item }) => ({ menu, item })));
      })
      .catch((requestError: unknown) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setHighlightsError(requestError instanceof Error ? requestError.message : "Restaurant highlights could not be loaded.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setHighlightsLoading(false);
      });

    getCommunityFeed({ tab: "trending", limit: 3 }, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setCommunityHighlights(res.posts);
      })
      .catch((requestError: unknown) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setCommunityError(requestError instanceof Error ? requestError.message : "Community posts could not be loaded.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCommunityLoading(false);
      });

    getPlatformConfig(controller.signal)
      .then((config) => {
        if (!controller.signal.aborted) setDeliveryFeeCents(config.deliveryFeeCents);
      })
      .catch((requestError: unknown) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setDeliveryFeeError(requestError instanceof Error ? requestError.message : "Delivery fees could not be loaded.");
        }
      });

    return () => controller.abort();
  }, [confirmedLocation, hydrated, locationRevision]);

  useEffect(() => {
    if (!hydrated) return;
    const controller = new AbortController();
    let active = true;
    setRestaurants([]);
    setMenus([]);
    setMenuLoading(true);
    setMenuError("");
    setMenuWarning("");

    getRestaurantPage({
      limit: 50,
      ...(confirmedLocation
        ? {
            latitude: confirmedLocation.latitude,
            longitude: confirmedLocation.longitude,
            sortBy: "distance",
            sortOrder: "asc"
          }
        : { sortBy: "createdAt", sortOrder: "desc" })
    }, controller.signal)
      .then(async ({ restaurants: latestRestaurants }) => {
        if (!active) return;
        setRestaurants(latestRestaurants);
        const catalogTargets = [
          ...latestRestaurants.filter((restaurant) => !restaurant.catalogPreview).slice(0, 4),
          ...latestRestaurants.filter((restaurant) => restaurant.catalogPreview).slice(0, 4)
        ];
        const catalog = await getRestaurantMenuCatalog(catalogTargets, controller.signal);
        if (!active) return;
        setMenus(catalog.menus);
        if (catalog.failedRestaurantNames.length > 0) {
          setMenuWarning(`Menus could not be loaded for: ${catalog.failedRestaurantNames.join(", ")}.`);
        }
      })
      .catch((requestError: unknown) => {
        if (active && !(requestError instanceof Error && requestError.name === "AbortError")) {
          setMenuError(requestError instanceof Error ? requestError.message : "Menu items could not be loaded.");
        }
      })
      .finally(() => {
        if (active) setMenuLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [confirmedLocation, hydrated, locationRevision, menuRetry]);

  const featuredDishes = useMemo(() => menus.flatMap((menu) =>
    menu.items.map((item) => ({ menu, item }))
  ), [menus]);
  const availableDishes = useMemo(() => featuredDishes.filter(({ menu, item }) =>
    !menu.restaurant.catalogPreview && menu.restaurant.isAvailable && item.isAvailable
  ), [featuredDishes]);
  const popularDishes = useMemo(() => {
    const seen = new Set<string>();
    return [...trendingDishes, ...availableDishes].filter(({ menu, item }) => {
      if (menu.restaurant.catalogPreview || !menu.restaurant.isAvailable || !item.isAvailable || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    }).slice(0, 8);
  }, [trendingDishes, availableDishes]);
  const homepageRestaurants = useMemo(
    () => [...recommendedRestaurants, ...restaurants],
    [recommendedRestaurants, restaurants]
  );
  const featuredRestaurants = useMemo(
    () => homepageRestaurants.filter((restaurant) => !restaurant.catalogPreview &&
      (restaurant.status === "APPROVED" || restaurant.status === "ACTIVE")),
    [homepageRestaurants]
  );
  const heroDish = useMemo(() =>
    availableDishes.find(({ item }) => Boolean(item.imageUrl)) ?? availableDishes[0] ?? null,
  [availableDishes]);
  const heroImageRestaurant = heroDish?.menu.restaurant ?? restaurants.find((restaurant) =>
    Boolean(restaurant.coverImageUrl || restaurant.logoUrl)
  );
  const heroImageUrl = homepageImageUrl
    ? apiAssetUrl(homepageImageUrl)
    : heroDish?.item.imageUrl
      ? apiAssetUrl(heroDish.item.imageUrl)
      : heroImageRestaurant?.coverImageUrl || heroImageRestaurant?.logoUrl
        ? apiAssetUrl(heroImageRestaurant.coverImageUrl || heroImageRestaurant.logoUrl || "")
        : "/images/biteway-carousel-burger.svg";
  const heroImageAlt = homepageImageUrl
    ? homepage.reorderBannerImageAlt
    : heroDish
      ? `${heroDish.item.name} from ${heroDish.menu.restaurant.name}`
      : "BiteWay food";
  const nearbyRestaurantIds = useMemo(() => {
    const ids = new Set<string>();
    for (const r of restaurants) ids.add(r._id);
    for (const r of recommendedRestaurants) ids.add(r._id);
    return ids;
  }, [recommendedRestaurants, restaurants]);
  const heroShowcaseResult = useMemo<{
    slides: HeroShowcaseSlide[];
    deliveryUnavailableMessage: string;
  }>(() => {
    if (!heroShowcase.enabled) return { slides: [], deliveryUnavailableMessage: "" };

    const seen = new Set<string>();
    const fallbackDishes = [...trendingDishes, ...availableDishes]
      .filter(({ menu, item }) => {
        if (menu.restaurant.catalogPreview || !menu.restaurant.isAvailable || !item.isAvailable || seen.has(item.id)) return false;
        if (confirmedLocation && !nearbyRestaurantIds.has(menu.restaurant.id)) return false;
        seen.add(item.id);
        return Boolean(item.imageUrl);
      })
      .slice(0, 6);
    const localSource = fallbackDishes.length > 0
      ? fallbackDishes
      : (heroDish && (!confirmedLocation || nearbyRestaurantIds.has(heroDish.menu.restaurant.id)) ? [heroDish] : []);
    const buildLocalSlides = () => localSource.map(({ menu, item }, idx) => {
      const dp = item.discountPercent ?? 0;
      const finalPrice = dp > 0 ? Math.max(0, Math.round(item.price * (100 - dp) / 100)) : item.price;
      return {
        id: `live-${item.id}`,
        menuItemId: item.id,
        restaurantId: menu.restaurant.id,
        restaurantName: menu.restaurant.name,
        itemName: item.name,
        title: item.name,
        subtitle: item.description ?? null,
        badgeText: item.isBestseller ? "Popular" : null,
        customTitle: null,
        customSubtitle: null,
        imageUrl: item.imageUrl ?? null,
        customImageUrl: null,
        menuImageUrl: item.imageUrl ?? null,
        priceCents: finalPrice,
        originalPriceCents: item.price,
        discountPercent: dp,
        averageRating: item.rating?.averageRating ?? null,
        reviewCount: item.rating?.reviewCount ?? null,
        ratingOverride: null,
        reviewCountOverride: null,
        verifiedAverageRating: item.rating?.averageRating ?? null,
        verifiedReviewCount: item.rating?.reviewCount ?? 0,
        isAvailable: item.isAvailable,
        isActive: true,
        displayOrder: idx,
        href: `/restaurants/${encodeURIComponent(menu.restaurant.id)}?item=${encodeURIComponent(item.id)}`
      };
    });

    if (!confirmedLocation) {
      return {
        slides: heroShowcase.items.length > 0 ? heroShowcase.items : buildLocalSlides(),
        deliveryUnavailableMessage: ""
      };
    }

    const nearbyCurated = heroShowcase.items.filter((slide) => nearbyRestaurantIds.has(slide.restaurantId));
    if (nearbyCurated.length > 0) {
      return { slides: nearbyCurated, deliveryUnavailableMessage: "" };
    }

    const localSlides = buildLocalSlides();
    if (localSlides.length > 0) {
      return { slides: localSlides, deliveryUnavailableMessage: "" };
    }

    if (menuLoading || highlightsLoading) {
      return { slides: [], deliveryUnavailableMessage: "" };
    }

    return {
      slides: heroShowcase.items.slice(0, 1),
      deliveryUnavailableMessage: "This product cannot be delivered to your selected location."
    };
  }, [availableDishes, confirmedLocation, heroDish, heroShowcase, highlightsLoading, menuLoading, nearbyRestaurantIds, trendingDishes]);
  const carouselSlides = useMemo<CarouselSlide[]>(() => {
    const extractRestaurantId = (linkUrl: string | null | undefined): string | null => {
      if (!linkUrl) return null;
      const m = linkUrl.match(/\/restaurants\/([a-fA-F0-9]{24})/i);
      return m ? m[1] : null;
    };
    if (confirmedLocation) {
      if (!menuLoading && !highlightsLoading && nearbyRestaurantIds.size === 0) {
        return [];
      }
      const matchingPromotions = promotions.filter((promotion) => {
        const linkedId = extractRestaurantId(promotion.linkUrl);
        return !linkedId || nearbyRestaurantIds.has(linkedId);
      });
      if (matchingPromotions.length > 0) {
        return matchingPromotions.map((promotion) => ({ ...promotion, isLocal: false }));
      }
      return nearbyRestaurantIds.size > 0 ? DEFAULT_CAROUSEL_SLIDES : [];
    }

    if (promotions.length > 0) {
      return promotions.map((promotion) => ({
        ...promotion,
        isLocal: false
      }));
    }

    return DEFAULT_CAROUSEL_SLIDES;
  }, [confirmedLocation, highlightsLoading, menuLoading, nearbyRestaurantIds, promotions]);
  const currentHomepageAdVideo = useMemo(() => {
    if (confirmedLocation && !menuLoading && !highlightsLoading && nearbyRestaurantIds.size === 0) {
      return null;
    }
    return homepageAdVideos[homepageAdVideoIndex] ?? homepageAdVideos[0] ?? null;
  }, [confirmedLocation, highlightsLoading, homepageAdVideoIndex, homepageAdVideos, menuLoading, nearbyRestaurantIds]);
  const lastOrderDeliverable = !confirmedLocation
    || menuLoading
    || highlightsLoading
    || !lastCompletedOrder?.restaurant?.id
    || nearbyRestaurantIds.has(lastCompletedOrder.restaurant.id);

  function scrollRail(rail: { current: HTMLDivElement | null }, direction: number) {
    rail.current?.scrollBy({ left: direction * rail.current.clientWidth * 0.75, behavior: "smooth" });
  }

  async function reorderLastCompletedOrder() {
    if (!lastCompletedOrder || reorderingLastOrder) return;
    setReorderingLastOrder(true);
    setReorderLastOrderError("");
    try {
      const result = await reorderCustomerOrder(lastCompletedOrder.id);
      if (result.addedItems.length === 0) {
        setReorderLastOrderError("None of the items from that order are available to reorder.");
        return;
      }
      router.push("/checkout");
    } catch (requestError) {
      setReorderLastOrderError(requestError instanceof Error ? requestError.message : "Unable to reorder your last order.");
    } finally {
      setReorderingLastOrder(false);
    }
  }

  function renderCarouselSlides(duplicate: boolean) {
    return carouselSlides.map((slide, index) => {
      const imageUrl = slide.isLocal ? slide.imageUrl : apiAssetUrl(slide.imageUrl);
      const image = <img
        src={imageUrl}
        alt={duplicate ? "" : slide.altText}
        loading={duplicate ? "lazy" : slide.isLocal || index < 2 ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
        onError={() => {
          if (!duplicate) setCarouselImageError("A homepage promotional image could not be loaded.");
        }}
      />;

      return <article
        className={styles.promotionCard}
        key={`${duplicate ? "copy" : "slide"}-${slide.id}`}
      >
        <img
          className={styles.promotionCardBackdrop}
          src={imageUrl}
          alt=""
          aria-hidden="true"
          loading={duplicate ? "lazy" : slide.isLocal || index < 2 ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          onError={() => {
            if (!duplicate) setCarouselImageError("A homepage promotional image could not be loaded.");
          }}
        />
        {!duplicate && slide.linkUrl
          ? <Link href={slide.linkUrl} aria-label={slide.altText}>{image}</Link>
          : image}
      </article>;
    });
  }

  return <main className={styles.homePage}>
    <Header />
    <div className={styles.content}>
      <section className={styles.hero} aria-labelledby="homepage-hero-title">
        <div className={styles.heroCopy}>
          <span className={styles.heroEyebrow}>{homepage.heroEyebrow}</span>
          <h1 id="homepage-hero-title">
            {homepage.heroTitle} <span>{homepage.heroHighlight}</span>
          </h1>
          <p className={styles.heroDescription}>{homepage.heroDescription}</p>
          <GlobalSearchBar
            formClassName={styles.heroSearch}
            svgClassName={styles.searchIcon}
            inputId="homepage-search"
            placeholder={homepage.searchPlaceholder}
            buttonLabel={homepage.searchButtonLabel}
          />
          <div className={styles.heroActions}>
            <Link className="bw-button bw-button-secondary" href="/restaurants">Browse restaurants</Link>
            <p className={styles.heroNote}>{homepage.heroNote}</p>
          </div>
          <div className="bw-global-search-wrap" ref={locationContainerRef}>
            <div className="bw-loc-badge-row" role="region" aria-label="Customer delivery location selector">
              <div>
                <strong>
                  {confirmedLocation
                    ? `Delivering to: ${formatConfirmedLocationSummary(confirmedLocation)}`
                    : "Where should we deliver your order?"}
                </strong>
                <p className="bw-loc-modal-subtitle">
                  {confirmedLocation
                    ? `Strictly showing restaurants within 5 km (${confirmedLocation.latitude.toFixed(4)}, ${confirmedLocation.longitude.toFixed(4)})`
                    : "Pin your location on the map, search an address, or use GPS to see restaurants within 5 km."}
                </p>
              </div>
              <div className="bw-loc-modal-actions">
                <button type="button" className="bw-loc-btn-primary" onClick={openLocationModal}>
                  {confirmedLocation ? "Change Location" : "Select Delivery Location"}
                </button>
                {confirmedLocation && (
                  <button type="button" className="bw-loc-btn-secondary" onClick={clearLocation}>
                    Clear
                  </button>
                )}
              </div>
            </div>
            <form
              className="bw-hero-location"
              role="search"
              aria-label="Location restaurant discovery"
              onSubmit={(event) => {
                event.preventDefault();
                setLocationOpen(false);
                const clean = locationQuery.trim();
                router.push(clean ? `/restaurants?location=${encodeURIComponent(clean)}` : "/restaurants");
              }}
            >
              <input
                type="text"
                value={locationQuery}
                onFocus={() => setLocationOpen(true)}
                onChange={(event) => {
                  setLocationQuery(event.target.value);
                  if (!locationOpen) setLocationOpen(true);
                }}
                maxLength={100}
                placeholder="Find restaurants delivering to your area or city…"
                aria-label="Delivery city or area"
                aria-expanded={locationOpen}
                aria-autocomplete="list"
              />
              <button type="submit" className="bw-button bw-button-secondary">Find nearby</button>
            </form>
            {locationOpen && (
              <div className="bw-global-search-popover" role="listbox" aria-label="Area and city suggestions">
                <div className="bw-search-popover-heading">
                  {locationQuery.trim() ? "Matching areas & cities" : "Popular areas & cities"}
                </div>
                <div className="bw-search-suggestion-list">
                  {locationSuggestions.map((area) => (
                    <button
                      key={area}
                      type="button"
                      role="option"
                      aria-selected={false}
                      className="bw-search-suggestion-item"
                      onClick={() => {
                        setLocationQuery(area);
                        setLocationOpen(false);
                        router.push(`/restaurants?location=${encodeURIComponent(area)}`);
                      }}
                    >
                      <span><strong>{area}</strong></span>
                      <span className="bw-search-suggestion-badge">AREA</span>
                    </button>
                  ))}
                  {locationSuggestions.length === 0 && locationQuery.trim() && (
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      className="bw-search-suggestion-item"
                      onClick={() => {
                        const clean = locationQuery.trim();
                        setLocationOpen(false);
                        router.push(`/restaurants?location=${encodeURIComponent(clean)}`);
                      }}
                    >
                      <span>Find restaurants near <strong>“{locationQuery.trim()}”</strong></span>
                      <span className="bw-search-suggestion-badge">SEARCH</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
          <div className={styles.heroFacts} aria-label="BiteWay ordering features">
            <span><i aria-hidden="true">✓</i> Real restaurant menus</span>
            <span><i aria-hidden="true">✓</i> Delivery or pickup</span>
          </div>
        </div>
        <HeroProductShowcase
          slides={heroShowcaseResult.slides}
          autoPlay={heroShowcase.autoPlay}
          intervalMs={heroShowcase.intervalMs}
          fallbackImageUrl={heroImageUrl}
          fallbackImageAlt={heroImageAlt}
          deliveryUnavailableMessage={heroShowcaseResult.deliveryUnavailableMessage}
          onChangeLocation={openLocationModal}
          styles={styles}
        />
      </section>

      <section className={styles.categorySection} aria-labelledby="category-title">
        <div className={styles.sectionHeading}>
          <div>
            <span className={styles.sectionEyebrow}>{homepage.categoriesEyebrow}</span>
            <h2 className={styles.sectionTitle} id="category-title">{homepage.categoriesTitle}</h2>
          </div>
          <div className={`${styles.railControls} ${styles.categoryControls}`}>
            <button type="button" aria-label="Scroll categories left" onClick={() => scrollRail(categoryRail, -1)}>‹</button>
            <button type="button" aria-label="Scroll categories right" onClick={() => scrollRail(categoryRail, 1)}>›</button>
          </div>
        </div>
        {menuLoading && <p className={styles.statusMessage} role="status">Loading menu categories…</p>}
        {menuError && <div className={styles.errorMessage} role="alert">
          <span>{menuError}</span>
          <button type="button" onClick={() => setMenuRetry((retry) => retry + 1)}>Try again</button>
        </div>}
        {menuWarning && <p className={styles.warningMessage} role="status">{menuWarning}</p>}
        {homepage.categories.length > 0 && <div className={styles.categoryRail} ref={categoryRail}>
          {homepage.categories.map((category, index) => <Link
            className={styles.categoryCard}
            href={`/menu?category=${encodeURIComponent(category.name)}`}
            key={`${category.name}-${index}`}
          >
            <span className={styles.categoryImage}>
              {category.imageUrl
                ? <img src={apiAssetUrl(category.imageUrl)} alt="" loading="lazy" />
                : <span aria-hidden="true">{category.emoji}</span>}
            </span>
            <span className={styles.categoryName}>{category.name}</span>
          </Link>)}
        </div>}
      </section>

      <HomepageShowcase
        restaurants={homepageRestaurants}
        restaurantsLoading={menuLoading || highlightsLoading}
        restaurantError={menuError || (featuredRestaurants.length === 0 ? highlightsError : "")}
        dishes={popularDishes}
        dishesLoading={menuLoading || highlightsLoading}
        dishesError={menuError || (popularDishes.length === 0 ? highlightsError : "")}
        deals={deals}
        dealsLoading={dealsLoading}
        dealsError={dealsError}
        productDeals={productDeals}
        productDealsLoading={productDealsLoading}
        productDealsError={productDealsError}
        deliveryFeeCents={deliveryFeeCents}
        deliveryFeeError={deliveryFeeError}
        communityPosts={communityHighlights}
        communityLoading={communityLoading}
        communityError={communityError}
      />

      <section id="promotions-highlights" className={styles.promotions} aria-labelledby="promotions-title">
        <div className={styles.sectionHeading}>
          <div>
            <span className={styles.sectionEyebrow}>MADE FOR YOUR NEXT CRAVING</span>
            <h2 className={styles.sectionTitle} id="promotions-title">Promotions &amp; highlights</h2>
          </div>
          <Link className={styles.sectionLink} href="/restaurants">Explore restaurants <span aria-hidden="true">→</span></Link>
        </div>
        <p className={styles.sectionDescription}>Food and restaurant highlights currently featured on BiteWay.</p>
        {homepageError && <p className={styles.errorMessage} role="alert">{homepageError}</p>}
        {carouselImageError && <p className={styles.warningMessage} role="status">{carouselImageError}</p>}
        {carouselSlides.length === 0 ? (
          <div className="bw-loc-empty-banner">
            <strong>No promotions or highlights available for this location yet.</strong>
            <p className="bw-loc-modal-subtitle">Promotions &amp; highlights follow your selected 5 km delivery zone.</p>
            <button type="button" className="bw-loc-btn-primary" onClick={openLocationModal}>Change Location</button>
          </div>
        ) : (
          <div
            className={`${styles.promotionViewport} ${carouselPaused ? styles.promotionPaused : ""}`}
            onMouseEnter={() => setCarouselPaused(true)}
            onMouseLeave={() => setCarouselPaused(false)}
            onFocusCapture={() => setCarouselPaused(true)}
            onBlurCapture={() => setCarouselPaused(false)}
          >
            <div className={`${styles.promotionTrack} ${carouselSlides.length === 1 ? styles.singlePromotionTrack : ""}`}>
              <div className={styles.promotionGroup}>{renderCarouselSlides(false)}</div>
              {carouselSlides.length > 1 && [1, 2, 3].map((copy) => <div className={styles.promotionGroup} aria-hidden="true" key={`carousel-copy-${copy}`}>
                {renderCarouselSlides(true)}
              </div>)}
            </div>
          </div>
        )}
      </section>

      {homepage.reorderBannerEnabled && <section className={styles.reorderBanner} aria-labelledby="reorder-banner-title">
        <div className={styles.reorderBannerImage}>
          <img
            src={lastCompletedOrder?.restaurant?.imageUrl
              ? apiAssetUrl(lastCompletedOrder.restaurant.imageUrl)
              : homepageImageUrl
                ? apiAssetUrl(homepageImageUrl)
                : "/images/biteway-carousel-burger.svg"}
            alt={lastCompletedOrder?.restaurant?.name
              ? `${lastCompletedOrder.restaurant.name}, your most recent completed order`
              : homepage.reorderBannerImageAlt}
            loading="lazy"
            decoding="async"
          />
        </div>
        <div className={styles.reorderBannerCopy}>
          <span className={styles.sectionEyebrow}>
            {lastCompletedOrder ? "YOUR LAST ORDER" : homepage.reorderBannerEyebrow}
          </span>
          <h2 id="reorder-banner-title">{homepage.reorderBannerTitle}</h2>
          {lastCompletedOrder && <p className={styles.lastOrderSummary}>
            {lastCompletedOrder.restaurant?.name ?? "Restaurant"} ·{" "}
            {lastCompletedOrder.items.slice(0, 2).map((item) => `${item.quantity} × ${item.itemName}`).join(", ")}
            {lastCompletedOrder.items.length > 2 ? ` +${lastCompletedOrder.items.length - 2} more` : ""}
          </p>}
          {lastOrderLoading && <p className={styles.lastOrderSummary} role="status">Finding your last order…</p>}
          {lastOrderError && <p className={styles.lastOrderError} role="alert">{lastOrderError}</p>}
          {reorderLastOrderError && <p className={styles.lastOrderError} role="alert">{reorderLastOrderError}</p>}
        </div>
        {lastCompletedOrder && user?.role === "CUSTOMER"
          ? lastOrderDeliverable
            ? <button className="bw-button bw-button-primary" type="button" onClick={() => void reorderLastCompletedOrder()} disabled={reorderingLastOrder}>
              {reorderingLastOrder ? "Preparing your order…" : homepage.reorderBannerButtonLabel} <span aria-hidden="true">→</span>
            </button>
            : <button className="bw-button bw-button-secondary" type="button" onClick={openLocationModal}>
              Outside radius · Change Location
            </button>
          : <Link className="bw-button bw-button-primary" href={homepage.reorderBannerLinkUrl}>
            {homepage.reorderBannerButtonLabel} <span aria-hidden="true">→</span>
          </Link>}
      </section>}

      {!authLoading && !user && <section className={styles.accountBanner} aria-labelledby="account-title">
        <div>
          <span className={styles.sectionEyebrow}>{homepage.accountBannerEyebrow}</span>
          <h2 id="account-title">{homepage.accountBannerTitle}</h2>
          <p>{homepage.accountBannerDescription}</p>
        </div>
        <Link className="bw-button bw-button-primary" href="/register">{homepage.accountBannerButtonLabel} <span aria-hidden="true">→</span></Link>
      </section>}

      {homepageAdVideoEnabled && currentHomepageAdVideo && <section className={styles.adVideoSection} aria-labelledby="homepage-ad-video-title">
        <div className={styles.sectionHeading}>
          <div>
            <span className={styles.sectionEyebrow}>SPONSORED</span>
            <h2 className={styles.sectionTitle} id="homepage-ad-video-title">Advertisement</h2>
          </div>
        </div>
        <video
          key={currentHomepageAdVideo.id}
          className={styles.adVideoPlayer}
          src={apiAssetUrl(currentHomepageAdVideo.url)}
          autoPlay
          muted
          loop={homepageAdVideos.length === 1}
          preload="auto"
          playsInline
          onEnded={() => setHomepageAdVideoIndex((index) => (index + 1) % homepageAdVideos.length)}
        />
      </section>}

    </div>
    <CustomerFooter homepage footerText={homepage.footerText} />
  </main>;
}
