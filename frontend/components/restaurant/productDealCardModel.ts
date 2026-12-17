import type { PublicProductDeal } from "@/services/marketplaceService";
import type { RestaurantMenu, RestaurantMenuItem } from "@/types/api";

export function productDealCardModel(deal: PublicProductDeal): { menu: RestaurantMenu; item: RestaurantMenuItem } {
  const menu: RestaurantMenu = {
    restaurant: {
      id: deal.restaurantId,
      name: deal.restaurantName,
      description: null,
      address: deal.restaurantAddress,
      cuisineCategory: null,
      operatingHours: null,
      status: "ACTIVE",
      isAvailable: true,
      logoUrl: null,
      coverImageUrl: null
    },
    items: []
  };
  const item: RestaurantMenuItem = {
    id: deal.productId,
    name: deal.productName,
    description: deal.productDescription,
    category: deal.category,
    price: deal.originalPriceCents,
    isAvailable: true,
    activeDeal: {
      offerId: deal.offerId,
      title: deal.title,
      discountType: deal.discountType,
      discountValue: deal.discountValue,
      originalPriceCents: deal.originalPriceCents,
      discountCents: deal.discountCents,
      finalPriceCents: deal.finalPriceCents,
      expiresAt: deal.expiresAt
    },
    imageUrl: deal.imageUrl,
    selectedOptions: []
  };
  menu.items = [item];
  return { menu, item };
}
