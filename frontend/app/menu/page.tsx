"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Header } from "@/components/layout/Header";
import { CustomerStateBanner, SkeletonCardGrid, SkeletonPillRow } from "@/components/loading/CustomerSkeletons";
import { MenuItemCard } from "@/components/restaurant/MenuItemCard";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import { formatConfirmedLocationSummary } from "@/services/locationService";
import { searchPublicMenu } from "@/services/marketplaceService";
import type { RestaurantMenu, RestaurantMenuItem } from "@/types/api";

type CatalogSort = "popular" | "name" | "price-low" | "price-high";

export default function MenuPage() {
  const router = useRouter();
  const { confirmedLocation, locationRevision, hydrated, openLocationModal } = useCustomerLocation();
  const [items, setItems] = useState<Array<{ restaurant: RestaurantMenu["restaurant"] & { _id?: string }; item: RestaurantMenuItem }>>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<CatalogSort>("popular");
  const [availableOnly, setAvailableOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [initialized, setInitialized] = useState(false);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialSearch = (params.get("search") ?? "").slice(0, 100);
    const initialCategory = (params.get("category") ?? "").slice(0, 60);
    setSearch(initialSearch);
    setAppliedSearch(initialSearch);
    setCategory(initialCategory);
    setInitialized(true);
  }, []);

  useEffect(() => {
    if (!initialized || !hydrated) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setItems([]);
    searchPublicMenu(
      {
        ...(appliedSearch ? { search: appliedSearch } : {}),
        ...(category ? { category } : {}),
        ...(confirmedLocation ? { latitude: confirmedLocation.latitude, longitude: confirmedLocation.longitude } : {}),
        sort,
        page,
        limit: 24
      },
      controller.signal
    )
      .then((result) => {
        if (!controller.signal.aborted) {
          setItems(result.items);
          setCategories(result.categories);
          setTotalPages(result.pagination.totalPages);
          setTotalItems(result.pagination.total);
        }
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted && !(requestError instanceof Error && requestError.name === "AbortError")) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load restaurant menus.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [appliedSearch, category, confirmedLocation, hydrated, initialized, locationRevision, page, retry, sort]);

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextSearch = search.trim();
    setPage(1);
    setAppliedSearch(nextSearch);
    setSearch(nextSearch);
    updateUrl(nextSearch, category);
  }

  function updateUrl(nextSearch: string, nextCategory: string) {
    const params = new URLSearchParams();
    if (nextSearch) params.set("search", nextSearch);
    if (nextCategory) params.set("category", nextCategory);
    const query = params.toString();
    router.replace(query ? `/menu?${query}` : "/menu", { scroll: false });
  }

  return <main className="commerce-page customer-menu-page">
    <Header />
    <section className="commerce-shell customer-menu-shell">
      <div className="customer-menu-heading">
        <div><span className="commerce-eyebrow">BITEWAY MENU</span><h1>Find something delicious.</h1><p>Browse and search real dishes across all approved restaurants on BiteWay.</p></div>
        <Link className="commerce-action secondary" href="/restaurants">Explore restaurants</Link>
      </div>
      <div className="bw-loc-badge-row">
        <span>{confirmedLocation ? `Dishes delivering to: ${formatConfirmedLocationSummary(confirmedLocation)}` : "Showing dishes across all areas"}</span>
        <button type="button" className="commerce-action secondary" onClick={openLocationModal}>
          {confirmedLocation ? "Change Location" : "Filter within 5 km"}
        </button>
      </div>
      <form className="menu-catalog-toolbar" role="search" onSubmit={applySearch}>
        <label className="menu-catalog-search"><span aria-hidden="true">⌕</span><input aria-label="Search dishes and restaurants" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={100} placeholder="Search dishes or restaurants" /><button className="commerce-action" type="submit">Search</button></label>
        <div className="menu-catalog-toolbar-right">
          <button
            type="button"
            className={`commerce-action ${availableOnly ? "" : "secondary"}`}
            aria-pressed={availableOnly}
            onClick={() => setAvailableOnly((prev) => !prev)}
          >
            Available only
          </button>
          <label className="menu-catalog-sort">Sort by<select value={sort} onChange={(event) => { setSort(event.target.value as CatalogSort); setPage(1); }}><option value="popular">Popular</option><option value="name">Name</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option></select></label>
        </div>
      </form>
      <nav className="menu-catalog-categories" aria-label="Filter menu categories">
        {loading && categories.length === 0
          ? <SkeletonPillRow count={6} />
          : <>
            <button type="button" className={!category ? "active" : ""} aria-pressed={!category} onClick={() => { setCategory(""); setPage(1); updateUrl(appliedSearch, ""); }}>All dishes</button>
            {categories.map((itemCategory) => <button key={itemCategory} type="button" className={category === itemCategory ? "active" : ""} aria-pressed={category === itemCategory} onClick={() => { setCategory(itemCategory); setPage(1); updateUrl(appliedSearch, itemCategory); }}>{itemCategory}</button>)}
          </>}
      </nav>
      {error && (
        <CustomerStateBanner
          title="Menus could not be loaded"
          message={error}
          onRetry={() => setRetry((current) => current + 1)}
        />
      )}
      {loading && <SkeletonCardGrid count={8} columns={3} />}
      {!loading && !error && items.length === 0 && (
        confirmedLocation
          ? <div className="commerce-empty"><h2>No restaurants deliver to this location yet.</h2><p>Try moving your delivery pin or changing your search filter.</p><button className="commerce-action" type="button" onClick={openLocationModal}>Change Location</button></div>
          : <div className="commerce-empty"><h2>No dishes found</h2><p>{appliedSearch || category ? "Try changing the search or category filter." : "Approved restaurants have not published menu items yet."}</p></div>
      )}
      {!loading && !error && items.length > 0 && <>
        <div className="menu-catalog-results-heading"><h2>{category || "All dishes"}</h2><span>{availableOnly ? items.filter((e) => e.item.isAvailable && e.restaurant.isAvailable).length : totalItems} matching dishes</span></div>
        <div className="menu-product-grid">{(availableOnly ? items.filter((e) => e.item.isAvailable && e.restaurant.isAvailable) : items).map(({ restaurant, item }) => {
          const restaurantId = restaurant.id || restaurant._id || "";
          const menu: RestaurantMenu = {
            restaurant: {
              ...restaurant,
              id: restaurantId,
              name: restaurant.name,
              description: restaurant.description ?? null,
              address: restaurant.address,
              cuisineCategory: restaurant.cuisineCategory ?? null,
              operatingHours: restaurant.operatingHours ?? null,
              operatingSchedule: restaurant.operatingSchedule ?? null,
              status: restaurant.status ?? "APPROVED",
              isAvailable: restaurant.isAvailable ?? true,
              logoUrl: restaurant.logoUrl ?? null,
              coverImageUrl: restaurant.coverImageUrl ?? null
            },
            items: [item]
          };
          return <MenuItemCard key={`${restaurantId}-${item.id}`} menu={menu} item={item} />;
        })}</div>
      </>}
      {!loading && totalPages > 1 && <nav className="restaurant-discovery-pagination" aria-label="Menu pages">
        <button type="button" className="commerce-action secondary" disabled={page <= 1} onClick={() => { setPage((current) => current - 1); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Previous</button>
        <span>Page {page} of {totalPages}</span>
        <button type="button" className="commerce-action secondary" disabled={page >= totalPages} onClick={() => { setPage((current) => current + 1); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Next</button>
      </nav>}
    </section>
  </main>;
}
