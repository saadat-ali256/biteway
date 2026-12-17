import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead
} from "../services/notificationService";
import { AuthError } from "../utils/authErrors";

function recipientId(req: Request): string {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id.toString();
}

export async function getNotifications(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await listNotifications(recipientId(req), req.query as Record<string, unknown>);
    res.json({ success: true, message: "Notifications retrieved successfully.", data: result.notifications, unreadCount: result.unreadCount, pagination: result.pagination });
  } catch (error) { next(error); }
}

export async function markRead(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await markNotificationRead(recipientId(req), req.params.notificationId);
    res.json({ success: true, message: "Notification marked as read.", data: result.notification, unreadCount: result.unreadCount });
  } catch (error) { next(error); }
}

export async function markAllRead(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await markAllNotificationsRead(recipientId(req));
    res.json({ success: true, message: "Notifications marked as read.", data: result });
  } catch (error) { next(error); }
}
