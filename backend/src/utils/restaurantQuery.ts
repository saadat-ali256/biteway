import { parseOptionalQueryCoordinates } from "./geospatial";

export type RestaurantSortField = "name" | "createdAt" | "distance";
export type SortOrder = "asc" | "desc";

export interface RestaurantDiscoveryQuery {
  page: number;
  limit: number;
  search?: string;
  cuisineCategory?: string;
  location?: string;
  latitude?: number;
  longitude?: number;
  status: "ACTIVE";
  sortBy: RestaurantSortField;
  sortOrder: SortOrder;
}

export class RestaurantQueryValidationError extends Error {
  constructor(message: string, readonly fields: string[]) {
    super(message);
    this.name = "RestaurantQueryValidationError";
  }
}

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 12;
const MAX_PAGE = 100_000;
const MAX_LIMIT = 50;
const MAX_SEARCH_LENGTH = 100;
const MAX_CUISINE_CATEGORY_LENGTH = 100;
const ALLOWED_PARAMETERS = new Set(["page", "limit", "search", "cuisineCategory", "location", "latitude", "longitude", "status", "sortBy", "sortOrder"]);

function invalid(message: string, field: string): never {
  throw new RestaurantQueryValidationError(message, [field]);
}

function readString(query: Record<string, unknown>, field: string): string | undefined {
  const value = query[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    invalid(`${field} must be provided once as a string.`, field);
  }
  return value;
}

function parsePositiveInteger(
  value: string | undefined,
  field: string,
  defaultValue: number,
  maximum: number
): number {
  if (value === undefined) return defaultValue;
  if (!/^\d+$/.test(value)) {
    invalid(`${field} must be a positive whole number.`, field);
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    invalid(`${field} must be between 1 and ${maximum}.`, field);
  }
  return parsed;
}

export function parseRestaurantDiscoveryQuery(query: unknown): RestaurantDiscoveryQuery {
  if (typeof query !== "object" || query === null || Array.isArray(query)) {
    throw new RestaurantQueryValidationError("Query parameters must be key-value pairs.", []);
  }

  const parameters = query as Record<string, unknown>;
  const unknownParameters = Object.keys(parameters).filter((key) => !ALLOWED_PARAMETERS.has(key));
  if (unknownParameters.length > 0) {
    throw new RestaurantQueryValidationError(
      `Unsupported query parameter${unknownParameters.length === 1 ? "" : "s"}: ${unknownParameters.join(", ")}.`,
      unknownParameters
    );
  }

  const page = parsePositiveInteger(readString(parameters, "page"), "page", DEFAULT_PAGE, MAX_PAGE);
  const limit = parsePositiveInteger(readString(parameters, "limit"), "limit", DEFAULT_LIMIT, MAX_LIMIT);

  const rawSearch = readString(parameters, "search");
  const search = rawSearch?.trim();
  if (search !== undefined && search.length === 0) {
    invalid("search must not be empty.", "search");
  }
  if (search && search.length > MAX_SEARCH_LENGTH) {
    invalid(`search must not exceed ${MAX_SEARCH_LENGTH} characters.`, "search");
  }

  const rawCuisineCategory = readString(parameters, "cuisineCategory");
  const cuisineCategory = rawCuisineCategory?.trim();
  if (cuisineCategory !== undefined && cuisineCategory.length === 0) {
    invalid("cuisineCategory must not be empty.", "cuisineCategory");
  }
  if (cuisineCategory && cuisineCategory.length > MAX_CUISINE_CATEGORY_LENGTH) {
    invalid(`cuisineCategory must not exceed ${MAX_CUISINE_CATEGORY_LENGTH} characters.`, "cuisineCategory");
  }

  const rawLocation = readString(parameters, "location");
  const location = rawLocation?.trim();
  if (location !== undefined && location.length === 0) {
    invalid("location must not be empty.", "location");
  }
  if (location && location.length > MAX_SEARCH_LENGTH) {
    invalid(`location must not exceed ${MAX_SEARCH_LENGTH} characters.`, "location");
  }

  const status = readString(parameters, "status");
  if (status !== undefined && status !== "ACTIVE") {
    invalid("Only ACTIVE restaurants are available through public discovery.", "status");
  }

  let coords: { latitude: number; longitude: number } | null = null;
  try {
    coords = parseOptionalQueryCoordinates({
      latitude: readString(parameters, "latitude"),
      longitude: readString(parameters, "longitude")
    });
  } catch (err) {
    throw new RestaurantQueryValidationError(err instanceof Error ? err.message : "Invalid coordinates.", ["latitude", "longitude"]);
  }

  const sortBy = readString(parameters, "sortBy") ?? (coords ? "distance" : "createdAt");
  if (sortBy !== "name" && sortBy !== "createdAt" && sortBy !== "distance") {
    invalid("sortBy must be name, createdAt, or distance.", "sortBy");
  }

  const sortOrder = readString(parameters, "sortOrder") ?? (sortBy === "distance" ? "asc" : "desc");
  if (sortOrder !== "asc" && sortOrder !== "desc") {
    invalid("sortOrder must be either asc or desc.", "sortOrder");
  }

  return {
    page,
    limit,
    search,
    cuisineCategory,
    location,
    ...(coords ? { latitude: coords.latitude, longitude: coords.longitude } : {}),
    status: "ACTIVE",
    sortBy,
    sortOrder
  };
}
