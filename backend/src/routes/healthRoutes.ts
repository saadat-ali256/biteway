import { Router } from "express";
import { getAiAndFeatureHealth, getHealth, getLiveness, getReadiness } from "../controllers/healthController";
const router = Router();
router.get("/", getHealth);
router.get("/live", getLiveness);
router.get("/ready", getReadiness);
router.get("/ai", getAiAndFeatureHealth);
export default router;
