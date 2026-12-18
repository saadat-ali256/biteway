import { readFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { getObjectStorageProvider, ObjectStorageError, type ObjectStorageNamespace } from "./objectStorage";
import { RiderError } from "./riderErrors";

const NAMESPACE: ObjectStorageNamespace = "menu-images";
const LEGACY_LOCAL_ROOT = path.resolve(process.cwd(), "private", "menu-images");
const MAX_BYTES = 15 * 1024 * 1024;
const SAFE_MENU_IMAGE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}\.(?:jpg|jpeg|png|webp)$/i;

const MIME_SIGNATURES: Record<string, (bytes: Buffer) => boolean> = {
  "image/jpeg": (bytes) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  "image/png": (bytes) => bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  "image/webp": (bytes) => bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP"
};

function normalizeMimeType(mimeType: string): string {
  const normalized = mimeType.trim().toLowerCase();
  if (normalized === "image/x-png") return "image/png";
  if (normalized === "image/jpg" || normalized === "image/pjpeg") return "image/jpeg";
  return normalized;
}

export interface MenuImageInput {
  fileName: string;
  mimeType: string;
  base64: string;
}

export async function storeMenuImage(input: MenuImageInput) {
  const mimeType = normalizeMimeType(input.mimeType);
  const signature = MIME_SIGNATURES[mimeType];
  if (!signature) throw new RiderError(400, "VALIDATION_ERROR", "Menu image must be JPEG, PNG, or WebP.", ["image"]);

  const cleanBase64 = input.base64.includes(",") ? input.base64.slice(input.base64.indexOf(",") + 1) : input.base64;
  const bytes = Buffer.from(cleanBase64, "base64");
  if (bytes.length < 1 || bytes.length > MAX_BYTES || !signature(bytes)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Menu image is invalid or exceeds 15 MB.", ["image"]);
  }

  const imageId = randomBytes(16).toString("hex");
  const extension = mimeType === "image/png" ? ".png" : mimeType === "image/webp" ? ".webp" : ".jpg";
  const storagePath = `${imageId}${extension}`;
  try {
    await getObjectStorageProvider().put(NAMESPACE, storagePath, bytes, { contentType: mimeType });
  } catch (error) {
    if (error instanceof RiderError) throw error;
    throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Menu image storage is temporarily unavailable.");
  }
  const originalName = path.basename(input.fileName).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120) || "menu-image";
  return { imageId, storagePath, originalName, mimeType, size: bytes.length, uploadedAt: new Date() };
}

export async function readMenuImage(storagePath: string, mimeType: string) {
  const normalizedMime = normalizeMimeType(mimeType);
  if (!storagePath || !SAFE_MENU_IMAGE_KEY.test(storagePath) || !MIME_SIGNATURES[normalizedMime]) {
    throw new RiderError(404, "NOT_FOUND", "Menu image was not found.");
  }

  let buffer: Buffer | undefined;
  const storage = getObjectStorageProvider();
  try {
    buffer = await storage.get(NAMESPACE, storagePath);
  } catch (error) {
    if (error instanceof ObjectStorageError && (error.code === "OBJECT_NOT_FOUND" || error.code === "INVALID_KEY")) {
      if (storage.providerName === "local" && process.env.NODE_ENV !== "production") {
        const legacyPath = path.resolve(LEGACY_LOCAL_ROOT, storagePath);
        if (legacyPath.startsWith(`${LEGACY_LOCAL_ROOT}${path.sep}`)) {
          buffer = await readFile(legacyPath).catch(() => undefined);
        }
      }
      if (!buffer) {
        throw new RiderError(404, "NOT_FOUND", "Menu image was not found.");
      }
    } else {
      throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Menu image storage is temporarily unavailable.");
    }
  }

  if (buffer.length < 1 || buffer.length > MAX_BYTES || !MIME_SIGNATURES[normalizedMime](buffer)) {
    throw new RiderError(404, "NOT_FOUND", "Menu image was not found.");
  }
  return { buffer, mimeType: normalizedMime, size: buffer.length };
}

export async function deleteMenuImage(storagePath: string): Promise<boolean> {
  if (!storagePath || !SAFE_MENU_IMAGE_KEY.test(storagePath)) return false;
  try {
    return await getObjectStorageProvider().delete(NAMESPACE, storagePath);
  } catch {
    return false;
  }
}
