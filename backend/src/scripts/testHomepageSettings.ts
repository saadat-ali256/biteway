import assert from "node:assert/strict";
import {
  DEFAULT_HOMEPAGE_CONTENT,
  buildHomepageAdVideoPlaylist,
  decodeHomepageAdVideo,
  validateHomepageContent,
  validateHomepageAdVideoInput,
  validateHomepageCategoryImageInput,
  validateHomepagePromotionInput,
  validateHomepagePromotionUpdateInput
} from "../services/siteSettingsService";
import { RiderError } from "../utils/riderErrors";

function assertInvalid(input: unknown, expectedField: string): void {
  assert.throws(
    () => validateHomepageContent(input),
    (error: unknown) => error instanceof RiderError &&
    error.status === 400 &&
    error.fields?.includes(expectedField)
  );
}

function assertInvalidPromotionLink(linkUrl: string): void {
  assert.throws(
    () => validateHomepagePromotionInput({
      fileName: "promotion.jpg",
      mimeType: "image/jpeg",
      base64: "",
      altText: "Promotion",
      linkUrl
    }),
    (error: unknown) => error instanceof RiderError &&
    error.status === 400 &&
    error.fields?.includes("linkUrl")
  );
}

function assertInvalidPromotionUpdate(input: unknown, expectedField: string): void {
  assert.throws(
    () => validateHomepagePromotionUpdateInput(input),
    (error: unknown) => error instanceof RiderError &&
    error.status === 400 &&
    error.fields?.includes(expectedField)
  );
}

