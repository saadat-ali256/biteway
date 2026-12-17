import { apiClient, ApiError } from "@/services/apiClient";
import type { ApiResponse } from "@/types/api";

export interface HeroImageSettings {
  imageUrl: string | null;
}

export interface HeroImageUpload {
  fileName: string;
  mimeType: string;
  base64: string;
}

export interface HomepageContent {
  heroEyebrow: string;
  heroTitle: string;
  heroHighlight: string;
  heroDescription: string;
  searchPlaceholder: string;
  searchButtonLabel: string;
  heroNote: string;
  categoriesEyebrow: string;
  categoriesTitle: string;
  categories: Array<{ name: string; emoji: string; imageUrl: string | null }>;
  accountBannerEyebrow: string;
  accountBannerTitle: string;
  accountBannerDescription: string;
  accountBannerButtonLabel: string;
  reorderBannerEnabled: boolean;
  reorderBannerEyebrow: string;
  reorderBannerTitle: string;
  reorderBannerButtonLabel: string;
  reorderBannerLinkUrl: string;
  reorderBannerImageAlt: string;
  featuredEyebrow: string;
  featuredTitle: string;
  featuredBrowseLabel: string;
  exploreEyebrow: string;
  exploreTitle: string;
  exploreBrowseLabel: string;
  restaurantsEyebrow: string;
  restaurantsTitle: string;
  restaurantsBrowseLabel: string;
  howItWorksEyebrow: string;
  howItWorksTitle: string;
  howItWorksDescription: string;
  steps: Array<{ title: string; description: string }>;
  footerText: string;
}

export interface HomepageSettings extends HeroImageSettings {
  content: HomepageContent;
  promotions: HomepagePromotion[];
  adVideos: HomepageAdVideo[];
  adVideoUrl: string | null;
  adVideoEnabled: boolean;
}

export interface HomepageAdVideo {
  id: string;
  url: string;
  fileName: string;
}

export interface HomepageAdVideoUpload {
  fileName: string;
  mimeType: string;
  base64: string;
}

export interface HomepagePromotion {
  id: string;
  imageUrl: string;
  altText: string;
  linkUrl: string | null;
}

export interface HomepagePromotionUpload {
  fileName: string;
  mimeType: string;
  base64: string;
  altText: string;
  linkUrl: string;
}

export interface HomepageCategoryImageUpload {
  fileName: string;
  mimeType: string;
  base64: string;
}

