import { randomBytes } from "node:crypto";
import {
  documentExtension,
  safeDocumentOriginalName,
  validatePrivateDocumentMimeType,
  validatePrivateDocumentSignature
} from "./documentValidation";
import { getObjectStorageProvider, ObjectStorageError, type ObjectStorageNamespace } from "./objectStorage";
import { RiderError } from "./riderErrors";

export const MAX_CHAT_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const ALLOWED_CHAT_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const NAMESPACE: ObjectStorageNamespace = "chat-attachments";

function assertSafeKey(key: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{4,180}\.(?:jpg|jpeg|png|webp|pdf)$/i.test(key)) {
    throw new RiderError(404, "NOT_FOUND", "Chat attachment was not found.");
  }
  return key;
}

export async function storeChatAttachment(file: {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}) {
  if (!file.buffer || file.buffer.length < 1 || file.size > MAX_CHAT_ATTACHMENT_BYTES || file.buffer.length > MAX_CHAT_ATTACHMENT_BYTES) {
    throw new RiderError(400, "VALIDATION_ERROR", "Attachment must be 1 byte to 5 MB.", ["attachment"]);
  }
  if (!ALLOWED_CHAT_MIMES.has(file.mimetype)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Only JPEG, PNG, WebP images and PDF files are supported.", ["attachment"]);
  }

  try {
    validatePrivateDocumentMimeType(file.mimetype);
    validatePrivateDocumentSignature(file.buffer, file.mimetype);
  } catch (err) {
    throw new RiderError(
      400,
      "VALIDATION_ERROR",
      err instanceof Error ? err.message : "Invalid attachment file signature.",
      ["attachment"]
    );
  }

  const attachmentId = randomBytes(16).toString("hex");
  const ext = documentExtension(file.mimetype);
  const storageKey = assertSafeKey(`${attachmentId}${ext}`);

  try {
    await getObjectStorageProvider().put(NAMESPACE, storageKey, file.buffer, {
      contentType: file.mimetype
    });
  } catch {
    throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Chat attachment storage is temporarily unavailable.");
  }

  return {
    attachmentId,
    storageKey,
    originalName: safeDocumentOriginalName(file.originalname),
    mimeType: file.mimetype as "image/jpeg" | "image/png" | "image/webp" | "application/pdf",
    size: file.buffer.length
  };
}

export async function readChatAttachment(storageKey: string): Promise<Buffer> {
  const safeKey = assertSafeKey(storageKey);
  try {
    return await getObjectStorageProvider().get(NAMESPACE, safeKey);
  } catch (error) {
    if (error instanceof ObjectStorageError && (error.code === "OBJECT_NOT_FOUND" || error.code === "INVALID_KEY")) {
      throw new RiderError(404, "NOT_FOUND", "Chat attachment was not found.");
    }
    throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Chat attachment storage is temporarily unavailable.");
  }
}

export async function deleteChatAttachment(storageKey: string): Promise<void> {
  try {
    const safeKey = assertSafeKey(storageKey);
    await getObjectStorageProvider().delete(NAMESPACE, safeKey);
  } catch {
    // Ignore cleanup errors
  }
}
