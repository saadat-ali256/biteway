"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { MapPin, Star } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Header } from "@/components/layout/Header";
import { CustomerStateBanner } from "@/components/loading/CustomerSkeletons";
import { RestaurantCard } from "@/components/restaurant/RestaurantCard";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import { formatConfirmedLocationSummary } from "@/services/locationService";
import { getPlatformConfig } from "@/services/marketplaceService";
import { getRestaurantPage } from "@/services/restaurantService";
import { getRestaurantOpenStatus } from "@/utils/restaurantHours";
import type { RestaurantDiscoveryResult } from "@/types/api";

type RestaurantSort = "distance" | "rating" | "recent" | "name-asc" | "name-desc";

export default function RestaurantsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { confirmedLocation, locationRevision, hydrated, openLocationModal } = useCustomerLocation();
  const [result, setResult] = useState<RestaurantDiscoveryResult | null>(null);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [cuisineCategory, setCuisineCategory] = useState("");
  const [appliedCuisineCategory, setAppliedCuisineCategory] = useState("");
  const [location, setLocation] = useState("");
  const [appliedLocation, setAppliedLocation] = useState("");
  const [savedCity, setSavedCity] = useState("");
  const [sort, setSort] = useState<RestaurantSort>("distance");
  const [minRating, setMinRating] = useState<number>(0);
  const [openOnly, setOpenOnly] = useState(false);
  const [deliveryFeeCents, setDeliveryFeeCents] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [initialized, setInitialized] = useState(false);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialSearch = (params.get("search") ?? "").slice(0, 100);
    const initialCuisineCategory = (params.get("cuisineCategory") ?? "").slice(0, 100);
    const initialLocation = (params.get("location") ?? "").slice(0, 100);
    setSearch(initialSearch);
    setAppliedSearch(initialSearch);
    setCuisineCategory(initialCuisineCategory);
    setAppliedCuisineCategory(initialCuisineCategory);
    setLocation(initialLocation);
    setAppliedLocation(initialLocation);
    setInitialized(true);
  }, []);

  useEffect(() => {
    if (!user) {
      setSavedCity("");
      return;
    }
    const cityOrArea = (confirmedLocation?.area || confirmedLocation?.city || "").trim();
    setSavedCity(cityOrArea);
  }, [confirmedLocation?.area, confirmedLocation?.city, user]);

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
    if (!initialized || !hydrated) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setResult(null);
    let sortBy: "name" | "createdAt" | "distance" = confirmedLocation ? "distance" : "createdAt";
    let sortOrder: "asc" | "desc" = confirmedLocation ? "asc" : "desc";
    if (sort === "recent") {
      sortBy = "createdAt";
      sortOrder = "desc";
    } else if (sort === "name-asc") {
      sortBy = "name";
      sortOrder = "asc";
    } else if (sort === "name-desc") {
      sortBy = "name";
      sortOrder = "desc";
    }
    getRestaurantPage({
      page,
      limit: 12,
      ...(appliedSearch ? { search: appliedSearch } : {}),
      ...(appliedCuisineCategory ? { cuisineCategory: appliedCuisineCategory } : {}),
      ...(!confirmedLocation && appliedLocation ? { location: appliedLocation } : {}),
      ...(confirmedLocation ? { latitude: confirmedLocation.latitude, longitude: confirmedLocation.longitude } : {}),
      sortBy,
      sortOrder
    }, controller.signal)
      .then((nextResult) => {
        if (!controller.signal.aborted) {
          setResult(nextResult);
        }
      })
      .catch((requestError) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load restaurants.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [appliedCuisineCategory, appliedLocation, appliedSearch, confirmedLocation, hydrated, initialized, locationRevision, page, retry, sort]);

  const rawRestaurants = result?.restaurants ?? [];
  const cuisineChips = useMemo(() => {
    const counts = new Set<string>();
    for (const r of rawRestaurants) {
      if (r.cuisineCategory?.trim()) {
        r.cuisineCategory.split(",").forEach((part) => {
          const clean = part.trim();
          if (clean) counts.add(clean);
        });
      }
    }
    return Array.from(counts).slice(0, 8);
  }, [rawRestaurants]);

  const restaurants = useMemo(() => {
    const filtered = rawRestaurants.filter((r) => {
      if (minRating > 0 && (r.averageRating ?? 0) < minRating) return false;
      if (openOnly && !getRestaurantOpenStatus(r).isOpen) return false;
      return true;
    });
    if (sort === "rating") {
      return [...filtered].sort((a, b) => (b.averageRating ?? -1) - (a.averageRating ?? -1));
    }
    return filtered;
  }, [minRating, openOnly, rawRestaurants, sort]);

  function updateUrl(nextSearch: string, nextCuisineCategory: string, nextLocation: string) {
    const params = new URLSearchParams();
    if (nextSearch) params.set("search", nextSearch);
    if (nextCuisineCategory) params.set("cuisineCategory", nextCuisineCategory);
    if (nextLocation) params.set("location", nextLocation);
    const query = params.toString();
    router.replace(query ? `/restaurants?${query}` : "/restaurants", { scroll: false });
  }

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextSearch = search.trim();
    const nextCuisineCategory = cuisineCategory.trim();
    const nextLocation = location.trim();
    setSearch(nextSearch);
    setAppliedSearch(nextSearch);
    setCuisineCategory(nextCuisineCategory);
    setAppliedCuisineCategory(nextCuisineCategory);
    setLocation(nextLocation);
    setAppliedLocation(nextLocation);
    setPage(1);
    updateUrl(nextSearch, nextCuisineCategory, nextLocation);
  }

  return <main className="commerce-page restaurant-discovery-page"><Header /><section className="commerce-shell">
    <Link className="commerce-back" href="/">← BiteWay home</Link>
    <span className="commerce-eyebrow">APPROVED RESTAURANTS</span><h1>Find your next favourite</h1>
    <p>Browse active restaurants within 5 km of your confirmed delivery location.</p>
    <div className="bw-loc-badge-row">
      <div>
        <strong>
          <MapPin size={15} aria-hidden="true" className="bw-inline-icon" />{" "}
          {confirmedLocation ? `Delivering to: ${formatConfirmedLocationSummary(confirmedLocation)}` : "No delivery location pinned yet"}
        </strong>
        <p className="bw-loc-modal-subtitle">
          {confirmedLocation
            ? `Only showing restaurants deliverable to your pinned address (${confirmedLocation.latitude.toFixed(4)}, ${confirmedLocation.longitude.toFixed(4)}).`
            : "Set your map pin to see only restaurants that deliver to your address."}
        </p>
      </div>
      <div className="csp-inline-6ea6e5bc9267">
        <button type="button" className="commerce-action" onClick={openLocationModal}>
          {confirmedLocation ? "Change Location" : "Select Location on Map"}
        </button>
      </div>
    </div>
    <form className="restaurant-discovery-filters" role="search" onSubmit={applySearch}>
      <label>Restaurant name<input aria-label="Search restaurants" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={100} placeholder="Search by restaurant name" /></label>
      <label>Cuisine<input aria-label="Filter by cuisine" value={cuisineCategory} onChange={(event) => setCuisineCategory(event.target.value)} maxLength={100} placeholder="e.g. Italian, fast food" /></label>
      {!confirmedLocation && (
        <label>Area / City<input aria-label="Filter by delivery area or city" value={location} onChange={(event) => setLocation(event.target.value)} maxLength={100} placeholder="e.g. Downtown, Lahore, Clifton" /></label>
      )}
      <label>Min rating
        <select value={String(minRating)} onChange={(event) => setMinRating(Number(event.target.value))}>
          <option value="0">All ratings</option>
          <option value="3.5">3.5★ &amp; up</option>
          <option value="4">4.0★ &amp; up</option>
          <option value="4.5">4.5★ &amp; up</option>
        </select>
      </label>
      <label>Sort by<select value={sort} onChange={(event) => { setSort(event.target.value as RestaurantSort); setPage(1); }}><option value="distance">{confirmedLocation ? "Nearest deliverable" : "Featured"}</option><option value="rating">Top rated</option><option value="recent">Recently added</option><option value="name-asc">Name: A to Z</option><option value="name-desc">Name: Z to A</option></select></label>
      <div className="csp-inline-6ea6e5bc9267">
        <button className="commerce-action" type="submit">Search</button>
        <button
          type="button"
          className={`commerce-action ${openOnly ? "" : "secondary"}`}
          aria-pressed={openOnly}
          onClick={() => setOpenOnly((prev) => !prev)}
        >
          Open now
        </button>
        {savedCity && !confirmedLocation && (
          <button
            type="button"
            className="commerce-action secondary"
            onClick={() => {
              setLocation(savedCity);
              setAppliedLocation(savedCity);
              setPage(1);
              updateUrl(search.trim(), cuisineCategory.trim(), savedCity);
            }}
          >Near {savedCity}</button>
        )}
        {(appliedSearch || appliedCuisineCategory || appliedLocation || minRating > 0 || openOnly) && (
          <button
            type="button"
            className="commerce-action secondary"
            onClick={() => {
              setSearch("");
              setAppliedSearch("");
              setCuisineCategory("");
              setAppliedCuisineCategory("");
              setLocation("");
              setAppliedLocation("");
              setMinRating(0);
              setOpenOnly(false);
              setPage(1);
              updateUrl("", "", "");
            }}
          >Clear</button>
        )}
      </div>
    </form>
    {cuisineChips.length > 0 && (
      <div className="menu-catalog-categories restaurant-cuisine-chips" aria-label="Quick cuisine filters">
        <button
          type="button"
          className={!appliedCuisineCategory ? "active" : ""}
          onClick={() => {
            setCuisineCategory("");
            setAppliedCuisineCategory("");
            setPage(1);
            updateUrl(appliedSearch, "", appliedLocation);
          }}
        >All cuisines</button>
        {cuisineChips.map((chip) => (
          <button
            key={chip}
            type="button"
            className={appliedCuisineCategory.toLowerCase() === chip.toLowerCase() ? "active" : ""}
            onClick={() => {
              setCuisineCategory(chip);
              setAppliedCuisineCategory(chip);
              setPage(1);
              updateUrl(appliedSearch, chip, appliedLocation);
            }}
          >{chip}</button>
        ))}
      </div>
    )}
    {error && (
      <CustomerStateBanner
        title="Restaurants could not be loaded"
        message={error}
        onRetry={() => setRetry((current) => current + 1)}
      />
    )}
    <div className="commerce-grid restaurant-discovery-grid">
      {loading && [0, 1, 2, 3, 4, 5, 6, 7].map((slot) => <div className="bw-skeleton-card" key={slot} aria-hidden="true"><div className="bw-skeleton-thumb bw-shimmer" /><div className="bw-skeleton-line bw-shimmer" /><div className="bw-skeleton-line short bw-shimmer" /></div>)}
      {!loading && !error && restaurants.length === 0 && (
        confirmedLocation && result?.pagination.total === 0 ? (
          <div className="bw-loc-empty-banner">
            <strong>No restaurants deliver to this location yet.</strong>
            <p className="bw-loc-modal-subtitle">Try moving your pin on the map or clearing the filters to explore other areas.</p>
            <button type="button" className="commerce-action" onClick={openLocationModal}>Change Location</button>
          </div>
        ) : (
          <CustomerStateBanner
            variant="empty"
            title="No matching restaurants found"
            message={appliedSearch || appliedCuisineCategory || appliedLocation || minRating > 0 || openOnly
              ? "Try another search, lower the rating filter, or toggle Open now."
              : "No restaurants are available right now."}
          />
        )
      )}
      {!loading && !error && restaurants.map((restaurant) => (
        <RestaurantCard key={restaurant._id} restaurant={restaurant} deliveryFeeCents={deliveryFeeCents} />
      ))}
    </div>
    {result && result.pagination.totalPages > 1 && <nav className="restaurant-discovery-pagination" aria-label="Restaurant pages">
      <button type="button" className="commerce-action secondary" disabled={!result.pagination.hasPreviousPage || loading} onClick={() => setPage((current) => current - 1)}>Previous</button>
      <span>Page {result.pagination.page} of {result.pagination.totalPages} · {result.pagination.total} restaurants</span>
      <button type="button" className="commerce-action secondary" disabled={!result.pagination.hasNextPage || loading} onClick={() => setPage((current) => current + 1)}>Next</button>
    </nav>}
  </section></main>;
}
