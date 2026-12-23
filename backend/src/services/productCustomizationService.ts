import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { AdminAuditLog } from "../models/AdminAuditLog";
import {
  CUSTOMIZATION_CATEGORY_TYPES,
  CUSTOMIZATION_SELECTION_TYPES,
  CustomizationGroup,
  type CustomizationCategoryType,
  type CustomizationSelectionType
} from "../models/CustomizationGroup";
import { MenuItem } from "../models/MenuItem";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { isValidCents } from "../utils/money";
import { RiderError } from "../utils/riderErrors";

const PUBLIC_RESTAURANT_STATUS = { $in: ["APPROVED", "ACTIVE"] as const };

export interface ResolvedCustomizationSelection {
  groupId: mongoose.Types.ObjectId;
  groupName: string;
  categoryType: string;
  optionId: mongoose.Types.ObjectId;
  optionName: string;
  priceCents: number;
}

export interface OrderSelectedOptionSnapshot {
  groupId: mongoose.Types.ObjectId | null;
  optionId: mongoose.Types.ObjectId | null;
  categoryType: string | null;
  name: string;
  value: string;
  additionalPrice: number;
}

export interface PublicCustomizationOptionDto {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  isDefault: boolean;
  isAvailable: boolean;
  displayOrder: number;
}

export interface PublicCustomizationGroupDto {
  id: string;
  name: string;
  description: string;
  categoryType: CustomizationCategoryType;
  selectionType: CustomizationSelectionType;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  displayOrder: number;
  options: PublicCustomizationOptionDto[];
}

export function serializePublicCustomizationGroup(group: any): PublicCustomizationGroupDto | null {
  if (!group || group.isActive === false || group.adminDisabled === true) return null;
  const options: PublicCustomizationOptionDto[] = (group.options ?? [])
    .filter((opt: any) => opt && opt.isActive !== false && opt.adminDisabled !== true)
    .sort((a: any, b: any) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
    .map((opt: any) => ({
      id: opt._id.toString(),
      name: opt.name,
      description: opt.description ?? "",
      priceCents: opt.priceCents,
      isDefault: opt.isDefault === true,
      isAvailable: opt.isAvailable !== false,
      displayOrder: opt.displayOrder ?? 0
    }));
  if (options.length === 0) return null;
  return {
    id: group._id.toString(),
    name: group.name,
    description: group.description ?? "",
    categoryType: (group.categoryType ?? "CUSTOM") as CustomizationCategoryType,
    selectionType: (group.selectionType ?? "MULTI") as CustomizationSelectionType,
    isRequired: group.isRequired === true,
    minSelections: group.isRequired ? Math.max(1, group.minSelections ?? 1) : (group.minSelections ?? 0),
    maxSelections: group.selectionType === "SINGLE" ? 1 : Math.max(1, group.maxSelections ?? options.length),
    displayOrder: group.displayOrder ?? 0,
    options
  };
}

export function computeProductCustomizationSummary(basePriceCents: number, groups: PublicCustomizationGroupDto[]) {
  if (!groups.length || !isValidCents(basePriceCents)) {
    return {
      isCustomizable: false,
      startingPriceCents: isValidCents(basePriceCents) ? basePriceCents : 0,
      hasVariableVariantPricing: false
    };
  }
  let minRequiredAddCents = 0;
  let hasVariableVariantPricing = false;
  for (const group of groups) {
    const availableOptions = group.options.filter((opt) => opt.isAvailable);
    const pool = availableOptions.length ? availableOptions : group.options;
    const minReq = group.isRequired ? Math.max(1, group.minSelections) : group.minSelections;
    const distinctPrices = new Set(pool.map((opt) => opt.priceCents));
    if ((group.categoryType === "SIZE_VARIANT" || group.isRequired || minReq > 0) && distinctPrices.size > 1) {
      hasVariableVariantPricing = true;
    }
    if (minReq > 0 && pool.length >= minReq) {
      const sorted = [...pool].sort((a, b) => a.priceCents - b.priceCents);
      for (let i = 0; i < minReq; i += 1) {
        minRequiredAddCents += sorted[i].priceCents;
      }
    }
  }
  return {
    isCustomizable: true,
    startingPriceCents: basePriceCents + minRequiredAddCents,
    hasVariableVariantPricing
  };
}

export async function loadPublicCustomizationGroupsByMenuItems(menuItems: any[]): Promise<Map<string, PublicCustomizationGroupDto[]>> {
  const allGroupIds = Array.from(new Set(
    menuItems.flatMap((item) => (item.customizationGroupIds ?? []).map((id: unknown) => String(id)))
  )).filter((id) => mongoose.Types.ObjectId.isValid(id));

  if (allGroupIds.length === 0) return new Map();

  const groups = await CustomizationGroup.find({
    _id: { $in: allGroupIds },
    isActive: true,
    adminDisabled: { $ne: true }
  }).lean();
  const groupById = new Map<string, { restaurantId: string; dto: PublicCustomizationGroupDto }>();
  for (const group of groups) {
    const dto = serializePublicCustomizationGroup(group);
    if (dto) groupById.set(dto.id, { restaurantId: group.restaurantId.toString(), dto });
  }

  const result = new Map<string, PublicCustomizationGroupDto[]>();
  for (const item of menuItems) {
    const itemRestId = item.restaurantId?.toString();
    const list: PublicCustomizationGroupDto[] = [];
    for (const rawId of (item.customizationGroupIds ?? [])) {
      const entry = groupById.get(String(rawId));
      if (entry && (!itemRestId || entry.restaurantId === itemRestId)) {
        list.push(entry.dto);
      }
    }
    list.sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
    result.set(item._id.toString(), list);
  }
  return result;
}

export function normalizeSpecialInstructions(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") {
    throw new RiderError(400, "VALIDATION_ERROR", "specialInstructions must be text.", ["specialInstructions"]);
  }
  const clean = raw.trim();
  if (clean.length > 300) {
    throw new RiderError(400, "VALIDATION_ERROR", "Special instructions must not exceed 300 characters.", ["specialInstructions"]);
  }
  return clean;
}

