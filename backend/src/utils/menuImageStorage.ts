import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { RiderError } from "./riderErrors";

const ROOT = path.resolve(process.cwd(), "private", "menu-images");
const MAX_BYTES = 15 * 1024 * 1024;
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
  await mkdir(ROOT, { recursive: true });
  await writeFile(path.join(ROOT, storagePath), bytes, { flag: "wx", mode: 0o600 });
  const originalName = path.basename(input.fileName).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120) || "menu-image";
  return { imageId, storagePath, originalName, mimeType, size: bytes.length, uploadedAt: new Date() };
}

export async function readMenuImage(storagePath: string, mimeType: string) {
  const resolved = path.resolve(ROOT, storagePath);
  if (!resolved.startsWith(`${ROOT}${path.sep}`) || !MIME_SIGNATURES[mimeType]) throw new Error("Invalid menu image reference.");
  const metadata = await stat(resolved);
  if (!metadata.isFile() || metadata.size > MAX_BYTES) throw new Error("Menu image is unavailable.");
  const buffer = await readFile(resolved);
  if (!MIME_SIGNATURES[mimeType](buffer)) throw new Error("Menu image content does not match its stored type.");
  return { buffer, mimeType, size: metadata.size };
}
