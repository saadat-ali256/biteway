"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Header } from "@/components/layout/Header";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import { CustomerFooter } from "@/components/layout/CustomerFooter";
import { GlobalSearchBar } from "@/components/search/GlobalSearchBar";
import { MenuItemCard } from "@/components/restaurant/MenuItemCard";
import { RestaurantCard } from "@/components/restaurant/RestaurantCard";
import { apiAssetUrl } from "@/services/apiClient";
import {
  searchGlobal,
  type GlobalSearchResponse,
  type GlobalSearchScope,
  type GlobalSearchSort
} from "@/services/searchService";
import type { RestaurantMenu } from "@/types/api";
import "@/components/search/search.css";

const SCOPE_TABS: Array<{ key: GlobalSearchScope; label: string }> = [
  { key: "all", label: "All" },
  { key: "restaurants", label: "Restaurants" },
  { key: "dishes", label: "Dishes" },
  { key: "categories", label: "Categories & Cuisines" },
  { key: "ingredients", label: "Ingredients & Dietary" },
  { key: "posts", label: "Community Posts" },
  { key: "profiles", label: "Profiles" },
  { key: "hashtags", label: "Hashtags" },
  { key: "offers", label: "Offers" }
];

const QUICK_SAMPLE_SEARCHES = ["biryani", "sasti burger", "بریانی", "vegan", "spicy"];

function priceDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export default function GlobalSearchPage() {
  const router = useRouter();
  const { confirmedLocation, locationRevision, hydrated } = useCustomerLocation();
  const [initialized, setInitialized] = useState(false);

  const [inputQuery, setInputQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [scope, setScope] = useState<GlobalSearchScope>("all");
  const [sort, setSort] = useState<GlobalSearchSort>("relevance");
  const [cuisine, setCuisine] = useState("");
  const [category, setCategory] = useState("");
  const [dietary, setDietary] = useState("");
  const [restaurantId, setRestaurantId] = useState("");
  const [minPriceDollars, setMinPriceDollars] = useState("");
  const [maxPriceDollars, setMaxPriceDollars] = useState("");
  const [minRating, setMinRating] = useState("");
  const [availableOnly, setAvailableOnly] = useState(false);
  const [page, setPage] = useState(1);

  const [retryCount, setRetryCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState<GlobalSearchResponse | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = (params.get("q") ?? params.get("search") ?? "").slice(0, 160);
    const t = (params.get("type") ?? "all") as GlobalSearchScope;
    const s = (params.get("sort") ?? "relevance") as GlobalSearchSort;

    setInputQuery(q);
    setAppliedQuery(q);
    if (SCOPE_TABS.some((tab) => tab.key === t)) setScope(t);
    if (["relevance", "rating", "price-low", "price-high", "newest", "popular"].includes(s)) setSort(s);
    setCuisine((params.get("cuisine") ?? "").slice(0, 60));
    setCategory((params.get("category") ?? "").slice(0, 60));
    setDietary((params.get("dietary") ?? "").slice(0, 40));
    setRestaurantId((params.get("restaurantId") ?? "").slice(0, 40));
    setMinPriceDollars(params.get("minPrice") ?? "");
    setMaxPriceDollars(params.get("maxPrice") ?? "");
    setMinRating(params.get("minRating") ?? "");
    setAvailableOnly(params.get("availableOnly") === "true");
    const initialPage = Number(params.get("page") ?? 1);
    setPage(Number.isFinite(initialPage) && initialPage >= 1 ? Math.trunc(initialPage) : 1);
    setInitialized(true);
  }, []);

  useEffect(() => {
    if (!initialized || !hydrated) return;
    const params = new URLSearchParams();
    if (appliedQuery) params.set("q", appliedQuery);
    if (scope !== "all") params.set("type", scope);
    if (sort !== "relevance") params.set("sort", sort);
    if (cuisine) params.set("cuisine", cuisine);
    if (category) params.set("category", category);
    if (dietary) params.set("dietary", dietary);
    if (restaurantId) params.set("restaurantId", restaurantId);
    if (minPriceDollars) params.set("minPrice", minPriceDollars);
    if (maxPriceDollars) params.set("maxPrice", maxPriceDollars);
    if (minRating) params.set("minRating", minRating);
    if (availableOnly) params.set("availableOnly", "true");
    if (page > 1) params.set("page", String(page));

    const qs = params.toString();
    router.replace(qs ? `/search?${qs}` : "/search", { scroll: false });

    const minCents = minPriceDollars.trim() !== "" ? Math.round(Number(minPriceDollars) * 100) : undefined;
    const maxCents = maxPriceDollars.trim() !== "" ? Math.round(Number(maxPriceDollars) * 100) : undefined;
    const ratingVal = minRating.trim() !== "" ? Number(minRating) : undefined;

    if (minCents !== undefined && maxCents !== undefined && minCents > maxCents) {
      setLoading(false);
      setError("Minimum price cannot exceed maximum price.");
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError("");
    setData(null);

    searchGlobal(
      {
        q: appliedQuery,
        type: scope,
        sort,
        cuisine: cuisine || undefined,
        category: category || undefined,
        dietary: dietary || undefined,
        restaurantId: restaurantId || undefined,
        minPriceCents: minCents !== undefined && Number.isFinite(minCents) && minCents >= 0 ? minCents : undefined,
        maxPriceCents: maxCents !== undefined && Number.isFinite(maxCents) && maxCents >= 0 ? maxCents : undefined,
        minRating: ratingVal !== undefined && Number.isFinite(ratingVal) && ratingVal > 0 ? ratingVal : undefined,
        availableOnly,
        ...(confirmedLocation ? { latitude: confirmedLocation.latitude, longitude: confirmedLocation.longitude } : {}),
        page,
        limit: scope === "all" ? 12 : 18
      },
      controller.signal
    )
      .then((res) => {
        if (!controller.signal.aborted) setData(res);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted && !(err instanceof Error && err.name === "AbortError")) {
          setError(err instanceof Error ? err.message : "Unable to load search results.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [
    appliedQuery,
    availableOnly,
    category,
    confirmedLocation,
    cuisine,
    dietary,
    hydrated,
    initialized,
    locationRevision,
    maxPriceDollars,
    minPriceDollars,
    minRating,
    page,
    restaurantId,
    retryCount,
    router,
    scope,
    sort
  ]);

  function runNewQuery(nextQuery: string, nextScope?: GlobalSearchScope) {
    setInputQuery(nextQuery);
    setAppliedQuery(nextQuery);
    if (nextScope) setScope(nextScope);
    setPage(1);
  }

  function resetAllFilters() {
    setSort("relevance");
    setCuisine("");
    setCategory("");
    setDietary("");
    setRestaurantId("");
    setMinPriceDollars("");
    setMaxPriceDollars("");
    setMinRating("");
    setAvailableOnly(false);
    setPage(1);
  }

  const counts = data?.counts;
  const results = data?.results;
  const showSection = (target: Exclude<GlobalSearchScope, "all">, listLen: number) =>
    (scope === "all" || scope === target) && listLen > 0;

  return (
    <main className="commerce-page">
      <Header />
      <section className="commerce-shell bw-search-page-shell">
        <div className="bw-search-hero">
          <div>
            <span className="commerce-eyebrow">SMART GLOBAL SEARCH</span>
            <h1 className="csp-inline-ec69c77fcd0e">Search everything on BiteWay</h1>
            <p className="csp-inline-35313124a01a">
              Find restaurants, dishes, cuisines, ingredients, community posts, profiles, hashtags, and active offers in English, Roman Urdu, or Urdu.
            </p>
          </div>

          <GlobalSearchBar
            value={inputQuery}
            onChange={setInputQuery}
            onSearchSubmit={(q) => runNewQuery(q)}
          />

          <div className="bw-search-chip-row" aria-label="Example multilingual searches">
            <span className="csp-inline-50bf2eb37306">Try:</span>
            {QUICK_SAMPLE_SEARCHES.map((sample) => (
              <button
                key={sample}
                type="button"
                className="bw-search-chip"
                onClick={() => runNewQuery(sample)}
              >
                {sample}
              </button>
            ))}
          </div>

          {data && (
            <div className="bw-search-hints">
              {appliedQuery && (
                <span>
                  Language: <strong>{data.detectedLanguage.replace("_", " ")}</strong>
                </span>
              )}
              {data.appliedHints.aiEnhanced && (
                <span className="bw-search-hint-pill">AI-assisted query understanding</span>
              )}
              {data.appliedHints.maxPriceCents !== null && (
                <span className="bw-search-hint-pill">
                  Max price: {priceDollars(data.appliedHints.maxPriceCents)}
                </span>
              )}
              {data.appliedHints.spicePreference && (
                <span className="bw-search-hint-pill">
                  Spice: {data.appliedHints.spicePreference}
                </span>
              )}
              {data.didYouMean && data.didYouMean.toLowerCase() !== appliedQuery.trim().toLowerCase() && (
                <button
                  type="button"
                  className="bw-search-didyoumean"
                  onClick={() => runNewQuery(data.didYouMean!)}
                >
                  Did you mean: {data.didYouMean}?
                </button>
              )}
            </div>
          )}
        </div>

        <nav className="bw-search-tabs" aria-label="Search result categories">
          {SCOPE_TABS.map((tab) => {
            const count = counts ? counts[tab.key === "all" ? "total" : tab.key] : undefined;
            return (
              <button
                key={tab.key}
                type="button"
                aria-pressed={scope === tab.key}
                className={`bw-search-tab${scope === tab.key ? " active" : ""}`}
                onClick={() => {
                  setScope(tab.key);
                  setPage(1);
                }}
              >
                <span>{tab.label}</span>
                {count !== undefined && <span className="bw-search-tab-count">{count}</span>}
              </button>
            );
          })}
        </nav>

        <section className="bw-search-filters" aria-label="Search filters">
          <label className="bw-search-filter-field">
            Sort by
            <select value={sort} onChange={(e) => { setSort(e.target.value as GlobalSearchSort); setPage(1); }}>
              <option value="relevance">Relevance</option>
              <option value="rating">Highest Rated</option>
              <option value="price-low">Price: Low to High</option>
              <option value="price-high">Price: High to Low</option>
              <option value="popular">Most Popular</option>
              <option value="newest">Newest</option>
            </select>
          </label>

          <label className="bw-search-filter-field">
            Cuisine
            <input
              type="text"
              maxLength={60}
              placeholder="e.g. Pakistani, Fusion"
              value={cuisine}
              onChange={(e) => { setCuisine(e.target.value); setPage(1); }}
            />
          </label>

          <label className="bw-search-filter-field">
            Dietary tag
            <input
              type="text"
              maxLength={40}
              placeholder="e.g. halal, vegan"
              value={dietary}
              onChange={(e) => { setDietary(e.target.value); setPage(1); }}
            />
          </label>

          <label className="bw-search-filter-field">
            Min Price ($)
            <input
              type="number"
              min="0"
              step="0.5"
              placeholder="0"
              value={minPriceDollars}
              onChange={(e) => { setMinPriceDollars(e.target.value); setPage(1); }}
            />
          </label>

          <label className="bw-search-filter-field">
            Max Price ($)
            <input
              type="number"
              min="0"
              step="0.5"
              placeholder="50"
              value={maxPriceDollars}
              onChange={(e) => { setMaxPriceDollars(e.target.value); setPage(1); }}
            />
          </label>

          <label className="bw-search-filter-field">
            Min Rating
            <select value={minRating} onChange={(e) => { setMinRating(e.target.value); setPage(1); }}>
              <option value="">Any rating</option>
              <option value="3">3.0+ stars</option>
              <option value="4">4.0+ stars</option>
              <option value="4.5">4.5+ stars</option>
            </select>
          </label>

          <label className="bw-search-filter-field csp-inline-aef3718d1e35" >
            <input
              type="checkbox"
              checked={availableOnly}
              onChange={(e) => { setAvailableOnly(e.target.checked); setPage(1); }}
            />
            <span>Available only</span>
          </label>

          <button type="button" className="commerce-action secondary" onClick={resetAllFilters}>
            Clear filters
          </button>
        </section>

        {error && (
          <div className="commerce-empty" role="alert">
            <p className="commerce-error">{error}</p>
            <button type="button" className="commerce-action" onClick={() => setRetryCount((c) => c + 1)}>
              Try again
            </button>
          </div>
        )}

        {loading && (
          <div className="commerce-empty" role="status">
            <p>Searching restaurants, menus, community, and deals…</p>
          </div>
        )}

        {!loading && !error && data && data.pagination.total === 0 && (
          <div className="commerce-empty">
            <h2>No matching results found</h2>
            <p>
              Try another keyword, switch to English/Roman Urdu/Urdu, or clear active price, rating, or dietary filters.
            </p>
            <button type="button" className="commerce-action" onClick={resetAllFilters}>
              Reset filters
            </button>
          </div>
        )}

        {!loading && !error && results && data && (
          <>
            {showSection("restaurants", results.restaurants.length) && (
              <section className="bw-search-section">
                <div className="bw-search-section-header">
                  <h2>Restaurants ({counts?.restaurants ?? results.restaurants.length})</h2>
                  {scope === "all" && (counts?.restaurants ?? 0) > results.restaurants.length && (
                    <button type="button" className="bw-search-chip" onClick={() => { setScope("restaurants"); setPage(1); }}>
                      View all restaurants
                    </button>
                  )}
                </div>
                <div className="bw-search-card-grid">
                  {results.restaurants.map((rest) => (
                    <div key={rest._id} className="csp-inline-6ccaf7291f78">
                      <RestaurantCard restaurant={rest} />
                      <div className="csp-inline-673cff6bbc55">
                        <span>{rest.reviewCount > 0 && rest.averageRating !== null ? `★ ${rest.averageRating} (${rest.reviewCount})` : "No reviews yet"}</span>
                        <button
                          type="button"
                          className="bw-search-popover-clear"
                          onClick={() => { setRestaurantId(rest._id); setScope("dishes"); setPage(1); }}
                        >
                          Filter dishes
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {showSection("dishes", results.dishes.length) && (
              <section className="bw-search-section">
                <div className="bw-search-section-header">
                  <h2>Food &amp; Menu Items ({counts?.dishes ?? results.dishes.length})</h2>
                  {scope === "all" && (counts?.dishes ?? 0) > results.dishes.length && (
                    <button type="button" className="bw-search-chip" onClick={() => { setScope("dishes"); setPage(1); }}>
                      View all dishes
                    </button>
                  )}
                </div>
                <div className="menu-product-grid">
                  {results.dishes.map(({ restaurant, item }) => {
                    const menu: RestaurantMenu = {
                      restaurant: {
                        id: restaurant.id,
                        name: restaurant.name,
                        description: restaurant.description,
                        address: restaurant.address,
                        cuisineCategory: restaurant.cuisineCategory,
                        operatingHours: restaurant.operatingHours,
                        status: restaurant.status,
                        isAvailable: restaurant.isAvailable,
                        logoUrl: restaurant.logoUrl,
                        coverImageUrl: restaurant.coverImageUrl
                      },
                      items: [item]
                    };
                    return <MenuItemCard key={`${restaurant.id}-${item.id}`} menu={menu} item={item} />;
                  })}
                </div>
              </section>
            )}

            {showSection("categories", results.categories.length) && (
              <section className="bw-search-section">
                <div className="bw-search-section-header">
                  <h2>Categories &amp; Cuisines ({counts?.categories ?? results.categories.length})</h2>
                </div>
                <div className="bw-search-card-grid">
                  {results.categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      className="bw-search-mini-card csp-inline-35c4957a26f9"

                      onClick={() => {
                        if (cat.kind === "CUISINE") setCuisine(cat.name);
                        else setCategory(cat.name);
                        setScope("dishes");
                        setPage(1);
                      }}
                    >
                      <span className="bw-search-suggestion-badge csp-inline-2f297b7d6bd1" >{cat.kind}</span>
                      <strong>{cat.name}</strong>
                      <small className="csp-inline-808db196de03">{cat.restaurantCount} restaurants · {cat.dishCount} dishes</small>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {showSection("ingredients", results.ingredients.length) && (
              <section className="bw-search-section">
                <div className="bw-search-section-header">
                  <h2>Ingredients &amp; Dietary Tags ({counts?.ingredients ?? results.ingredients.length})</h2>
                </div>
                <div className="bw-search-card-grid">
                  {results.ingredients.map((ing) => (
                    <button
                      key={ing.id}
                      type="button"
                      className="bw-search-mini-card csp-inline-35c4957a26f9"

                      onClick={() => {
                        if (ing.kind === "DIETARY") {
                          setDietary(ing.name);
                          setScope("dishes");
                          setPage(1);
                        } else {
                          runNewQuery(ing.name, "dishes");
                        }
                      }}
                    >
                      <span className="bw-search-suggestion-badge csp-inline-2f297b7d6bd1" >{ing.kind}</span>
                      <strong>{ing.name}</strong>
                      <small className="csp-inline-808db196de03">
                        {ing.dishCount} dishes{ing.sampleDishes.length ? ` · ${ing.sampleDishes.join(", ")}` : ""}
                      </small>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {showSection("offers", results.offers.length) && (
              <section className="bw-search-section">
                <div className="bw-search-section-header">
                  <h2>Promotional Offers ({counts?.offers ?? results.offers.length})</h2>
                </div>
                <div className="bw-search-card-grid">
                  {results.offers.map((offer) => (
                    <Link key={offer.id} href={offer.linkUrl} className="bw-search-mini-card">
                      <span className="bw-search-suggestion-badge csp-inline-2f297b7d6bd1" >
                        {offer.badgeText}{offer.discountPercent > 0 ? ` · ${offer.discountPercent}% OFF` : ""}
                      </span>
                      <strong>{offer.title}</strong>
                      {offer.restaurantName && <small className="csp-inline-13710b864e39">{offer.restaurantName}</small>}
                      {offer.description && <small className="csp-inline-ecc9d6c63545">{offer.description}</small>}
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {showSection("posts", results.posts.length) && (
              <section className="bw-search-section">
                <div className="bw-search-section-header">
                  <h2>Community Posts ({counts?.posts ?? results.posts.length})</h2>
                </div>
                <div className="bw-search-card-grid">
                  {results.posts.map((post) => (
                    <Link key={post.id} href={`/community/posts/${encodeURIComponent(post.id)}`} className="bw-search-mini-card">
                      {post.images[0] && (
                        <img
                          src={apiAssetUrl(post.images[0].thumbnailUrl || post.images[0].url)}
                          alt=""
                          className="csp-inline-466e27bfe68f"
                        />
                      )}
                      {post.author && (
                        <small className="csp-inline-13710b864e39">
                          {post.author.displayName} (@{post.author.username})
                        </small>
                      )}
                      <p className="csp-inline-3d2ec158056f">{post.caption.slice(0, 160)}{post.caption.length > 160 ? "…" : ""}</p>
                      <small className="csp-inline-808db196de03">
                        ♥ {post.likesCount} · 💬 {post.commentsCount}
                        {post.taggedRestaurantName ? ` · @ ${post.taggedRestaurantName}` : ""}
                      </small>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {showSection("profiles", results.profiles.length) && (
              <section className="bw-search-section">
                <div className="bw-search-section-header">
                  <h2>Public Profiles ({counts?.profiles ?? results.profiles.length})</h2>
                </div>
                <div className="bw-search-card-grid">
                  {results.profiles.map((profile) => (
                    <Link
                      key={profile.id}
                      href={`/community/profile/${encodeURIComponent(profile.username)}`}
                      className="bw-search-mini-card"
                    >
                      <span className="bw-search-suggestion-badge csp-inline-2f297b7d6bd1" >{profile.communityRole}</span>
                      <strong>{profile.displayName} (@{profile.username})</strong>
                      {profile.bio && <small className="csp-inline-ecc9d6c63545">{profile.bio}</small>}
                      <small className="csp-inline-0c7cdf9dbf9f">{profile.followersCount} followers · {profile.postsCount} posts</small>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {showSection("hashtags", results.hashtags.length) && (
              <section className="bw-search-section">
                <div className="bw-search-section-header">
                  <h2>Hashtags ({counts?.hashtags ?? results.hashtags.length})</h2>
                </div>
                <div className="bw-search-chip-row">
                  {results.hashtags.map((tag) => (
                    <Link
                      key={tag.id}
                      href={`/community/hashtags/${encodeURIComponent(tag.tag)}`}
                      className="bw-search-chip"
                    >
                      <strong>#{tag.tag}</strong>
                      <small>({tag.postsCount})</small>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {scope !== "all" && data.pagination.totalPages > 1 && (
              <nav className="bw-search-pagination" aria-label="Search results pagination">
                <button
                  type="button"
                  className="commerce-action secondary"
                  disabled={!data.pagination.hasPreviousPage}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <span>Page {data.pagination.page} of {data.pagination.totalPages}</span>
                <button
                  type="button"
                  className="commerce-action secondary"
                  disabled={!data.pagination.hasNextPage}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </button>
              </nav>
            )}
          </>
        )}
      </section>
      <CustomerFooter />
    </main>
  );
}