export function computeCartLineConfigHash(
  menuItemId: string,
  selections: Array<{ groupId: unknown; optionId: unknown }>,
  specialInstructions: string
): string {
  const canonical = selections
    .map((sel) => `${String(sel.groupId)}:${String(sel.optionId)}`)
    .sort();
  return createHash("sha256")
    .update(JSON.stringify({ menuItemId: String(menuItemId), selections: canonical, specialInstructions }))
    .digest("hex");
}

export async function resolveAndValidateSelectionsForItem(input: {
  menuItem: any;
  rawSelections: unknown;
  specialInstructions?: unknown;
  allowDefaultResolution?: boolean;
  groupsById?: Map<string, any>;
}): Promise<{
  normalizedSelections: ResolvedCustomizationSelection[];
  selectedOrderOptions: OrderSelectedOptionSnapshot[];
  customizationTotalCents: number;
  specialInstructions: string;
  configHash: string;
}> {
  const { menuItem, rawSelections, allowDefaultResolution = false } = input;
  const specialInstructions = normalizeSpecialInstructions(input.specialInstructions);
  const attachedGroupIds = (menuItem.customizationGroupIds ?? []).map((id: unknown) => String(id));
  const attachedSet = new Set(attachedGroupIds);

  let groupMap = input.groupsById;
  if (!groupMap) {
    const groups = attachedGroupIds.length
      ? await CustomizationGroup.find({ _id: { $in: attachedGroupIds }, restaurantId: menuItem.restaurantId }).lean()
      : [];
    groupMap = new Map(groups.map((g) => [g._id.toString(), g]));
  }

  // Parse raw selections if provided (NEVER trust prices/names from client)
  const requestedByGroup = new Map<string, string[]>();
  const seenPairs = new Set<string>();
  if (rawSelections !== undefined) {
    if (!Array.isArray(rawSelections)) {
      throw new RiderError(400, "VALIDATION_ERROR", "selections must be an array.", ["selections"]);
    }
    if (rawSelections.length > 100) {
      throw new RiderError(400, "VALIDATION_ERROR", "Too many customization options selected.", ["selections"]);
    }
    for (const row of rawSelections) {
      if (typeof row !== "object" || row === null || Array.isArray(row)) {
        throw new RiderError(400, "VALIDATION_ERROR", "Each customization selection must be an object.", ["selections"]);
      }
      const record = row as Record<string, unknown>;
      const groupId = typeof record.groupId === "string" ? record.groupId.trim() : "";
      const optionId = typeof record.optionId === "string" ? record.optionId.trim() : "";
      if (!mongoose.Types.ObjectId.isValid(groupId) || !mongoose.Types.ObjectId.isValid(optionId)) {
        throw new RiderError(400, "VALIDATION_ERROR", "Invalid customization group or option ID.", ["selections"]);
      }
      if (!attachedSet.has(groupId)) {
        throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Selected customization group does not belong to this product.");
      }
      const group = groupMap.get(groupId);
      if (!group || group.restaurantId.toString() !== menuItem.restaurantId.toString()) {
        throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Selected customization group does not belong to this restaurant.");
      }
      if (group.isActive === false || group.adminDisabled === true) {
        throw new RiderError(409, "INVALID_STATUS_TRANSITION", `Customization group "${group.name}" is no longer active.`);
      }
      const pairKey = `${groupId}:${optionId}`;
      if (seenPairs.has(pairKey)) {
        throw new RiderError(400, "VALIDATION_ERROR", "Duplicate customization option selected.", ["selections"]);
      }
      seenPairs.add(pairKey);
      requestedByGroup.set(groupId, [...(requestedByGroup.get(groupId) ?? []), optionId]);
    }
  }

  const activeGroups = attachedGroupIds
    .map((id: string) => groupMap!.get(id))
    .filter((group: any) => group && group.restaurantId.toString() === menuItem.restaurantId.toString() && group.isActive !== false && group.adminDisabled !== true)
    .sort((a: any, b: any) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0) || a.name.localeCompare(b.name));

  const normalizedSelections: ResolvedCustomizationSelection[] = [];
  const selectedOrderOptions: OrderSelectedOptionSnapshot[] = [];
  let customizationTotalCents = 0;

  for (const group of activeGroups) {
    const groupId = group._id.toString();
    const activeOptions: any[] = (group.options ?? [])
      .filter((opt: any) => opt && opt.isActive !== false && opt.adminDisabled !== true)
      .sort((a: any, b: any) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
    if (activeOptions.length === 0) continue;

    const optionById = new Map<string, any>(activeOptions.map((opt) => [opt._id.toString(), opt]));
    let selectedOptionIds = requestedByGroup.get(groupId) ?? [];

    if (rawSelections === undefined && allowDefaultResolution) {
      const limit = group.selectionType === "SINGLE" ? 1 : Math.max(1, group.maxSelections ?? activeOptions.length);
      selectedOptionIds = activeOptions
        .filter((opt) => opt.isDefault === true && opt.isAvailable !== false)
        .slice(0, limit)
        .map((opt) => opt._id.toString());
    }

    const effectiveMax = group.selectionType === "SINGLE" ? 1 : Math.max(1, group.maxSelections ?? activeOptions.length);
    const effectiveMin = group.isRequired ? Math.max(1, group.minSelections ?? 1) : (group.minSelections ?? 0);

    if (selectedOptionIds.length < effectiveMin) {
      throw new RiderError(
        400,
        "VALIDATION_ERROR",
        `Please select at least ${effectiveMin} option${effectiveMin === 1 ? "" : "s"} for "${group.name}".`,
        ["selections"]
      );
    }
    if (selectedOptionIds.length > effectiveMax) {
      throw new RiderError(
        400,
        "VALIDATION_ERROR",
        `Select up to ${effectiveMax} option${effectiveMax === 1 ? "" : "s"} for "${group.name}".`,
        ["selections"]
      );
    }

    for (const optionId of selectedOptionIds) {
      const option = optionById.get(optionId);
      if (!option) {
        throw new RiderError(409, "INVALID_STATUS_TRANSITION", `A selected option in "${group.name}" is no longer active or does not belong to this group.`);
      }
      if (option.isAvailable === false) {
        throw new RiderError(409, "INVALID_STATUS_TRANSITION", `"${option.name}" in "${group.name}" is currently out of stock.`);
      }
      if (!isValidCents(option.priceCents)) {
        throw new RiderError(409, "INVALID_STATUS_TRANSITION", `Price for "${option.name}" is invalid.`);
      }
      customizationTotalCents += option.priceCents;
      if (!Number.isSafeInteger(customizationTotalCents)) {
        throw new RiderError(400, "VALIDATION_ERROR", "Selected customization price exceeds supported range.");
      }
      normalizedSelections.push({
        groupId: group._id,
        groupName: group.name,
        categoryType: group.categoryType ?? "CUSTOM",
        optionId: option._id,
        optionName: option.name,
        priceCents: option.priceCents
      });
      selectedOrderOptions.push({
        groupId: group._id,
        optionId: option._id,
        categoryType: group.categoryType ?? "CUSTOM",
        name: group.name,
        value: option.name,
        additionalPrice: option.priceCents
      });
    }
  }

  const configHash = computeCartLineConfigHash(menuItem._id.toString(), normalizedSelections, specialInstructions);
  return {
    normalizedSelections,
    selectedOrderOptions,
    customizationTotalCents,
    specialInstructions,
    configHash
  };
}

