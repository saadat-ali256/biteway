"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  clearRecentlyViewed,
  getCustomerPreferencesDashboard,
  toggleFavoriteMenuItem,
  toggleFavoriteRestaurant,
  updateCustomerPreferences,
  type CustomerPreferencesDashboard
} from "@/services/customerDashboardService";

const DIETARY_OPTIONS = [
  "halal",
  "vegetarian",
  "vegan",
  "gluten-free",
  "dairy-free",
  "nut-free",
  "spicy",
  "mild",
  "low-carb",
  "keto"
];

function formatPrice(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function CustomerPreferencesSection() {
  const [data, setData] = useState<CustomerPreferencesDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [selectedDietary, setSelectedDietary] = useState<string[]>([]);
  const [cuisinesInput, setCuisinesInput] = useState("");
  const [budgetDollars, setBudgetDollars] = useState("");
  const [trackRecent, setTrackRecent] = useState(true);
  const [allowPersonalization, setAllowPersonalization] = useState(true);

  const syncForm = (dashboard: CustomerPreferencesDashboard) => {
    setData(dashboard);
    setSelectedDietary(dashboard.dietaryPreferences);
    setCuisinesInput(dashboard.preferredCuisines.join(", "));
    setBudgetDollars(dashboard.preferredMaxBudgetCents !== null ? String(Math.round(dashboard.preferredMaxBudgetCents / 100)) : "");
    setTrackRecent(dashboard.privacySettings.trackRecentlyViewed);
    setAllowPersonalization(dashboard.privacySettings.allowPersonalizedRecommendations);
  };

  useEffect(() => {
    setLoading(true);
    getCustomerPreferencesDashboard()
      .then(syncForm)
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load preferences."))
      .finally(() => setLoading(false));
  }, []);

  const toggleDietary = (tag: string) => {
    setSelectedDietary((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
  };

  const handleSavePreferences = async () => {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const parsedCuisines = cuisinesInput
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      const parsedBudget = budgetDollars.trim() ? Math.round(Number(budgetDollars) * 100) : null;
      if (parsedBudget !== null && (!Number.isFinite(parsedBudget) || parsedBudget < 100 || parsedBudget > 500_000)) {
        throw new Error("Max dish budget must be between $1 and $5,000.");
      }
      const updated = await updateCustomerPreferences({
        dietaryPreferences: selectedDietary,
        preferredCuisines: parsedCuisines,
        preferredMaxBudgetCents: parsedBudget,
        privacySettings: {
          trackRecentlyViewed: trackRecent,
          allowPersonalizedRecommendations: allowPersonalization
        }
      });
      syncForm(updated);
      setSuccess("Dietary, budget, and privacy preferences saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save preferences.");
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveFavoriteRestaurant = async (restaurantId: string) => {
    setBusy(true);
    setError("");
    try {
      await toggleFavoriteRestaurant(restaurantId);
      const refreshed = await getCustomerPreferencesDashboard();
      syncForm(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update favorite restaurant.");
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveFavoriteDish = async (menuItemId: string) => {
    setBusy(true);
    setError("");
    try {
      await toggleFavoriteMenuItem(menuItemId);
      const refreshed = await getCustomerPreferencesDashboard();
      syncForm(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update favorite dish.");
    } finally {
      setBusy(false);
    }
  };

  const handleClearRecent = async () => {
    setBusy(true);
    setError("");
    try {
      await clearRecentlyViewed();
      const refreshed = await getCustomerPreferencesDashboard();
      syncForm(refreshed);
      setSuccess("Recently viewed history cleared.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to clear recently viewed history.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="account-addresses" aria-label="Favorites, preferences and recommendations">
      <div className="account-address-heading">
        <h2>Taste, Favorites &amp; Discovery</h2>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link className="commerce-action secondary" href="/chat">Live chat</Link>
          <Link className="commerce-action secondary" href="/community">Food community</Link>
        </div>
      </div>

      {loading && <p className="account-address-empty" role="status">Loading your personalized BiteWay dashboard…</p>}
      {error && <p className="auth-message error" role="alert">{error}</p>}
      {success && <p className="account-order-success" role="status">{success}</p>}

      {!loading && data && (
        <div style={{ display: "grid", gap: 18 }}>
          {/* Dietary, Budget & Privacy Preferences */}
          <div className="account-address-form">
            <h3>Dietary, Budget &amp; Privacy Preferences</h3>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
              {DIETARY_OPTIONS.map((tag) => {
                const active = selectedDietary.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleDietary(tag)}
                    className={active ? "commerce-action" : "commerce-action secondary"}
                    style={{ padding: "6px 12px", fontSize: 12 }}
                  >
                    {active ? `✓ ${tag}` : tag}
                  </button>
                );
              })}
            </div>
            <div className="account-address-fields">
              <label>
                Preferred cuisines (comma-separated)
                <input
                  value={cuisinesInput}
                  onChange={(e) => setCuisinesInput(e.target.value)}
                  placeholder="Pakistani, Burgers, Pizza"
                />
              </label>
              <label>
                Max dish budget (USD)
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={budgetDollars}
                  onChange={(e) => setBudgetDollars(e.target.value)}
                  placeholder="e.g. 20"
                />
              </label>
            </div>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap", margin: "10px 0" }}>
              <label className="account-address-default">
                <input type="checkbox" checked={trackRecent} onChange={(e) => setTrackRecent(e.target.checked)} />
                Save recently viewed history
              </label>
              <label className="account-address-default">
                <input type="checkbox" checked={allowPersonalization} onChange={(e) => setAllowPersonalization(e.target.checked)} />
                Personalized &amp; budget recommendations
              </label>
            </div>
            <button type="button" className="auth-submit" disabled={busy} onClick={() => void handleSavePreferences()}>
              {busy ? "Saving…" : "Save taste & privacy preferences"}
            </button>
          </div>

          {/* Personalized Recommendations */}
          {allowPersonalization && (
            <div>
              <h3 style={{ margin: "0 0 8px" }}>Recommended for you</h3>
              {data.recommendedDishes.length === 0 ? (
                <p className="account-address-empty">Explore the menu to unlock personalized dish picks.</p>
              ) : (
                <div className="account-order-recent">
                  {data.recommendedDishes.map((dish) => (
                    <article key={dish.id}>
                      <div>
                        <strong>{dish.name}</strong>
                        <span>{dish.restaurantName} · {formatPrice(dish.priceCents)}</span>
                        {(dish.dietaryTags.length > 0 || dish.cuisineTags.length > 0) && (
                          <small>{[...dish.dietaryTags, ...dish.cuisineTags].slice(0, 4).join(" · ")}</small>
                        )}
                      </div>
                      <div className="account-order-recent-actions">
                        <Link href={`/restaurants/${encodeURIComponent(dish.restaurantId)}`}>Order</Link>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Favorite Restaurants */}
          <div>
            <h3 style={{ margin: "0 0 8px" }}>Favorite restaurants ({data.favoriteRestaurants.length})</h3>
            {data.favoriteRestaurants.length === 0 ? (
              <p className="account-address-empty">No favorite restaurants yet. Tap the heart on any restaurant page to save it.</p>
            ) : (
              <div className="account-order-recent">
                {data.favoriteRestaurants.map((rest) => (
                  <article key={rest.id}>
                    <div>
                      <strong>{rest.name}</strong>
                      <span>{rest.cuisineType}{rest.reviewCount > 0 ? ` · ★ ${rest.averageRating.toFixed(1)} (${rest.reviewCount})` : ""}</span>
                    </div>
                    <div className="account-order-recent-actions">
                      <Link href={`/restaurants/${encodeURIComponent(rest.id)}`}>Visit</Link>
                      <button type="button" disabled={busy} onClick={() => void handleRemoveFavoriteRestaurant(rest.id)}>Remove</button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* Favorite Dishes */}
          <div>
            <h3 style={{ margin: "0 0 8px" }}>Favorite dishes ({data.favoriteMenuItems.length})</h3>
            {data.favoriteMenuItems.length === 0 ? (
              <p className="account-address-empty">No favorite dishes yet. Save your go-to meals from any restaurant menu.</p>
            ) : (
              <div className="account-order-recent">
                {data.favoriteMenuItems.map((item) => (
                  <article key={item.id}>
                    <div>
                      <strong>{item.name}</strong>
                      <span>{item.restaurantName} · {formatPrice(item.priceCents)}</span>
                    </div>
                    <div className="account-order-recent-actions">
                      <Link href={`/restaurants/${encodeURIComponent(item.restaurantId)}`}>Order</Link>
                      <button type="button" disabled={busy} onClick={() => void handleRemoveFavoriteDish(item.id)}>Remove</button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* Recently Viewed */}
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>Recently viewed ({data.recentlyViewed.length})</h3>
              {data.recentlyViewed.length > 0 && (
                <button type="button" className="auth-text-button" disabled={busy} onClick={() => void handleClearRecent()}>
                  Clear history
                </button>
              )}
            </div>
            {data.recentlyViewed.length === 0 ? (
              <p className="account-address-empty">No recently viewed items yet.</p>
            ) : (
              <div className="account-order-recent">
                {data.recentlyViewed.map((entry) => (
                  <article key={`${entry.itemType}-${entry.id}`}>
                    <div>
                      <strong>{entry.name}</strong>
                      <span>{entry.itemType === "RESTAURANT" ? "Restaurant" : "Dish"} · {entry.subtitle}</span>
                    </div>
                    <div className="account-order-recent-actions">
                      <Link href={`/restaurants/${encodeURIComponent(entry.itemType === "RESTAURANT" ? entry.id : (entry.restaurantId ?? entry.id))}`}>
                        View
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
