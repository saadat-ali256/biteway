import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  adminListChatDirectory,
  adminListChatReports,
  adminListSupportInbox,
  adminModerateChatReport,
  adminUpdateSupportConversation,
  createOrOpenConversation,
  getConversationAttachmentForDownload,
  getConversationMessages,
  getUnreadChatCount,
  listMyConversations,
  markConversationReceipts,
  reportChatConversationOrMessage,
  sendChatMessage
} from "../services/chatService";

function requireUser(req: Request): { userId: string; role: string } {
  const auth = req as AuthenticatedRequest;
  if (!auth.authenticatedUserId || !auth.authenticatedUserRole) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  return { userId: auth.authenticatedUserId.toString(), role: auth.authenticatedUserRole };
}

export async function createOrOpenConversationController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId, role } = requireUser(req);
    const data = await createOrOpenConversation(userId, role, req.body);
    res.status(200).json({ success: true, message: "Conversation ready.", data });
  } catch (error) {
    next(error);
  }
}

export async function listMyConversationsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId, role } = requireUser(req);
    const data = await listMyConversations(userId, role, req.query);
    res.json({ success: true, message: "Conversations retrieved.", data });
  } catch (error) {
    next(error);
  }
}

export async function getUnreadChatCountController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId, role } = requireUser(req);
    const unreadCount = await getUnreadChatCount(userId, role);
    res.json({ success: true, message: "Unread chat count retrieved.", data: { unreadCount } });
  } catch (error) {
    next(error);
  }
}

export async function getConversationMessagesController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId, role } = requireUser(req);
    const data = await getConversationMessages(userId, role, String(req.params.conversationId ?? ""), req.query);
    res.json({ success: true, message: "Messages retrieved.", data });
  } catch (error) {
    next(error);
  }
}

export async function sendChatMessageController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId, role } = requireUser(req);
    const file = (req as Request & { file?: { originalname: string; mimetype: string; size: number; buffer: Buffer } }).file;
    const data = await sendChatMessage(
      userId,
      role,
      String(req.params.conversationId ?? ""),
      req.body,
      file
    );
    res.status(data.duplicate ? 200 : 201).json({
      success: true,
      message: data.duplicate ? "Duplicate message ignored." : "Message sent.",
      data
    });
  } catch (error) {
    next(error);
  }
}

export async function markDeliveredController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId, role } = requireUser(req);
    const data = await markConversationReceipts(userId, role, String(req.params.conversationId ?? ""), "delivered");
    res.json({ success: true, message: "Messages marked delivered.", data });
  } catch (error) {
    next(error);
  }
}

export async function markReadController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId, role } = requireUser(req);
    const data = await markConversationReceipts(userId, role, String(req.params.conversationId ?? ""), "read");
    res.json({ success: true, message: "Messages marked read.", data });
  } catch (error) {
    next(error);
  }
}

export async function downloadChatAttachmentController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId, role } = requireUser(req);
    const result = await getConversationAttachmentForDownload(
      userId,
      role,
      String(req.params.conversationId ?? ""),
      String(req.params.messageId ?? "")
    );
    res.setHeader("Content-Type", result.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    const disposition = result.mimeType === "application/pdf" ? "attachment" : "inline";
    const safeName = (result.originalName || "attachment").replace(/[\r\n"\\;]/g, "_").replace(/[^\x20-\x7E]/g, "_");
    const encodedName = encodeURIComponent(result.originalName || "attachment");
    res.setHeader("Content-Disposition", `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodedName}`);
    res.send(result.buffer);
  } catch (error) {
    next(error);
  }
}

export async function reportChatController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId, role } = requireUser(req);
    const data = await reportChatConversationOrMessage(userId, role, req.body);
    res.status(201).json({ success: true, message: "Chat report submitted.", data });
  } catch (error) {
    next(error);
  }
}

export async function adminSupportInboxController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await adminListSupportInbox(userId, req.query);
    res.json({ success: true, message: "Support inbox retrieved.", data });
  } catch (error) {
    next(error);
  }
}

export async function adminUpdateSupportConversationController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await adminUpdateSupportConversation(
      userId,
      String(req.params.conversationId ?? ""),
      req.body
    );
    res.json({ success: true, message: "Support conversation updated.", data });
  } catch (error) {
    next(error);
  }
}

export async function adminListChatReportsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    requireUser(req);
    const data = await adminListChatReports(req.query);
    res.json({ success: true, message: "Chat reports retrieved.", data });
  } catch (error) {
    next(error);
  }
}

export async function adminModerateChatReportController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { userId } = requireUser(req);
    const data = await adminModerateChatReport(userId, String(req.params.reportId ?? ""), req.body);
    res.json({ success: true, message: "Chat report moderated.", data });
  } catch (error) {
    next(error);
  }
}

export async function adminChatDirectoryController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    requireUser(req);
    const data = await adminListChatDirectory(req.query);
    res.json({ success: true, message: "Active chat participants retrieved.", data });
  } catch (error) {
    next(error);
  }
}
