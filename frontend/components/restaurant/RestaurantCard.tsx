"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Bike, Clock3, MapPin, Star, UtensilsCrossed } from "lucide-react";
import { apiAssetUrl } from "@/services/apiClient";
import { formatEstimatedDeliveryWindow, getRestaurantOpenStatus } from "@/utils/restaurantHours";
import type { Restaurant } from "@/types/api";

function formatFee(cents: number | null | undefined): string {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return "Fee at checkout";
  if (cents === 0) return "Free delivery";
  return `${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100)} delivery`;
}

export function RestaurantCard({
  restaurant,
  deliveryFeeCents
}: {
  restaurant: Restaurant;
  deliveryFeeCents?: number | null;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const hasRestaurantImage = Boolean(restaurant.coverImageUrl || restaurant.logoUrl);
  const imageUrl = restaurant.coverImageUrl || restaurant.logoUrl || (restaurant.catalogPreview ? restaurant.previewImageUrl : null);
  const imageSrc = imageUrl ? apiAssetUrl(imageUrl) : null;
  const isStockImage = !hasRestaurantImage && Boolean(restaurant.catalogPreview && restaurant.previewImageUrl);
  const openState = getRestaurantOpenStatus(restaurant);
  const etaWindow = formatEstimatedDeliveryWindow(restaurant.defaultPrepMinutes, restaurant.distanceKm);

  return (
    <article className="restaurantCard bw-card restaurant-discovery-card">
      <Link
        className="restaurantCardLink restaurant-discovery-link"
        href={`/restaurants/${encodeURIComponent(restaurant._id)}`}
        aria-label={`View ${restaurant.name} menu`}
      >
        <div className="foodArt restaurant-discovery-image">
          {imageSrc && !imageFailed
            ? <img className="restaurant-discovery-cover-img" src={imageSrc} alt={restaurant.name} loading="lazy" decoding="async" onError={() => setImageFailed(true)} />
            : <span className="restaurant-discovery-fallback" aria-hidden="true"><UtensilsCrossed size={34} /></span>}
          {isStockImage && !imageFailed && (
            <span className="restaurant-discovery-image-label">Licensed stock photo — not this branch</span>
          )}
          <b className={`bw-badge bw-status ${restaurant.catalogPreview ? "bw-status--preview" : openState.isOpen ? "bw-status--available" : "bw-status--unavailable"}`}>
            {openState.label}
          </b>
          {restaurant.catalogPreview && (
            <span className="restaurant-discovery-preview-label">
              Catalog Preview — Restaurant Participation Not Confirmed
            </span>
          )}
        </div>
        <div className="cardBody restaurant-discovery-body">
          <div className="restaurant-discovery-copy">
            <div className="restaurant-discovery-title-row">
              <h3 className="restaurant-discovery-name">{restaurant.name}</h3>
              {typeof restaurant.averageRating === "number" ? (
                <span className="restaurant-rating-pill" aria-label={`Rated ${restaurant.averageRating} out of 5`}>
                  <Star size={12} fill="currentColor" aria-hidden="true" />
                  {restaurant.averageRating.toFixed(1)}
                  {restaurant.reviewCount ? ` (${restaurant.reviewCount})` : ""}
                </span>
              ) : (
                <span className="restaurant-rating-new">New</span>
              )}
            </div>
            <p className="restaurant-discovery-cuisine">
              {restaurant.cuisineCategory || "Multi-cuisine"}
              {openState.todayHours ? ` · ${openState.todayHours}` : ""}
            </p>
            {restaurant.description && <p className="restaurant-discovery-description">{restaurant.description}</p>}
          </div>
          <div className="restaurant-discovery-metrics">
            <span>
              <Clock3 size={13} aria-hidden="true" />
              {etaWindow}
            </span>
            <span>
              <Bike size={13} aria-hidden="true" />
              {restaurant.catalogPreview ? "Preview" : formatFee(deliveryFeeCents)}
            </span>
          </div>
          <div className="restaurant-discovery-footer">
            <small className="restaurant-discovery-address">
              <MapPin size={12} aria-hidden="true" />
              <span>
                {typeof restaurant.distanceKm === "number" ? `${restaurant.distanceKm.toFixed(1)} km · ` : ""}
                {restaurant.matchedBranch?.name ? `${restaurant.matchedBranch.name} · ` : ""}
                {restaurant.deliveryArea || restaurant.matchedBranch?.address || restaurant.address}
              </span>
            </small>
            <span className="restaurant-discovery-cta">
              View menu <ArrowRight size={13} aria-hidden="true" />
            </span>
          </div>
        </div>
      </Link>
    </article>
  );
}