// ---------- Restaurant Owner & Admin Management ----------

async function ownedApprovedRestaurant(ownerId: string) {
  const user = await User.findById(ownerId).select("role status emailVerified").lean();
  if (!user || !["RESTAURANT_OWNER", "RESTAURANT"].includes(user.role) || user.status !== "ACTIVE" || !user.emailVerified) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified restaurant owner account is required.");
  }
  const restaurant = await Restaurant.findOne({ ownerId, status: PUBLIC_RESTAURANT_STATUS }).lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "Only an approved restaurant can manage menu customizations.");
  return { restaurant, actorRole: user.role as "RESTAURANT_OWNER" | "RESTAURANT" };
}

async function restaurantById(restaurantId: string) {
  if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Restaurant ID is invalid.", ["restaurantId"]);
  }
  const restaurant = await Restaurant.findById(restaurantId).lean();
  if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Restaurant was not found.");
  return restaurant;
}

type ParsedOptionInput = {
  _id?: mongoose.Types.ObjectId;
  name: string;
  description: string;
  priceCents: number;
  isDefault: boolean;
  isAvailable: boolean;
  isActive: boolean;
  displayOrder: number;
};

function parseGroupPayload(input: unknown, partial: boolean) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const allowed = new Set([
    "name",
    "description",
    "categoryType",
    "selectionType",
    "isRequired",
    "minSelections",
    "maxSelections",
    "displayOrder",
    "isActive",
    "options",
    "menuItemIds"
  ]);
  const unsupported = Object.keys(body).filter((k) => !allowed.has(k));
  if (unsupported.length) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  }

  const parsed: {
    name?: string;
    description?: string;
    categoryType?: CustomizationCategoryType;
    selectionType?: CustomizationSelectionType;
    isRequired?: boolean;
    minSelections?: number;
    maxSelections?: number;
    displayOrder?: number;
    isActive?: boolean;
  } = {};
  if (!partial || "name" in body) {
    if (typeof body.name !== "string" || body.name.trim().length < 1 || body.name.trim().length > 80) {
      throw new RiderError(400, "VALIDATION_ERROR", "Group name must be between 1 and 80 characters.", ["name"]);
    }
    parsed.name = body.name.trim();
  }
  if ("description" in body) {
    if (typeof body.description !== "string" || body.description.length > 300) {
      throw new RiderError(400, "VALIDATION_ERROR", "Group description must not exceed 300 characters.", ["description"]);
    }
    parsed.description = body.description.trim();
  }
  if ("categoryType" in body) {
    if (typeof body.categoryType !== "string" || !CUSTOMIZATION_CATEGORY_TYPES.includes(body.categoryType as any)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Invalid customization categoryType.", ["categoryType"]);
    }
    parsed.categoryType = body.categoryType as CustomizationCategoryType;
  }
  if ("selectionType" in body) {
    if (typeof body.selectionType !== "string" || !CUSTOMIZATION_SELECTION_TYPES.includes(body.selectionType as any)) {
      throw new RiderError(400, "VALIDATION_ERROR", "selectionType must be SINGLE or MULTI.", ["selectionType"]);
    }
    parsed.selectionType = body.selectionType as CustomizationSelectionType;
  }
  if ("isRequired" in body) {
    if (typeof body.isRequired !== "boolean") {
      throw new RiderError(400, "VALIDATION_ERROR", "isRequired must be boolean.", ["isRequired"]);
    }
    parsed.isRequired = body.isRequired;
  }
  if ("minSelections" in body) {
    if (typeof body.minSelections !== "number" || !Number.isSafeInteger(body.minSelections) || body.minSelections < 0 || body.minSelections > 50) {
      throw new RiderError(400, "VALIDATION_ERROR", "minSelections must be between 0 and 50.", ["minSelections"]);
    }
    parsed.minSelections = body.minSelections;
  }
  if ("maxSelections" in body) {
    if (typeof body.maxSelections !== "number" || !Number.isSafeInteger(body.maxSelections) || body.maxSelections < 1 || body.maxSelections > 50) {
      throw new RiderError(400, "VALIDATION_ERROR", "maxSelections must be between 1 and 50.", ["maxSelections"]);
    }
    parsed.maxSelections = body.maxSelections;
  }
  if ("displayOrder" in body) {
    if (typeof body.displayOrder !== "number" || !Number.isSafeInteger(body.displayOrder) || body.displayOrder < 0) {
      throw new RiderError(400, "VALIDATION_ERROR", "displayOrder must be a non-negative integer.", ["displayOrder"]);
    }
    parsed.displayOrder = body.displayOrder;
  }
  if ("isActive" in body) {
    if (typeof body.isActive !== "boolean") {
      throw new RiderError(400, "VALIDATION_ERROR", "isActive must be boolean.", ["isActive"]);
    }
    parsed.isActive = body.isActive;
  }

  let parsedOptions: ParsedOptionInput[] | undefined;
  if (!partial || "options" in body) {
    if (!Array.isArray(body.options) || body.options.length < 1 || body.options.length > 50) {
      throw new RiderError(400, "VALIDATION_ERROR", "options must include between 1 and 50 options.", ["options"]);
    }
    parsedOptions = body.options.map((entry, idx) => {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
        throw new RiderError(400, "VALIDATION_ERROR", "Each option must be an object.", ["options"]);
      }
      const row = entry as Record<string, unknown>;
      const optName = typeof row.name === "string" ? row.name.trim() : "";
      if (!optName || optName.length > 80) {
        throw new RiderError(400, "VALIDATION_ERROR", "Each option requires a name (1-80 chars).", ["options"]);
      }
      const optDesc = typeof row.description === "string" ? row.description.trim().slice(0, 200) : "";
      if (!isValidCents(row.priceCents)) {
        throw new RiderError(400, "VALIDATION_ERROR", "Each option priceCents must be a non-negative safe integer.", ["options"]);
      }
      let optionObjectId: mongoose.Types.ObjectId | undefined;
      if (row.id !== undefined && row.id !== null && row.id !== "") {
        if (typeof row.id !== "string" || !mongoose.Types.ObjectId.isValid(row.id)) {
          throw new RiderError(400, "VALIDATION_ERROR", "Option id is invalid.", ["options"]);
        }
        optionObjectId = new mongoose.Types.ObjectId(row.id);
      }
      return {
        ...(optionObjectId ? { _id: optionObjectId } : {}),
        name: optName,
        description: optDesc,
        priceCents: row.priceCents,
        isDefault: row.isDefault === true,
        isAvailable: row.isAvailable !== false,
        isActive: row.isActive !== false,
        displayOrder: typeof row.displayOrder === "number" && Number.isSafeInteger(row.displayOrder) && row.displayOrder >= 0 ? row.displayOrder : idx
      };
    });
  }

  let menuItemIds: string[] | undefined;
  if ("menuItemIds" in body) {
    if (!Array.isArray(body.menuItemIds) || body.menuItemIds.length > 200) {
      throw new RiderError(400, "VALIDATION_ERROR", "menuItemIds must be an array of up to 200 IDs.", ["menuItemIds"]);
    }
    const clean = new Set<string>();
    for (const id of body.menuItemIds) {
      if (typeof id !== "string" || !mongoose.Types.ObjectId.isValid(id)) {
        throw new RiderError(400, "VALIDATION_ERROR", "menuItemIds contains an invalid menu item ID.", ["menuItemIds"]);
      }
      clean.add(id);
    }
    menuItemIds = Array.from(clean);
  }

  return { parsed, parsedOptions, menuItemIds };
}

