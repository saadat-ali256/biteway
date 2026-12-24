"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { Header } from "@/components/layout/Header";
import { RestaurantCard } from "@/components/restaurant/RestaurantCard";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import { formatConfirmedLocationSummary } from "@/services/locationService";
import { listAddresses } from "@/services/addressService";
import { getRestaurantPage } from "@/services/restaurantService";
import type { RestaurantDiscoveryResult } from "@/types/api";

type RestaurantSort = "distance" | "recent" | "name-asc" | "name-desc";

export default function RestaurantsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { confirmedLocation, locationRevision, hydrated, openLocationModal, clearLocation } = useCustomerLocation();
  const [result, setResult] = useState<RestaurantDiscoveryResult | null>(null);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [cuisineCategory, setCuisineCategory] = useState("");
  const [appliedCuisineCategory, setAppliedCuisineCategory] = useState("");
  const [location, setLocation] = useState("");
  const [appliedLocation, setAppliedLocation] = useState("");
  const [savedCity, setSavedCity] = useState("");
  const [sort, setSort] = useState<RestaurantSort>("distance");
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
    listAddresses()
      .then((addresses) => {
        const preferred = addresses.find((a) => a.isDefault) ?? addresses[0];
        const cityOrArea = (preferred?.area || preferred?.city || "").trim();
        setSavedCity(cityOrArea);
      })
      .catch(() => setSavedCity(""));
  }, [user]);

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

  const restaurants = result?.restaurants ?? [];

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
        <strong>{confirmedLocation ? `Delivering to: ${formatConfirmedLocationSummary(confirmedLocation)}` : "No delivery location pinned yet"}</strong>
        <p className="bw-loc-modal-subtitle">
          {confirmedLocation
            ? `Showing restaurants within 5 km (${confirmedLocation.latitude.toFixed(4)}, ${confirmedLocation.longitude.toFixed(4)})`
            : "Set your map pin to filter restaurants within 5 km delivery range."}
        </p>
      </div>
      <div className="csp-inline-6ea6e5bc9267">
        <button type="button" className="commerce-action" onClick={openLocationModal}>
          {confirmedLocation ? "Change Location" : "Select Location on Map"}
        </button>
        {confirmedLocation && (
          <button type="button" className="commerce-action secondary" onClick={clearLocation}>
            Show all areas
          </button>
        )}
      </div>
    </div>
    <form className="restaurant-discovery-filters" role="search" onSubmit={applySearch}>
      <label>Restaurant name<input aria-label="Search restaurants" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={100} placeholder="Search by restaurant name" /></label>
      <label>Cuisine<input aria-label="Filter by cuisine" value={cuisineCategory} onChange={(event) => setCuisineCategory(event.target.value)} maxLength={100} placeholder="e.g. Italian, fast food" /></label>
      <label>Area / City<input aria-label="Filter by delivery area or city" value={location} onChange={(event) => setLocation(event.target.value)} maxLength={100} placeholder="e.g. Downtown, Lahore, Clifton" /></label>
      <label>Sort by<select value={sort} onChange={(event) => { setSort(event.target.value as RestaurantSort); setPage(1); }}><option value="distance">Nearest within 5 km</option><option value="recent">Recently added</option><option value="name-asc">Name: A to Z</option><option value="name-desc">Name: Z to A</option></select></label>
      <div className="csp-inline-6ea6e5bc9267">
        <button className="commerce-action" type="submit">Search</button>
        {savedCity && (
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
        {(appliedSearch || appliedCuisineCategory || appliedLocation) && (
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
              setPage(1);
              updateUrl("", "", "");
            }}
          >Clear</button>
        )}
      </div>
    </form>
    {error && <p className="commerce-error restaurant-discovery-error" role="alert">{error} <button type="button" className="commerce-link-button" onClick={() => setRetry((current) => current + 1)}>Try again</button></p>}
    <div className="commerce-grid restaurant-discovery-grid">
      {loading && [0, 1, 2, 3].map((slot) => <div className="bw-skeleton-card" key={slot} aria-hidden="true"><div className="bw-skeleton-thumb" /><div className="bw-skeleton-line" /><div className="bw-skeleton-line short" /></div>)}
      {!loading && !error && result?.pagination.total === 0 && (
        confirmedLocation ? (
          <div className="bw-loc-empty-banner">
            <strong>No restaurants deliver to this location yet.</strong>
            <p className="bw-loc-modal-subtitle">Try moving your pin on the map or clearing the filters to explore other areas.</p>
            <button type="button" className="commerce-action" onClick={openLocationModal}>Change Location</button>
          </div>
        ) : (
          <p>{appliedSearch || appliedCuisineCategory || appliedLocation
            ? "No restaurants match the selected filters. Try another search, cuisine, or area."
            : "No restaurants are available right now."}</p>
        )
      )}
      {!loading && !error && restaurants.map((restaurant) => <RestaurantCard key={restaurant._id} restaurant={restaurant} />)}
    </div>
    {result && result.pagination.totalPages > 1 && <nav className="restaurant-discovery-pagination" aria-label="Restaurant pages">
      <button type="button" className="commerce-action secondary" disabled={!result.pagination.hasPreviousPage || loading} onClick={() => setPage((current) => current - 1)}>Previous</button>
      <span>Page {result.pagination.page} of {result.pagination.totalPages} · {result.pagination.total} restaurants</span>
      <button type="button" className="commerce-action secondary" disabled={!result.pagination.hasNextPage || loading} onClick={() => setPage((current) => current + 1)}>Next</button>
    </nav>}
  </section></main>;
}
