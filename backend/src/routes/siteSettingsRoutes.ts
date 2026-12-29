import { Router } from "express";
import { getHomepageSettings, getHeroSettings, getHeroImage, getHeroShowcaseImage, getHomepageAdVideo, getHomepageCategoryImage, getHomepagePromotionImage, getMarketingSlotMedia, getPublicAnnouncement } from "../controllers/siteSettingsController";
import { getPublicDeals, getPublicFeatureFlags, getPublicPlatformConfig, getPublicProductDeals, postTrackDeal } from "../controllers/marketplaceExtensionsController";
import { mutationLimiter } from "../middleware/rateLimiters";

const router = Router();

router.get("/homepage", getHomepageSettings);
router.get("/announcement", getPublicAnnouncement);
router.get("/platform-config", getPublicPlatformConfig);
router.get("/features", getPublicFeatureFlags);
router.get("/deals", getPublicDeals);
router.get("/product-deals", getPublicProductDeals);
router.post("/deals/:dealId/track", mutationLimiter, postTrackDeal);
router.get("/hero", getHeroSettings);
router.get("/hero-image", getHeroImage);
router.get("/hero-showcase-images/:imageId", getHeroShowcaseImage);
router.get("/promotional-images/:slideId", getHomepagePromotionImage);
router.get("/category-images/:imageId", getHomepageCategoryImage);
router.get("/homepage-ad-video/:videoId", getHomepageAdVideo);
router.get("/marketing-media/:slotId", getMarketingSlotMedia);

export default router;