function normalizeGroupConstraints(groupLike: {
  selectionType: CustomizationSelectionType;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  options: Array<{ isDefault?: boolean; isActive?: boolean; isAvailable?: boolean }>;
}) {
  const maxSelections = groupLike.selectionType === "SINGLE" ? 1 : Math.max(1, groupLike.maxSelections);
  let minSelections = groupLike.isRequired ? Math.max(1, groupLike.minSelections) : groupLike.minSelections;
  if (minSelections > maxSelections) {
    throw new RiderError(400, "VALIDATION_ERROR", "minSelections cannot exceed maxSelections.", ["minSelections"]);
  }
  const activeCount = groupLike.options.filter((o) => o.isActive !== false).length;
  if (minSelections > activeCount && activeCount > 0) {
    minSelections = activeCount;
  }
  // Ensure at most 1 default for SINGLE and at most maxSelections defaults for MULTI
  let defaultsRemaining = maxSelections;
  const options = groupLike.options.map((opt) => {
    const canDefault = opt.isDefault === true && opt.isActive !== false && defaultsRemaining > 0;
    if (canDefault) defaultsRemaining -= 1;
    return { ...opt, isDefault: canDefault };
  });
  return { maxSelections, minSelections, options };
}

function serializeOwnerCustomizationGroup(group: any, attachedItemIds: string[], attachedItems: Array<{ id: string; name: string }>) {
  return {
    id: group._id.toString(),
    restaurantId: group.restaurantId.toString(),
    name: group.name,
    description: group.description ?? "",
    categoryType: group.categoryType,
    selectionType: group.selectionType,
    isRequired: group.isRequired === true,
    minSelections: group.minSelections ?? 0,
    maxSelections: group.maxSelections ?? 1,
    displayOrder: group.displayOrder ?? 0,
    isActive: group.isActive !== false,
    adminDisabled: group.adminDisabled === true,
    adminDisabledReason: group.adminDisabledReason ?? null,
    adminDisabledAt: group.adminDisabledAt ?? null,
    options: (group.options ?? [])
      .slice()
      .sort((a: any, b: any) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
      .map((opt: any) => ({
        id: opt._id.toString(),
        name: opt.name,
        description: opt.description ?? "",
        priceCents: opt.priceCents,
        isDefault: opt.isDefault === true,
        isAvailable: opt.isAvailable !== false,
        isActive: opt.isActive !== false,
        adminDisabled: opt.adminDisabled === true,
        adminDisabledReason: opt.adminDisabledReason ?? null,
        displayOrder: opt.displayOrder ?? 0
      })),
    attachedMenuItemIds: attachedItemIds,
    attachedMenuItems: attachedItems,
    pricingHistory: (group.pricingHistory ?? []).slice(-15).reverse().map((h: any) => ({
      actorRole: h.actorRole,
      action: h.action,
      summary: h.summary,
      priceChanges: h.priceChanges ?? [],
      at: h.at
    })),
    updatedAt: group.updatedAt
  };
}

async function syncGroupAttachments(restaurantId: mongoose.Types.ObjectId, groupId: mongoose.Types.ObjectId, targetMenuItemIds: string[]) {
  if (targetMenuItemIds.length) {
    const ownedCount = await MenuItem.countDocuments({ _id: { $in: targetMenuItemIds }, restaurantId });
    if (ownedCount !== targetMenuItemIds.length) {
      throw new RiderError(403, "FORBIDDEN", "All attached products must belong to this restaurant.");
    }
  }
  await Promise.all([
    MenuItem.updateMany(
      { restaurantId, _id: { $nin: targetMenuItemIds } },
      { $pull: { customizationGroupIds: groupId } }
    ),
    targetMenuItemIds.length
      ? MenuItem.updateMany(
          { restaurantId, _id: { $in: targetMenuItemIds } },
          { $addToSet: { customizationGroupIds: groupId } }
        )
      : Promise.resolve()
  ]);
}

async function listRestaurantGroups(restaurant: any) {
  const [groups, menuItems] = await Promise.all([
    CustomizationGroup.find({ restaurantId: restaurant._id }).sort({ displayOrder: 1, createdAt: 1 }).lean(),
    MenuItem.find({ restaurantId: restaurant._id }).select("_id name category price customizationGroupIds").lean()
  ]);
  const attachedMap = new Map<string, Array<{ id: string; name: string }>>();
  for (const item of menuItems) {
    for (const gid of (item.customizationGroupIds ?? [])) {
      const key = gid.toString();
      attachedMap.set(key, [...(attachedMap.get(key) ?? []), { id: item._id.toString(), name: item.name }]);
    }
  }
  return groups.map((g) => {
    const items = attachedMap.get(g._id.toString()) ?? [];
    return serializeOwnerCustomizationGroup(g, items.map((i) => i.id), items);
  });
}

export async function listOwnedCustomizationGroups(ownerId: string) {
  const { restaurant } = await ownedApprovedRestaurant(ownerId);
  return { groups: await listRestaurantGroups(restaurant) };
}

export async function listAdminManagedCustomizationGroups(restaurantId: string) {
  const restaurant = await restaurantById(restaurantId);
  return { groups: await listRestaurantGroups(restaurant) };
}

async function createRestaurantCustomizationGroup(
  restaurant: any,
  actorId: string,
  actorRole: "RESTAURANT_OWNER" | "RESTAURANT" | "SUPER_ADMIN" | "ADMIN",
  input: unknown
) {
  const { parsed, parsedOptions, menuItemIds } = parseGroupPayload(input, false);
  const rawOptions = parsedOptions ?? [];
  const selectionType = (parsed.selectionType as CustomizationSelectionType | undefined) ?? "MULTI";
  const isRequired = (parsed.isRequired as boolean | undefined) ?? false;
  const minSelections = (parsed.minSelections as number | undefined) ?? (isRequired ? 1 : 0);
  const maxSelections = (parsed.maxSelections as number | undefined) ?? (selectionType === "SINGLE" ? 1 : Math.max(1, rawOptions.length));

  const normalized = normalizeGroupConstraints({
    selectionType,
    isRequired,
    minSelections,
    maxSelections,
    options: rawOptions
  });

  const group = await CustomizationGroup.create({
    restaurantId: restaurant._id,
    name: parsed.name,
    description: parsed.description ?? "",
    categoryType: parsed.categoryType ?? "CUSTOM",
    selectionType,
    isRequired,
    minSelections: normalized.minSelections,
    maxSelections: normalized.maxSelections,
    displayOrder: parsed.displayOrder ?? 0,
    isActive: parsed.isActive ?? true,
    options: normalized.options,
    pricingHistory: [{
      actorId: new mongoose.Types.ObjectId(actorId),
      actorRole,
      action: "GROUP_CREATED",
      summary: `Created group "${parsed.name}" with ${rawOptions.length} option(s).`,
      priceChanges: rawOptions.map((o) => ({
        optionName: o.name,
        previousPriceCents: null,
        newPriceCents: o.priceCents
      })),
      at: new Date()
    }]
  });

  if (menuItemIds) {
    await syncGroupAttachments(restaurant._id, group._id, menuItemIds);
  }
  const items = menuItemIds?.length
    ? await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId: restaurant._id }).select("_id name").lean()
    : [];
  return serializeOwnerCustomizationGroup(group.toObject(), menuItemIds ?? [], items.map((i) => ({ id: i._id.toString(), name: i.name })));
}