function run(): void {
  const parsed = validateHomepageContent(DEFAULT_HOMEPAGE_CONTENT);
  assert.deepEqual(parsed, DEFAULT_HOMEPAGE_CONTENT);

  const trimmedContent = validateHomepageContent({
    ...DEFAULT_HOMEPAGE_CONTENT,
    heroTitle: "  Fresh meals  ",
    accountBannerTitle: "  Your food, delivered.  ",
    reorderBannerTitle: "  Your next meal  ",
    reorderBannerLinkUrl: " /orders ",
    featuredBrowseLabel: "  Browse menu  ",
    categories: [{ name: "  Lunch  ", emoji: " 🍱 " }]
  });
  assert.equal(trimmedContent.heroTitle, "Fresh meals");
  assert.equal(trimmedContent.accountBannerTitle, "Your food, delivered.");
  assert.equal(trimmedContent.reorderBannerTitle, "Your next meal");
  assert.equal(trimmedContent.reorderBannerLinkUrl, "/orders");
  assert.equal(trimmedContent.featuredBrowseLabel, "Browse menu");
  assert.deepEqual(trimmedContent.categories, [{ name: "Lunch", emoji: "🍱", imageUrl: null }]);
  const categoryImageUrl = `/api/site-settings/category-images/${"a".repeat(32)}`;
  assert.deepEqual(
    validateHomepageContent({
      ...DEFAULT_HOMEPAGE_CONTENT,
      categories: [{ name: "Lunch", emoji: "🍱", imageUrl: categoryImageUrl }]
    }).categories,
    [{ name: "Lunch", emoji: "🍱", imageUrl: categoryImageUrl }]
  );
  assertInvalid({
    ...DEFAULT_HOMEPAGE_CONTENT,
    categories: [{ name: "Lunch", emoji: "🍱", imageUrl: "https://example.com/image.jpg" }]
  }, "categories.0.imageUrl");
  assert.deepEqual(
    validateHomepageCategoryImageInput({ fileName: "category.png", mimeType: "image/png", base64: "a" }),
    { fileName: "category.png", mimeType: "image/png", base64: "a" }
  );
  assert.throws(
    () => validateHomepageCategoryImageInput({ fileName: "category.exe", mimeType: "application/octet-stream", base64: "a" }),
    (error: unknown) => error instanceof RiderError && error.status === 400 && error.fields?.includes("image")
  );
  assert.deepEqual(
    validateHomepageAdVideoInput({ fileName: "ad.mp4", mimeType: "video/mp4", base64: "a" }),
    { fileName: "ad.mp4", mimeType: "video/mp4", base64: "a" }
  );
  assert.throws(
    () => validateHomepageAdVideoInput({ fileName: "ad.mov", mimeType: "video/quicktime", base64: "a" }),
    (error: unknown) => error instanceof RiderError && error.status === 400 && error.fields?.includes("video")
  );
  const legacyVideoId = "a".repeat(32);
  const addedVideoId = "b".repeat(32);
  assert.deepEqual(buildHomepageAdVideoPlaylist(
    { videoId: legacyVideoId, originalName: "legacy.mp4" },
    [{ videoId: addedVideoId, originalName: "second.webm" }]
  ), [
    {
      id: legacyVideoId,
      url: `/api/site-settings/homepage-ad-video/${legacyVideoId}?v=${legacyVideoId}`,
      fileName: "legacy.mp4"
    },
    {
      id: addedVideoId,
      url: `/api/site-settings/homepage-ad-video/${addedVideoId}?v=${addedVideoId}`,
      fileName: "second.webm"
    }
  ]);
  assert.deepEqual(buildHomepageAdVideoPlaylist(null), []);
  const largeVideo = Buffer.alloc(13 * 1024 * 1024);
  largeVideo.write("ftyp", 4, "ascii");
  assert.equal(Buffer.compare(decodeHomepageAdVideo(largeVideo.toString("base64")), largeVideo), 0);
  assert.throws(
    () => decodeHomepageAdVideo("invalid!"),
    (error: unknown) => error instanceof RiderError && error.status === 400 && error.fields?.includes("video")
  );

  assertInvalid({ ...DEFAULT_HOMEPAGE_CONTENT, unexpected: true }, "content");
  assertInvalid({ ...DEFAULT_HOMEPAGE_CONTENT, heroTitle: " ".repeat(101) }, "heroTitle");
  assertInvalid({ ...DEFAULT_HOMEPAGE_CONTENT, exploreTitle: " ".repeat(101) }, "exploreTitle");
  assertInvalid({ ...DEFAULT_HOMEPAGE_CONTENT, reorderBannerEnabled: "yes" }, "reorderBannerEnabled");
  assertInvalid({ ...DEFAULT_HOMEPAGE_CONTENT, reorderBannerLinkUrl: "//evil.example/orders" }, "reorderBannerLinkUrl");
  assertInvalid({
    ...DEFAULT_HOMEPAGE_CONTENT,
    categories: [{ name: "Pizza", emoji: "🍕" }, { name: " pizza ", emoji: "🍔" }]
  }, "categories.1.name");
  assertInvalid({ ...DEFAULT_HOMEPAGE_CONTENT, categories: [] }, "categories");
  assertInvalid({ ...DEFAULT_HOMEPAGE_CONTENT, steps: DEFAULT_HOMEPAGE_CONTENT.steps.slice(0, 2) }, "steps");

  const sameSitePromotion = validateHomepagePromotionInput({
    fileName: "promotion.jpg",
    mimeType: "image/jpeg",
    base64: "",
    altText: "Promotion",
    linkUrl: "  /menu  "
  });
  assert.equal(sameSitePromotion.linkUrl, "/menu");

  if (process.env.NODE_ENV === "production") {
    assertInvalidPromotionLink("http://localhost:3000/menu");
    assertInvalidPromotionLink("http://192.168.18.182:3000/menu");
  } else {
    const localPromotion = validateHomepagePromotionInput({
      fileName: "promotion.jpg",
      mimeType: "image/jpeg",
      base64: "",
      altText: "Promotion",
      linkUrl: "http://localhost:3001/menu"
    });
    assert.equal(localPromotion.linkUrl, "http://localhost:3001/menu");
    const lanPromotion = validateHomepagePromotionInput({
      fileName: "promotion.jpg",
      mimeType: "image/jpeg",
      base64: "",
      altText: "Promotion",
      linkUrl: "http://192.168.18.182:3000/restaurants/61"
    });
    assert.equal(lanPromotion.linkUrl, "http://192.168.18.182:3000/restaurants/61");
  }
  assertInvalidPromotionLink("http://8.8.8.8/menu");
  assertInvalidPromotionLink("https://example.com/menu");
  assertInvalidPromotionLink("//localhost:3000/menu");
  assertInvalidPromotionLink("http://localhost.evil.com/menu");
  assertInvalidPromotionLink("http://user@localhost:3000/menu");

  assert.deepEqual(
    validateHomepagePromotionUpdateInput({ altText: " Updated ", linkUrl: "/deals" }),
    { altText: "Updated", linkUrl: "/deals" }
  );
  if (process.env.NODE_ENV !== "production") {
    assert.deepEqual(
      validateHomepagePromotionUpdateInput({
        altText: "Promotion",
        linkUrl: "http://192.168.18.182:3000/menu"
      }),
      { altText: "Promotion", linkUrl: "http://192.168.18.182:3000/menu" }
    );
  }
  assertInvalidPromotionUpdate({
    altText: "Updated",
    linkUrl: "/deals",
    fileName: "promotion.jpg"
  }, "promotion");
  assertInvalidPromotionUpdate({
    altText: "Updated",
    linkUrl: "https://example.com"
  }, "linkUrl");

  console.log("Homepage settings tests passed: category images, video playlists, content validation, safe promotion URLs, and promotion edits.");
}

try {
  run();
} catch (error) {
  console.error("Homepage settings tests failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
}
