import { getRestaurantMenu } from "@/services/restaurantService";
import type { Restaurant, RestaurantMenu } from "@/types/api";

export interface RestaurantMenuCatalog {
  menus: RestaurantMenu[];
  failedRestaurantNames: string[];
}

export async function getRestaurantMenuCatalog(
  restaurants: Restaurant[],
  signal?: AbortSignal
): Promise<RestaurantMenuCatalog> {
  const results = await Promise.allSettled(
    restaurants.map((restaurant) => getRestaurantMenu(restaurant._id, signal))
  );
  if (signal?.aborted) {
    throw new DOMException("The menu request was cancelled.", "AbortError");
  }

  const menus: RestaurantMenu[] = [];
  const failedRestaurantNames: string[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      menus.push(result.value);
    } else {
      failedRestaurantNames.push(restaurants[index].name);
    }
  });
  return { menus, failedRestaurantNames };
}
