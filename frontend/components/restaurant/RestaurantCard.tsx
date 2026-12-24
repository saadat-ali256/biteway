import type { Restaurant } from "@/types/api";
import Link from "next/link";
import { useState } from "react";
import { apiAssetUrl } from "@/services/apiClient";

export function RestaurantCard({ restaurant }: { restaurant: Restaurant }) {
  const [imageFailed, setImageFailed] = useState(false);
  const hasRestaurantImage = Boolean(restaurant.coverImageUrl || restaurant.logoUrl);
  const imageUrl = restaurant.coverImageUrl || restaurant.logoUrl || (restaurant.catalogPreview ? restaurant.previewImageUrl : null);
  const imageSrc = imageUrl ? apiAssetUrl(imageUrl) : null;
  const isStockImage = !hasRestaurantImage && Boolean(restaurant.catalogPreview && restaurant.previewImageUrl);

  return <article className="restaurantCard bw-card restaurant-discovery-card"><Link className="restaurantCardLink restaurant-discovery-link" href={`/restaurants/${encodeURIComponent(restaurant._id)}`} aria-label={`View ${restaurant.name} menu`}>
    <div
      className="foodArt restaurant-discovery-image"
    >
      {imageSrc && !imageFailed && <img className="restaurant-discovery-image-backdrop" src={imageSrc} alt="" aria-hidden="true" onError={() => setImageFailed(true)} />}
      {imageSrc && !imageFailed
        ? <img src={imageSrc} alt="" onError={() => setImageFailed(true)} />
        : <span aria-hidden="true">🍽️</span>}
      {isStockImage && !imageFailed && (
        <span className="restaurant-discovery-image-label">Licensed stock photo — not this branch</span>
      )}
      <b className={`bw-badge bw-status ${restaurant.catalogPreview ? "bw-status--preview" : restaurant.isAvailable ? "bw-status--available" : "bw-status--unavailable"}`}>
        {restaurant.catalogPreview ? "Preview only" : restaurant.isAvailable ? "Available" : "Unavailable"}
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
          {typeof restaurant.averageRating === "number" && (
            <span className="restaurant-rating-pill" aria-label={`Rated ${restaurant.averageRating} out of 5`}>
              ★ {restaurant.averageRating.toFixed(1)}{restaurant.reviewCount ? ` (${restaurant.reviewCount})` : ""}
            </span>
          )}
        </div>
        {restaurant.cuisineCategory && <p className="restaurant-discovery-cuisine">{restaurant.cuisineCategory}</p>}
        {restaurant.description && <p className="restaurant-discovery-description">{restaurant.description}</p>}
      </div>
      <small className="restaurant-discovery-address">
        {typeof restaurant.distanceKm === "number" ? `${restaurant.distanceKm.toFixed(1)} km away · ` : ""}
        {restaurant.matchedBranch?.name ? `${restaurant.matchedBranch.name} · ` : ""}
        {restaurant.deliveryArea ? `${restaurant.deliveryArea} · ` : ""}
        {restaurant.matchedBranch?.address || restaurant.address}
        {restaurant.defaultPrepMinutes ? ` · ~${restaurant.defaultPrepMinutes} min` : ""}
      </small>
    </div>
  </Link></article>;
}
