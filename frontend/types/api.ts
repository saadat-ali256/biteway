export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
  pagination?: PaginationMetadata;
}

export interface PaginationMetadata {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export type OrderTimelineState = "COMPLETED" | "CURRENT" | "UPCOMING" | "FAILED" | "CANCELLED";

export interface OrderTimelineEvent {
  id: string;
  key: string;
  type: string;
  label: string;
  state: OrderTimelineState;
  at: string | null;
  status: string;
  actorRole?: string;
  reason?: string;
}

export interface RestaurantDiscoveryResult {
  restaurants: Restaurant[];
  pagination: PaginationMetadata;
}

export interface Restaurant {
  _id: string;
  name: string;
  description?: string | null;
  address: string;
  cuisineCategory?: string | null;
  operatingHours?: string | null;
  operatingSchedule?: Record<string, { open: string; close: string; closed: boolean }> | null;
  status?: "PENDING" | "APPROVED" | "ACTIVE";
  isAvailable?: boolean;
  catalogPreview?: boolean;
  previewLabel?: string | null;
  deliveryCoverageKm?: number | null;
  configuredDeliveryCoverageKm?: number | null;
  effectiveDeliveryRadiusKm?: number | null;
  distanceKm?: number | null;
  straightLineDistanceKm?: number | null;
  canDeliver?: boolean;
  location?: { latitude: number; longitude: number } | null;
  matchedBranch?: {
    id: string;
    name: string | null;
    address: string | null;
    location?: { latitude: number; longitude: number } | null;
  } | null;
  deliveryArea?: string;
  defaultPrepMinutes?: number | null;
  averageRating?: number | null;
  reviewCount?: number;
  orderCount?: number;
  logoUrl?: string | null;
  coverImageUrl?: string | null;
  previewImageUrl?: string | null;
  previewImageSourceType?: "LICENSED_STOCK" | "UNAVAILABLE";
  previewImageSourceUrl?: string | null;
  previewImageLicense?: string | null;
}

export type CustomizationCategoryType =
  | "SIZE_VARIANT"
  | "TOPPING"
  | "SAUCE"
  | "EXTRA_INGREDIENT"
  | "INGREDIENT_REMOVAL"
  | "PREPARATION"
  | "SPICE_LEVEL"
  | "DRINK"
  | "SIDE_ITEM"
  | "CUSTOM";

export interface PublicCustomizationOption {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  isDefault: boolean;
  isAvailable: boolean;
  displayOrder: number;
}

export interface PublicCustomizationGroup {
  id: string;
  name: string;
  description: string;
  categoryType: CustomizationCategoryType;
  selectionType: "SINGLE" | "MULTI";
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  displayOrder: number;
  options: PublicCustomizationOption[];
}

export interface CartCustomizationSelectionInput {
  groupId: string;
  optionId: string;
}

export interface CartCustomizationSelection {
  groupId: string;
  groupName: string;
  categoryType?: string;
  optionId: string;
  optionName: string;
  priceCents: number;
}

export interface RestaurantMenuItem {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  price: number;
  isAvailable: boolean;
  stockQuantity?: number | null;
  ingredients?: string[];
  allergens?: string[];
  cuisineTags?: string[];
  dietaryTags?: string[];
  spiceLevel?: "NONE" | "MILD" | "MEDIUM" | "HOT" | null;
  isDeal?: boolean;
  discountPercent?: number;
  activeDeal?: {
    offerId: string;
    title: string;
    discountType: "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
    discountValue: number;
    originalPriceCents: number;
    discountCents: number;
    finalPriceCents: number;
    expiresAt: string | null;
  } | null;
  addons?: Array<{ name: string; priceCents: number }>;
  customizationGroups?: PublicCustomizationGroup[];
  isCustomizable?: boolean;
  startingPriceCents?: number;
  hasVariableVariantPricing?: boolean;
  orderCount?: number;
  isBestseller?: boolean;
  rating?: { averageRating: number; reviewCount: number } | null;
  imageUrl: string | null;
  selectedOptions: never[];
  estimatedPriceCents?: number | null;
  priceStatus?: "VERIFIED" | "ESTIMATED" | "MISSING";
  isSuggested?: boolean;
  isEstimated?: boolean;
  sourceType?: "OFFICIAL" | "THIRD_PARTY" | "AI_SUGGESTED" | "UNVERIFIED";
  imageSourceType?: "OFFICIAL" | "LICENSED" | "AI_GENERATED" | "UNAVAILABLE";
  imageSourceUrl?: string | null;
  imageLicense?: string | null;
  imageAltText?: string | null;
  approvalStatus?: "PENDING" | "APPROVED" | "REJECTED";
  previewLabel?: string | null;
}

export interface RestaurantMenu {
  restaurant: {
    id: string;
    name: string;
    description: string | null;
    address: string;
    cuisineCategory: string | null;
    operatingHours: string | null;
    operatingSchedule?: Record<string, { open: string; close: string; closed: boolean }> | null;
    status: "PENDING" | "APPROVED" | "ACTIVE";
    isAvailable: boolean;
    catalogPreview?: boolean;
    previewLabel?: string | null;
    logoUrl: string | null;
    coverImageUrl: string | null;
    previewImageUrl?: string | null;
    previewImageSourceType?: "LICENSED_STOCK" | "UNAVAILABLE";
    previewImageSourceUrl?: string | null;
    previewImageLicense?: string | null;
    deliveryCoverageKm?: number | null;
    distanceKm?: number | null;
    deliveryArea?: string;
    defaultPrepMinutes?: number | null;
    galleryImages?: Array<{ documentId: string; url: string; originalName?: string }>;
  };
  items: RestaurantMenuItem[];
}

export interface CustomerCart {
  restaurant: {
    id: string;
    name: string;
    cuisineCategory: string | null;
    address: string;
    status: "APPROVED" | "ACTIVE";
    isAvailable: boolean;
  } | null;
  items: Array<{
    lineId: string;
    menuItemId: string;
    name: string;
    description: string | null;
    category: string | null;
    basePriceCents?: number | null;
    customizationTotalCents?: number;
    unitTotalBeforeDiscountCents?: number | null;
    unitPrice: number | null;
    originalUnitPrice?: number | null;
    discountedUnitPrice?: number | null;
    previousUnitPriceCents?: number | null;
    priceChanged?: boolean;
    itemDiscountCents?: number;
    discountCents?: number;
    discountPercent?: number;
    quantity: number;
    lineTotal: number | null;
    specialInstructions?: string;
    selections?: CartCustomizationSelection[];
    customizationGroups?: PublicCustomizationGroup[];
    stockQuantity?: number | null;
    isAvailable: boolean;
    unavailabilityReason?: string | null;
    imageUrl: string | null;
  }>;
  subtotal: number;
  discountCents?: number;
  priceChanges?: Array<{
    lineId: string;
    menuItemId: string;
    name: string;
    previousUnitPriceCents: number;
    currentUnitPriceCents: number;
  }>;
  hasPriceChanges?: boolean;
  appliedOffer?: {
    id: string;
    title: string;
    code: string;
    discountType: "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
    discountValue: number;
    originalSubtotalCents: number;
    discountCents: number;
    finalSubtotalCents: number;
    expiresAt: string | null;
  } | null;
  deliveryFee: number;
  total: number;
  isValid: boolean;
}
