import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  clearUserRecentSearches,
  executeGlobalSearch,
  getSearchSuggestions
} from "../services/globalSearchService";

function optionalUserId(req: Request): string | null {
  return (req as AuthenticatedRequest).authenticatedUserId?.toString() ?? null;
}

export async function globalSearchController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await executeGlobalSearch(req.query, {
      viewerUserId: optionalUserId(req),
      clientIp: req.ip ?? null
    });
    res.json({
      success: true,
      message: "Search results retrieved.",
      data
    });
  } catch (error) {
    next(error);
  }
}

export async function searchSuggestionsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getSearchSuggestions(req.query, {
      viewerUserId: optionalUserId(req)
    });
    res.json({
      success: true,
      message: "Search suggestions retrieved.",
      data
    });
  } catch (error) {
    next(error);
  }
}

export async function clearRecentSearchesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = optionalUserId(req);
    if (!userId) {
      throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }
    await clearUserRecentSearches(userId);
    res.json({
      success: true,
      message: "Recent searches cleared.",
      data: { cleared: true }
    });
  } catch (error) {
    next(error);
  }
}