export async function createOwnedCustomizationGroup(ownerId: string, input: unknown) {
  const { restaurant, actorRole } = await ownedApprovedRestaurant(ownerId);
  return createRestaurantCustomizationGroup(restaurant, ownerId, actorRole, input);
}

export async function createAdminManagedCustomizationGroup(restaurantId: string, adminId: string, input: unknown) {
  const restaurant = await restaurantById(restaurantId);
  return createRestaurantCustomizationGroup(restaurant, adminId, "SUPER_ADMIN", input);
}

async function updateRestaurantCustomizationGroup(
  restaurant: any,
  groupId: string,
  actorId: string,
  actorRole: "RESTAURANT_OWNER" | "RESTAURANT" | "SUPER_ADMIN" | "ADMIN",
  input: unknown
) {
  if (!mongoose.Types.ObjectId.isValid(groupId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Customization group ID is invalid.", ["groupId"]);
  }
  const existing = await CustomizationGroup.findOne({ _id: groupId, restaurantId: restaurant._id });
  if (!existing) throw new RiderError(404, "NOT_FOUND", "Customization group was not found.");

  const { parsed, parsedOptions, menuItemIds } = parseGroupPayload(input, true);
  if (parsed.isActive === true && existing.adminDisabled && !["SUPER_ADMIN", "ADMIN"].includes(actorRole)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This customization group was disabled by an administrator and cannot be re-enabled here.");
  }

  const nextSelectionType = (parsed.selectionType as CustomizationSelectionType | undefined) ?? existing.selectionType;
  const nextIsRequired = (parsed.isRequired as boolean | undefined) ?? existing.isRequired;
  const nextMin = (parsed.minSelections as number | undefined) ?? existing.minSelections;
  const nextMax = (parsed.maxSelections as number | undefined) ?? (parsed.selectionType === "SINGLE" ? 1 : existing.maxSelections);

  const prevOptionsById = new Map<string, any>(existing.options.map((opt: any) => [opt._id.toString(), opt]));
  const nextRawOptions = parsedOptions
    ? parsedOptions.map((opt) => {
        const prev = opt._id ? prevOptionsById.get(opt._id.toString()) : undefined;
        return {
          ...(prev ? { _id: prev._id } : {}),
          name: opt.name,
          description: opt.description,
          priceCents: opt.priceCents,
          isDefault: opt.isDefault,
          isAvailable: opt.isAvailable,
          isActive: prev?.adminDisabled && !["SUPER_ADMIN", "ADMIN"].includes(actorRole) ? false : opt.isActive,
          adminDisabled: prev?.adminDisabled ?? false,
          adminDisabledReason: prev?.adminDisabledReason ?? null,
          adminDisabledAt: prev?.adminDisabledAt ?? null,
          displayOrder: opt.displayOrder
        };
      })
    : existing.options.map((opt: any) => ({ ...opt.toObject() }));

  const normalized = normalizeGroupConstraints({
    selectionType: nextSelectionType as CustomizationSelectionType,
    isRequired: nextIsRequired,
    minSelections: nextMin,
    maxSelections: nextMax,
    options: nextRawOptions
  });

  const priceChanges: Array<{ optionName: string; previousPriceCents: number | null; newPriceCents: number | null }> = [];
  if (parsedOptions) {
    for (const nextOpt of nextRawOptions as any[]) {
      const prev = nextOpt._id ? prevOptionsById.get(nextOpt._id.toString()) : undefined;
      if (!prev) {
        priceChanges.push({ optionName: nextOpt.name, previousPriceCents: null, newPriceCents: nextOpt.priceCents });
      } else if (prev.priceCents !== nextOpt.priceCents || prev.name !== nextOpt.name) {
        priceChanges.push({ optionName: nextOpt.name, previousPriceCents: prev.priceCents, newPriceCents: nextOpt.priceCents });
      }
    }
    const keptIds = new Set(nextRawOptions.map((o: any) => o._id?.toString()).filter(Boolean));
    for (const prev of existing.options) {
      if (!keptIds.has(prev._id.toString())) {
        priceChanges.push({ optionName: prev.name, previousPriceCents: prev.priceCents, newPriceCents: null });
      }
    }
  }

  Object.assign(existing, {
    ...(parsed.name !== undefined ? { name: parsed.name } : {}),
    ...(parsed.description !== undefined ? { description: parsed.description } : {}),
    ...(parsed.categoryType !== undefined ? { categoryType: parsed.categoryType } : {}),
    selectionType: nextSelectionType,
    isRequired: nextIsRequired,
    minSelections: normalized.minSelections,
    maxSelections: normalized.maxSelections,
    ...(parsed.displayOrder !== undefined ? { displayOrder: parsed.displayOrder } : {}),
    ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
    options: normalized.options
  });

  const historyList = [...(existing.pricingHistory ?? [])];
  historyList.push({
    actorId: new mongoose.Types.ObjectId(actorId),
    actorRole,
    action: "GROUP_UPDATED",
    summary: `Updated "${existing.name}"${priceChanges.length ? ` (${priceChanges.length} option/price change${priceChanges.length === 1 ? "" : "s"})` : ""}.`,
    priceChanges,
    at: new Date()
  } as any);
  existing.set("pricingHistory", historyList.slice(-50));
  await existing.save();

  if (menuItemIds !== undefined) {
    await syncGroupAttachments(restaurant._id, existing._id, menuItemIds);
  }
  const attachedItems = await MenuItem.find({ restaurantId: restaurant._id, customizationGroupIds: existing._id }).select("_id name").lean();
  return serializeOwnerCustomizationGroup(
    existing.toObject(),
    attachedItems.map((i) => i._id.toString()),
    attachedItems.map((i) => ({ id: i._id.toString(), name: i.name }))
  );
}

export async function updateOwnedCustomizationGroup(ownerId: string, groupId: string, input: unknown) {
  const { restaurant, actorRole } = await ownedApprovedRestaurant(ownerId);
  return updateRestaurantCustomizationGroup(restaurant, groupId, ownerId, actorRole, input);
}

export async function updateAdminManagedCustomizationGroup(restaurantId: string, groupId: string, adminId: string, input: unknown) {
  const restaurant = await restaurantById(restaurantId);
  return updateRestaurantCustomizationGroup(restaurant, groupId, adminId, "SUPER_ADMIN", input);
}

export async function deleteOwnedCustomizationGroup(ownerId: string, groupId: string) {
  const { restaurant } = await ownedApprovedRestaurant(ownerId);
  if (!mongoose.Types.ObjectId.isValid(groupId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Customization group ID is invalid.", ["groupId"]);
  }
  const deleted = await CustomizationGroup.findOneAndDelete({ _id: groupId, restaurantId: restaurant._id }).lean();
  if (!deleted) throw new RiderError(404, "NOT_FOUND", "Customization group was not found.");
  await MenuItem.updateMany(
    { restaurantId: restaurant._id },
    { $pull: { customizationGroupIds: deleted._id } }
  );
  return { id: deleted._id.toString(), deleted: true };
}

// ---------- Super Admin Platform-Wide Customizations Control ----------

export async function listAdminCustomizations(queryInput: Record<string, unknown>) {
  const search = typeof queryInput.search === "string" ? queryInput.search.trim().slice(0, 80) : "";
  const restaurantId = typeof queryInput.restaurantId === "string" && mongoose.Types.ObjectId.isValid(queryInput.restaurantId)
    ? queryInput.restaurantId
    : undefined;
  const status = typeof queryInput.status === "string" ? queryInput.status : "ALL";
  if (!["ALL", "ACTIVE", "DISABLED", "ADMIN_DISABLED"].includes(status)) {
    throw new RiderError(400, "VALIDATION_ERROR", "status filter is invalid.", ["status"]);
  }

  const groupFilter: Record<string, unknown> = {};
  if (restaurantId) groupFilter.restaurantId = new mongoose.Types.ObjectId(restaurantId);
  if (status === "ACTIVE") {
    groupFilter.isActive = true;
    groupFilter.adminDisabled = { $ne: true };
  } else if (status === "DISABLED") {
    groupFilter.isActive = false;
  } else if (status === "ADMIN_DISABLED") {
    groupFilter.adminDisabled = true;
  }

  const groups = await CustomizationGroup.find(groupFilter).sort({ updatedAt: -1 }).limit(300).lean();
  const restIds = Array.from(new Set(groups.map((g) => g.restaurantId.toString())));
  const [restaurants, menuItems, recentAudit] = await Promise.all([
    restIds.length ? Restaurant.find({ _id: { $in: restIds } }).select("_id name status").lean() : [],
    groups.length ? MenuItem.find({ restaurantId: { $in: restIds } }).select("_id restaurantId name category price customizationGroupIds").lean() : [],
    AdminAuditLog.find({ entityType: "CUSTOMIZATION_GROUP" }).sort({ at: -1 }).limit(30).lean()
  ]);
  const restaurantMap = new Map(restaurants.map((r) => [r._id.toString(), r]));
  const itemsByGroup = new Map<string, Array<{ id: string; name: string; category: string | null; price: number }>>();
  for (const item of menuItems) {
    for (const gid of (item.customizationGroupIds ?? [])) {
      const key = gid.toString();
      itemsByGroup.set(key, [...(itemsByGroup.get(key) ?? []), {
        id: item._id.toString(),
        name: item.name,
        category: item.category ?? null,
        price: item.price
      }]);
    }
  }

  const lower = search.toLowerCase();
  const rows = groups
    .map((group) => {
      const rest = restaurantMap.get(group.restaurantId.toString());
      const attached = itemsByGroup.get(group._id.toString()) ?? [];
      return {
        ...serializeOwnerCustomizationGroup(group, attached.map((i) => i.id), attached.map((i) => ({ id: i.id, name: i.name }))),
        restaurantName: rest?.name ?? "Restaurant unavailable",
        restaurantStatus: rest?.status ?? "UNKNOWN",
        attachedProducts: attached
      };
    })
    .filter((row) => {
      if (!lower) return true;
      return (
        row.name.toLowerCase().includes(lower) ||
        row.restaurantName.toLowerCase().includes(lower) ||
        row.options.some((o: any) => o.name.toLowerCase().includes(lower)) ||
        row.attachedProducts.some((p) => p.name.toLowerCase().includes(lower))
      );
    });

  return {
    groups: rows,
    auditLogs: recentAudit.map((log) => ({
      id: log._id.toString(),
      action: log.action,
      entityId: log.entityId,
      administratorId: log.administratorId.toString(),
      reason: log.reason ?? "",
      metadata: log.metadata ?? {},
      at: log.at
    }))
  };
}

export async function setAdminCustomizationGroupDisabled(
  groupId: string,
  adminId: string,
  input: unknown
) {
  if (!mongoose.Types.ObjectId.isValid(groupId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Customization group ID is invalid.", ["groupId"]);
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  if (typeof body.disabled !== "boolean") {
    throw new RiderError(400, "VALIDATION_ERROR", "disabled must be boolean.", ["disabled"]);
  }
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
  if (body.disabled && reason.length < 5) {
    throw new RiderError(400, "VALIDATION_ERROR", "Provide a reason (at least 5 characters) when disabling a customization group.", ["reason"]);
  }

  const group = await CustomizationGroup.findById(groupId);
  if (!group) throw new RiderError(404, "NOT_FOUND", "Customization group was not found.");

  const now = new Date();
  group.adminDisabled = body.disabled;
  group.isActive = body.disabled ? false : true;
  group.adminDisabledReason = body.disabled ? reason : null;
  group.adminDisabledBy = body.disabled ? new mongoose.Types.ObjectId(adminId) : null;
  group.adminDisabledAt = body.disabled ? now : null;
  const history = [...(group.pricingHistory ?? [])];
  history.push({
    actorId: new mongoose.Types.ObjectId(adminId),
    actorRole: "SUPER_ADMIN",
    action: body.disabled ? "ADMIN_GROUP_DISABLED" : "ADMIN_GROUP_ENABLED",
    summary: body.disabled ? `Super Admin disabled group "${group.name}": ${reason}` : `Super Admin re-enabled group "${group.name}".`,
    priceChanges: [],
    at: now
  } as any);
  group.set("pricingHistory", history.slice(-50));
  await group.save();

  await AdminAuditLog.create({
    administratorId: new mongoose.Types.ObjectId(adminId),
    action: "CUSTOMIZATION_GROUP_UPDATE",
    entityType: "CUSTOMIZATION_GROUP",
    entityId: group._id.toString(),
    at: now,
    reason: reason || "Admin enabled customization group",
    metadata: { restaurantId: group.restaurantId.toString(), disabled: body.disabled, groupName: group.name }
  });

  return { id: group._id.toString(), adminDisabled: group.adminDisabled, isActive: group.isActive, adminDisabledReason: group.adminDisabledReason };
}

export async function setAdminCustomizationOptionDisabled(
  groupId: string,
  optionId: string,
  adminId: string,
  input: unknown
) {
  if (!mongoose.Types.ObjectId.isValid(groupId) || !mongoose.Types.ObjectId.isValid(optionId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Group or option ID is invalid.");
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  if (typeof body.disabled !== "boolean") {
    throw new RiderError(400, "VALIDATION_ERROR", "disabled must be boolean.", ["disabled"]);
  }
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
  if (body.disabled && reason.length < 5) {
    throw new RiderError(400, "VALIDATION_ERROR", "Provide a reason (at least 5 characters) when disabling an option.", ["reason"]);
  }

  const group = await CustomizationGroup.findById(groupId);
  if (!group) throw new RiderError(404, "NOT_FOUND", "Customization group was not found.");
  const option = group.options.id(optionId);
  if (!option) throw new RiderError(404, "NOT_FOUND", "Customization option was not found.");

  const now = new Date();
  option.adminDisabled = body.disabled;
  option.isActive = body.disabled ? false : true;
  option.adminDisabledReason = body.disabled ? reason : null;
  option.adminDisabledAt = body.disabled ? now : null;
  const history = [...(group.pricingHistory ?? [])];
  history.push({
    actorId: new mongoose.Types.ObjectId(adminId),
    actorRole: "SUPER_ADMIN",
    action: body.disabled ? "ADMIN_OPTION_DISABLED" : "ADMIN_OPTION_ENABLED",
    summary: body.disabled
      ? `Super Admin disabled option "${option.name}" in "${group.name}": ${reason}`
      : `Super Admin re-enabled option "${option.name}" in "${group.name}".`,
    priceChanges: [],
    at: now
  } as any);
  group.set("pricingHistory", history.slice(-50));
  await group.save();

  await AdminAuditLog.create({
    administratorId: new mongoose.Types.ObjectId(adminId),
    action: "CUSTOMIZATION_OPTION_UPDATE",
    entityType: "CUSTOMIZATION_GROUP",
    entityId: group._id.toString(),
    at: now,
    reason: reason || "Admin enabled customization option",
    metadata: { restaurantId: group.restaurantId.toString(), optionId, optionName: option.name, disabled: body.disabled }
  });

  return { id: option._id.toString(), adminDisabled: option.adminDisabled, isActive: option.isActive };
}
