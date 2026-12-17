import { randomBytes } from "node:crypto";
import { mkdir, readFile, realpath, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  documentExtension,
  safeDocumentOriginalName,
  validatePrivateDocumentMimeType,
  validatePrivateDocumentSignature
} from "./documentValidation";
import { resolvePrivateDocumentStorageRoot } from "./privateDocumentStorage";
import { RiderError } from "./riderErrors";

export const MAX_CHAT_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const ALLOWED_CHAT_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

function resolveChatAttachmentRoot(): string {
  return path.join(resolvePrivateDocumentStorageRoot(), "chat-attachments");
}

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
  const storageKey = `${attachmentId}${ext}`;
  const root = resolveChatAttachmentRoot();
  await mkdir(root, { recursive: true });
  const target = path.resolve(root, assertSafeKey(storageKey));
  if (!target.startsWith(`${root}${path.sep}`)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Invalid storage target.");
  }

  await writeFile(target, file.buffer, { flag: "wx", mode: 0o600 });

  return {
    attachmentId,
    storageKey,
    originalName: safeDocumentOriginalName(file.originalname),
    mimeType: file.mimetype as "image/jpeg" | "image/png" | "image/webp" | "application/pdf",
    size: file.buffer.length
  };
}

export async function readChatAttachment(storageKey: string): Promise<Buffer> {
  const root = await realpath(resolveChatAttachmentRoot()).catch(() => null);
  if (!root) throw new RiderError(404, "NOT_FOUND", "Chat attachment was not found.");
  const target = path.resolve(root, assertSafeKey(storageKey));
  if (!target.startsWith(`${root}${path.sep}`)) {
    throw new RiderError(404, "NOT_FOUND", "Chat attachment was not found.");
  }
  try {
    const real = await realpath(target);
    if (!real.startsWith(`${root}${path.sep}`)) {
      throw new RiderError(404, "NOT_FOUND", "Chat attachment was not found.");
    }
    return await readFile(real);
  } catch {
    throw new RiderError(404, "NOT_FOUND", "Chat attachment was not found.");
  }
}

export async function deleteChatAttachment(storageKey: string): Promise<void> {
  try {
    const root = resolveChatAttachmentRoot();
    const target = path.resolve(root, assertSafeKey(storageKey));
    if (target.startsWith(`${root}${path.sep}`)) {
      await unlink(target);
    }
  } catch {
    // Ignore cleanup errors
  }
}
