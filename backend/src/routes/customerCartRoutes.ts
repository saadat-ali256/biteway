import { Router } from "express";
import { authenticate } from "../middleware/authenticate";
import { authorizePermission } from "../middleware/authorizePermission";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import { addCartItem, clearCart, confirmCartPrices, getCart, removeCartItem, syncCartLocation, updateCartItem } from "../controllers/customerCartController";

const router = Router();
router.use(authenticate, authorizePermission("orders.create"));
router.get("/", getCart);
router.post("/sync-location", requireCsrfToken, syncCartLocation);
router.post("/confirm-prices", requireCsrfToken, confirmCartPrices);
router.post("/items", requireCsrfToken, addCartItem);
router.patch("/items/:menuItemId", requireCsrfToken, updateCartItem);
router.delete("/items/:menuItemId", requireCsrfToken, removeCartItem);
router.delete("/", requireCsrfToken, clearCart);
export default router;
