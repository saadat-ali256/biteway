import { Router } from "express";
import rateLimit from "express-rate-limit";
import { authenticate } from "../middleware/authenticate";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import { createAddress, deleteAddress, listAddresses, setDefaultAddress, updateAddress } from "../controllers/customerAddressController";

const router = Router();
router.use(authenticate);
router.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
router.get("/", listAddresses);
router.post("/", rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false }), requireCsrfToken, createAddress);
router.patch("/:addressId", requireCsrfToken, updateAddress);
router.patch("/:addressId/default", requireCsrfToken, setDefaultAddress);
router.delete("/:addressId", requireCsrfToken, deleteAddress);
export default router;
