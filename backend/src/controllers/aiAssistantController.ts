import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  chatWithFoodAssistant,
  deleteUserAssistantConversation,
  getUserAssistantConversation,
  listUserAssistantConversations
} from "../services/aiFoodAssistantService";

function getUserId(req: Request): string | null {
  return (req as AuthenticatedRequest).authenticatedUserId?.toString() ?? null;
}

function requireUserId(req: Request): string {
  const userId = getUserId(req);
  if (!userId) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  return userId;
}

export async function postAssistantChatController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await chatWithFoodAssistant(req.body, {
      viewerUserId: getUserId(req),
      clientIp: req.ip ?? null
    });
    res.json({
      success: true,
      message: "Assistant response generated.",
      data
    });
  } catch (error) {
    next(error);
  }
}

export async function listAssistantConversationsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listUserAssistantConversations(requireUserId(req));
    res.json({
      success: true,
      message: "Assistant conversations retrieved.",
      data
    });
  } catch (error) {
    next(error);
  }
}

export async function getAssistantConversationController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getUserAssistantConversation(requireUserId(req), String(req.params.conversationId ?? ""));
    res.json({
      success: true,
      message: "Assistant conversation retrieved.",
      data
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteAssistantConversationController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await deleteUserAssistantConversation(requireUserId(req), String(req.params.conversationId ?? ""));
    res.json({
      success: true,
      message: "Assistant conversation deleted.",
      data: { deleted: true }
    });
  } catch (error) {
    next(error);
  }
}