export interface HomepagePromotionUpdate {
  fileName?: string;
  mimeType?: string;
  base64?: string;
  altText: string;
  linkUrl: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function requireString(value: unknown): string {
  if (typeof value !== "string") {
    throw new ApiError("The homepage settings API returned unexpected content.");
  }
  return value;
}

function isHomepageAdVideo(value: unknown): value is HomepageAdVideo {
  return isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.url === "string" &&
    typeof value.fileName === "string";
}

function homepageAdVideoIdFromUrl(url: string): string {
  const match = /\/homepage-ad-video\/([a-f0-9]{32})(?:\?|$)/.exec(url);
  if (!match) {
    throw new ApiError("The homepage ad video API returned an unexpected video URL.");
  }
  return match[1];
}

function parseHomepageContent(value: unknown): HomepageContent {
  const textFields = [
    "heroEyebrow", "heroTitle", "heroHighlight", "heroDescription", "searchPlaceholder", "searchButtonLabel", "heroNote",
    "categoriesEyebrow", "categoriesTitle", "accountBannerEyebrow", "accountBannerTitle", "accountBannerDescription",
    "accountBannerButtonLabel", "reorderBannerEyebrow", "reorderBannerTitle", "reorderBannerButtonLabel",
    "reorderBannerLinkUrl", "reorderBannerImageAlt", "featuredEyebrow", "featuredTitle", "featuredBrowseLabel", "exploreEyebrow",
    "exploreTitle", "exploreBrowseLabel", "restaurantsEyebrow", "restaurantsTitle", "restaurantsBrowseLabel",
    "howItWorksEyebrow", "howItWorksTitle", "howItWorksDescription", "footerText"
  ] as const;
  if (
    !isRecord(value) ||
    textFields.some((field) => typeof value[field] !== "string") ||
    typeof value.reorderBannerEnabled !== "boolean" ||
    !Array.isArray(value.categories) ||
    value.categories.length < 1 ||
    value.categories.length > 12 ||
    !value.categories.every((category) =>
      isRecord(category) &&
      typeof category.name === "string" &&
      typeof category.emoji === "string" &&
      (category.imageUrl === undefined || category.imageUrl === null || typeof category.imageUrl === "string")
    ) ||
    !Array.isArray(value.steps) ||
    value.steps.length !== 3 ||
    !value.steps.every((step) => isRecord(step) && typeof step.title === "string" && typeof step.description === "string")
  ) {
    throw new ApiError("The homepage settings API returned unexpected content.");
  }
  return {
    heroEyebrow: requireString(value.heroEyebrow),
    heroTitle: requireString(value.heroTitle),
    heroHighlight: requireString(value.heroHighlight),
    heroDescription: requireString(value.heroDescription),
    searchPlaceholder: requireString(value.searchPlaceholder),
    searchButtonLabel: requireString(value.searchButtonLabel),
    heroNote: requireString(value.heroNote),
    categoriesEyebrow: requireString(value.categoriesEyebrow),
    categoriesTitle: requireString(value.categoriesTitle),
    categories: value.categories.map((category) => ({
      name: requireString(category.name),
      emoji: requireString(category.emoji),
      imageUrl: category.imageUrl === undefined || category.imageUrl === null ? null : requireString(category.imageUrl)
    })),
    accountBannerEyebrow: requireString(value.accountBannerEyebrow),
    accountBannerTitle: requireString(value.accountBannerTitle),
    accountBannerDescription: requireString(value.accountBannerDescription),
    accountBannerButtonLabel: requireString(value.accountBannerButtonLabel),
    reorderBannerEnabled: value.reorderBannerEnabled,
    reorderBannerEyebrow: requireString(value.reorderBannerEyebrow),
    reorderBannerTitle: requireString(value.reorderBannerTitle),
    reorderBannerButtonLabel: requireString(value.reorderBannerButtonLabel),
    reorderBannerLinkUrl: requireString(value.reorderBannerLinkUrl),
    reorderBannerImageAlt: requireString(value.reorderBannerImageAlt),
    featuredEyebrow: requireString(value.featuredEyebrow),
    featuredTitle: requireString(value.featuredTitle),
    featuredBrowseLabel: requireString(value.featuredBrowseLabel),
    exploreEyebrow: requireString(value.exploreEyebrow),
    exploreTitle: requireString(value.exploreTitle),
    exploreBrowseLabel: requireString(value.exploreBrowseLabel),
    restaurantsEyebrow: requireString(value.restaurantsEyebrow),
    restaurantsTitle: requireString(value.restaurantsTitle),
    restaurantsBrowseLabel: requireString(value.restaurantsBrowseLabel),
    howItWorksEyebrow: requireString(value.howItWorksEyebrow),
    howItWorksTitle: requireString(value.howItWorksTitle),
    howItWorksDescription: requireString(value.howItWorksDescription),
    steps: value.steps.map((step) => ({ title: requireString(step.title), description: requireString(step.description) })),
    footerText: requireString(value.footerText)
  };
}

function parseHeroImageSettings(response: unknown): HeroImageSettings {
  if (
    !isRecord(response) ||
    response.success !== true ||
    !isRecord(response.data) ||
    !(response.data.imageUrl === null || typeof response.data.imageUrl === "string")
  ) {
    throw new ApiError("The homepage hero image API returned an unexpected response.");
  }
  return { imageUrl: response.data.imageUrl };
}

function parseHomepageSettings(response: unknown): HomepageSettings {
  if (!isRecord(response) || response.success !== true || !isRecord(response.data)) {
    throw new ApiError("The homepage settings API returned an unexpected response.");
  }
  const imageUrl = response.data.imageUrl;
  const promotionsValue = response.data.promotions ?? [];
  const adVideosValue = response.data.adVideos;
  const adVideoUrl = response.data.adVideoUrl;
  const adVideoEnabled = response.data.adVideoEnabled;
  if (
    !(imageUrl === null || typeof imageUrl === "string") ||
    !(adVideosValue === undefined || (Array.isArray(adVideosValue) && adVideosValue.every(isHomepageAdVideo))) ||
    !(adVideoUrl === undefined || adVideoUrl === null || typeof adVideoUrl === "string") ||
    !(adVideoEnabled === undefined || typeof adVideoEnabled === "boolean") ||
    !Array.isArray(promotionsValue) ||
    !promotionsValue.every((promotion) =>
      isRecord(promotion) &&
      typeof promotion.id === "string" &&
      typeof promotion.imageUrl === "string" &&
      typeof promotion.altText === "string" &&
      (promotion.linkUrl === null || typeof promotion.linkUrl === "string")
    )
  ) {
    throw new ApiError("The homepage settings API returned an unexpected image URL.");
  }
  const adVideos = Array.isArray(adVideosValue)
    ? adVideosValue.map((video) => ({ id: video.id, url: video.url, fileName: video.fileName }))
    : typeof adVideoUrl === "string"
      ? [{ id: homepageAdVideoIdFromUrl(adVideoUrl), url: adVideoUrl, fileName: "Homepage advertisement" }]
      : [];
  return {
    imageUrl,
    content: parseHomepageContent(response.data.content),
    adVideos,
    adVideoUrl: typeof adVideoUrl === "string" ? adVideoUrl : adVideos[0]?.url ?? null,
    adVideoEnabled: adVideoEnabled === true,
    promotions: promotionsValue.map((promotion) => ({
      id: promotion.id as string,
      imageUrl: promotion.imageUrl as string,
      altText: promotion.altText as string,
      linkUrl: promotion.linkUrl as string | null
    }))
  };
}

export async function getHomepageSettings(signal?: AbortSignal): Promise<HomepageSettings> {
  const response = await apiClient.get<ApiResponse<unknown>>("/api/site-settings/homepage", signal);
  return parseHomepageSettings(response);
}

export async function saveHomepageContent(content: HomepageContent): Promise<HomepageContent> {
  const response = await apiClient.patch<ApiResponse<unknown>>("/api/admin/site/homepage", { content });
  if (!isRecord(response) || response.success !== true || !isRecord(response.data)) {
    throw new ApiError("The homepage content API returned an unexpected response.");
  }
  return parseHomepageContent(response.data);
}

export async function uploadHomepagePromotion(input: HomepagePromotionUpload): Promise<HomepagePromotion> {
  const response = await apiClient.post<ApiResponse<unknown>>("/api/admin/site/promotional-images", input);
  if (
    !isRecord(response) ||
    response.success !== true ||
    !isRecord(response.data) ||
    typeof response.data.id !== "string" ||
    typeof response.data.imageUrl !== "string" ||
    typeof response.data.altText !== "string" ||
    !(response.data.linkUrl === null || typeof response.data.linkUrl === "string")
  ) {
    throw new ApiError("The homepage promotion API returned an unexpected response.");
  }
  return {
    id: response.data.id,
    imageUrl: response.data.imageUrl,
    altText: response.data.altText,
    linkUrl: response.data.linkUrl
  };
}

export async function uploadHomepageCategoryImage(input: HomepageCategoryImageUpload): Promise<string> {
  const response = await apiClient.post<ApiResponse<unknown>>("/api/admin/site/category-images", input);
  if (
    !isRecord(response) ||
    response.success !== true ||
    !isRecord(response.data) ||
    typeof response.data.imageUrl !== "string"
  ) {
    throw new ApiError("The homepage category image API returned an unexpected response.");
  }
  return response.data.imageUrl;
}

export async function uploadHomepageAdVideo(input: HomepageAdVideoUpload): Promise<HomepageAdVideo> {
  const response = await apiClient.post<ApiResponse<unknown>>("/api/admin/site/homepage-ad-video", input);
  if (!isRecord(response) || response.success !== true || !isRecord(response.data)) {
    throw new ApiError("The homepage ad video API returned an unexpected response.");
  }
  if (isHomepageAdVideo(response.data.adVideo)) {
    return { id: response.data.adVideo.id, url: response.data.adVideo.url, fileName: response.data.adVideo.fileName };
  }
  if (typeof response.data.adVideoUrl === "string") {
    return {
      id: homepageAdVideoIdFromUrl(response.data.adVideoUrl),
      url: response.data.adVideoUrl,
      fileName: input.fileName
    };
  }
  throw new ApiError("The homepage ad video API returned an unexpected response.");
}

export async function setHomepageAdVideoEnabled(enabled: boolean): Promise<boolean> {
  const response = await apiClient.patch<ApiResponse<unknown>>("/api/admin/site/homepage-ad-video", { enabled });
  if (
    !isRecord(response) ||
    response.success !== true ||
    !isRecord(response.data) ||
    typeof response.data.adVideoEnabled !== "boolean"
  ) {
    throw new ApiError("The homepage ad video visibility API returned an unexpected response.");
  }
  return response.data.adVideoEnabled;
}

export async function deleteHomepageAdVideo(videoId?: string): Promise<void> {
  const suffix = videoId ? `/${encodeURIComponent(videoId)}` : "";
  const response = await apiClient.delete<ApiResponse<unknown>>(`/api/admin/site/homepage-ad-video${suffix}`);
  if (!isRecord(response) || response.success !== true || response.data !== null) {
    throw new ApiError("The homepage ad video API returned an unexpected response.");
  }
}

export async function updateHomepagePromotion(id: string, input: HomepagePromotionUpdate): Promise<HomepagePromotion> {
  const response = await apiClient.patch<ApiResponse<unknown>>(`/api/admin/site/promotional-images/${encodeURIComponent(id)}`, input);
  if (
    !isRecord(response) ||
    response.success !== true ||
    !isRecord(response.data) ||
    typeof response.data.id !== "string" ||
    typeof response.data.imageUrl !== "string" ||
    typeof response.data.altText !== "string" ||
    !(response.data.linkUrl === null || typeof response.data.linkUrl === "string")
  ) {
    throw new ApiError("The homepage promotion API returned an unexpected response.");
  }
  return {
    id: response.data.id,
    imageUrl: response.data.imageUrl,
    altText: response.data.altText,
    linkUrl: response.data.linkUrl
  };
}

export async function deleteHomepagePromotion(id: string): Promise<void> {
  const response = await apiClient.delete<ApiResponse<unknown>>(`/api/admin/site/promotional-images/${encodeURIComponent(id)}`);
  if (!isRecord(response) || response.success !== true || response.data !== null) {
    throw new ApiError("The homepage promotion API returned an unexpected response.");
  }
}

export async function getHeroImageSettings(signal?: AbortSignal): Promise<HeroImageSettings> {
  const response = await apiClient.get<ApiResponse<unknown>>("/api/site-settings/hero", signal);
  return parseHeroImageSettings(response);
}

export async function uploadHeroImage(input: HeroImageUpload): Promise<HeroImageSettings> {
  const response = await apiClient.patch<ApiResponse<unknown>>("/api/admin/site/hero-image", input);
  return parseHeroImageSettings(response);
}
