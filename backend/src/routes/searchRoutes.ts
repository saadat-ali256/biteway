import { Router } from "express";
import { authenticate, optionalAuthenticate } from "../middleware/authenticate";
import { publicSearchLimiter } from "../middleware/rateLimiters";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import {
  clearRecentSearchesController,
  globalSearchController,
  searchSuggestionsController
} from "../controllers/searchController";

const router = Router();

router.get("/suggestions", publicSearchLimiter, optionalAuthenticate, searchSuggestionsController);
router.delete("/recent", authenticate, requireCsrfToken, clearRecentSearchesController);
router.get("/", publicSearchLimiter, optionalAuthenticate, globalSearchController);

export default router;
