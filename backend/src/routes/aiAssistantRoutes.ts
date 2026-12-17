import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { authenticate, optionalAuthenticate } from "../middleware/authenticate";
import { aiEndpointLimiter } from "../middleware/rateLimiters";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import type { AuthenticatedRequest } from "../types/auth";
import {
  deleteAssistantConversationController,
  getAssistantConversationController,
  listAssistantConversationsController,
  postAssistantChatController
} from "../controllers/aiAssistantController";

const router = Router();

function requireCsrfIfAuthenticated(req: Request, res: Response, next: NextFunction): void {
  if ((req as AuthenticatedRequest).authenticatedUserId) {
    requireCsrfToken(req, res, next);
    return;
  }
  next();
}

router.post("/chat", aiEndpointLimiter, optionalAuthenticate, requireCsrfIfAuthenticated, postAssistantChatController);
router.get("/conversations", authenticate, listAssistantConversationsController);
router.get("/conversations/:conversationId", authenticate, getAssistantConversationController);
router.delete("/conversations/:conversationId", authenticate, requireCsrfToken, deleteAssistantConversationController);

export default router;
