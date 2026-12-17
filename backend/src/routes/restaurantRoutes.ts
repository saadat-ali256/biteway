import { Router } from "express";
import { authenticate } from "../middleware/authenticate";
import { authorizePermission } from "../middleware/authorizePermission";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import { getRestaurantHighlights, getRestaurants } from "../controllers/restaurantController";
import { getMenuImage, getRestaurantDetails, getRestaurantGalleryImage, getRestaurantImage, getRestaurantMenu } from "../controllers/restaurantMenuController";
import {
  getPublicMenuCatalog,
  getRestaurantReviewsPublic,
  postRestaurantReviewPublic
} from "../controllers/marketplaceExtensionsController";
const router = Router();
router.get("/", getRestaurants);
router.get("/highlights", getRestaurantHighlights);
router.get("/menu-items", getPublicMenuCatalog);
router.get("/:restaurantId/menu-images/:imageId", getMenuImage);
router.get("/:restaurantId/gallery/:documentId", getRestaurantGalleryImage);
router.get("/:restaurantId/images/:kind", getRestaurantImage);
router.get("/:restaurantId/menu", getRestaurantMenu);
router.get("/:restaurantId/reviews", getRestaurantReviewsPublic);
router.post("/:restaurantId/reviews", authenticate, authorizePermission("reviews.manage_own"), requireCsrfToken, postRestaurantReviewPublic);
router.get("/:restaurantId", getRestaurantDetails);
export default router;
