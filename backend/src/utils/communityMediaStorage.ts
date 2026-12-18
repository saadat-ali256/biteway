import path from "node:path";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { CommunityError } from "./communityErrors";
import {
  getObjectStorageProvider,
  ObjectStorageError,
  type ObjectStorageNamespace,
  type ObjectStorageProviderName
} from "./objectStorage";

export type CommunityAllowedMime = "image/jpeg" | "image/png" | "image/webp";

const NAMESPACE: ObjectStorageNamespace = "community-media";

const MIME_SIGNATURES: Record<CommunityAllowedMime, (bytes: Buffer) => boolean> = {
  "image/jpeg": (bytes) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  "image/png": (bytes) => bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  "image/webp": (bytes) => bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP"
};

export interface CommunityMediaStorageProvider {
  readonly providerName: ObjectStorageProviderName;
  putObject(key: string, data: Buffer, mimeType?: CommunityAllowedMime): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<boolean>;
  exists(key: string): Promise<boolean>;
  listKeys(): Promise<string[]>;
}

export function resolveCommunityMediaRoot(
  env: NodeJS.ProcessEnv = process.env,
  workingDirectory = process.cwd()
): string {
  const configured = env.COMMUNITY_MEDIA_STORAGE_ROOT?.trim() || env.PRIVATE_DOCUMENT_STORAGE_ROOT?.trim();
  const base = configured && path.isAbsolute(configured)
    ? configured
    : path.resolve(workingDirectory, "private");
  return path.resolve(base, "community-media");
}

function assertSafeStorageKey(key: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{4,180}\.(?:jpg|jpeg|png|webp)$/i.test(key)) {
    throw new CommunityError(404, "NOT_FOUND", "Media file was not found.");
  }
  return key;
}

export function getCommunityMediaStorage(): CommunityMediaStorageProvider {
  const configuredProvider = process.env.COMMUNITY_STORAGE_PROVIDER?.trim().toLowerCase();
  const configuredCommunityRoot = process.env.COMMUNITY_MEDIA_STORAGE_ROOT?.trim();
  let underlying;
  try {
    underlying = getObjectStorageProvider(process.env, process.cwd(), {
      preferredProvider: configuredProvider || undefined,
      localRootOverride: configuredCommunityRoot && path.isAbsolute(configuredCommunityRoot)
        ? configuredCommunityRoot
        : undefined
    });
  } catch (err) {
    if (err instanceof ObjectStorageError) {
      throw new CommunityError(503, "STORAGE_UNAVAILABLE", err.message);
    }
    throw new CommunityError(503, "STORAGE_UNAVAILABLE", "Community media storage is unavailable.");
  }

  return {
    providerName: underlying.providerName,
    async putObject(key, data, mimeType) {
      const safeKey = assertSafeStorageKey(key);
      try {
        await underlying.put(NAMESPACE, safeKey, data, {
          contentType: mimeType ?? mimeTypeFromStorageKey(safeKey)
        });
      } catch (err) {
        if (err instanceof ObjectStorageError && err.code === "INVALID_KEY") {
          throw new CommunityError(400, "VALIDATION_ERROR", "Invalid community media key.");
        }
        throw new CommunityError(503, "STORAGE_UNAVAILABLE", "Unable to store media file.");
      }
    },
    async getObject(key) {
      const safeKey = assertSafeStorageKey(key);
      try {
        return await underlying.get(NAMESPACE, safeKey);
      } catch (err) {
        if (err instanceof ObjectStorageError && (err.code === "OBJECT_NOT_FOUND" || err.code === "INVALID_KEY")) {
          throw new CommunityError(404, "NOT_FOUND", "Media file was not found.");
        }
        throw new CommunityError(503, "STORAGE_UNAVAILABLE", "Unable to load media file from storage.");
      }
    },
    async deleteObject(key) {
      const safeKey = assertSafeStorageKey(key);
      try {
        return await underlying.delete(NAMESPACE, safeKey);
      } catch {
        throw new CommunityError(503, "STORAGE_UNAVAILABLE", "Unable to remove media file from storage.");
      }
    },
    async exists(key) {
      const safeKey = assertSafeStorageKey(key);
      try {
        return await underlying.exists(NAMESPACE, safeKey);
      } catch {
        return false;
      }
    },
    async listKeys() {
      try {
        const entries = await underlying.list(NAMESPACE);
        return entries.filter((entry) => /\.(?:jpg|jpeg|png|webp)$/i.test(entry));
      } catch {
        return [];
      }
    }
  };
}

export function detectImageMimeFromMagicBytes(buffer: Buffer): CommunityAllowedMime | null {
  for (const mime of Object.keys(MIME_SIGNATURES) as CommunityAllowedMime[]) {
    if (MIME_SIGNATURES[mime](buffer)) return mime;
  }
  return null;
}

function extensionForMime(mime: CommunityAllowedMime): string {
  if (mime === "image/png") return ".png";
  if (mime === "image/webp") return ".webp";
  return ".jpg";
}

export function sanitizeImageOriginalName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120);
  return base || "community-image";
}

export interface ProcessAndStoreImageInput {
  buffer: Buffer;
  declaredMimeType?: string;
  originalName: string;
  kind: "AVATAR" | "COVER" | "POST";
  maxSizeBytes: number;
  allowedFormats: string[];
}

export interface StoredCommunityMediaResult {
  storageProvider: ObjectStorageProviderName;
  storageKey: string;
  thumbnailKey: string;
  originalName: string;
  mimeType: CommunityAllowedMime;
  sizeBytes: number;
  width: number;
  height: number;
}

export async function processAndStoreCommunityImage(
  input: ProcessAndStoreImageInput
): Promise<StoredCommunityMediaResult> {
  if (!input.buffer || input.buffer.length < 12) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Uploaded file is empty or invalid.", ["image"]);
  }
  if (input.buffer.length > input.maxSizeBytes) {
    const maxMb = (input.maxSizeBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "");
    throw new CommunityError(400, "VALIDATION_ERROR", `Image exceeds the maximum allowed size of ${maxMb} MB.`, ["image"]);
  }

  const detectedMime = detectImageMimeFromMagicBytes(input.buffer);
  if (!detectedMime) {
    throw new CommunityError(400, "VALIDATION_ERROR", "Unsupported or corrupted image file. Upload JPEG, PNG, or WebP.", ["image"]);
  }
  if (input.declaredMimeType && input.declaredMimeType !== detectedMime) {
    // Allow JPEG/JPG alias normalization, reject mismatched content
    if (!(input.declaredMimeType === "image/jpg" && detectedMime === "image/jpeg")) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Image file content does not match its declared format.", ["image"]);
    }
  }
  if (!input.allowedFormats.includes(detectedMime)) {
    throw new CommunityError(400, "VALIDATION_ERROR", `Image format ${detectedMime} is currently disabled by community settings.`, ["image"]);
  }

  // Decode & verify actual image structure with sharp, strip EXIF/metadata, and optimize
  let optimizedBuffer: Buffer;
  let thumbBuffer: Buffer;
  let width = 0;
  let height = 0;
  let outputMime: CommunityAllowedMime = detectedMime;

  try {
    const image = sharp(input.buffer, { failOn: "error", limitInputPixels: 40_000_000 }).rotate();
    const metadata = await image.metadata();
    if (!metadata.width || !metadata.height) {
      throw new CommunityError(400, "VALIDATION_ERROR", "Image dimensions could not be verified.", ["image"]);
    }

    const maxDim = input.kind === "AVATAR" ? 640 : input.kind === "COVER" ? 1600 : 1440;
    const resized = image.clone().resize({
      width: maxDim,
      height: maxDim,
      fit: "inside",
      withoutEnlargement: true
    });

    if (detectedMime === "image/png") {
      optimizedBuffer = await resized.png({ compressionLevel: 8, adaptiveFiltering: true }).toBuffer();
      outputMime = "image/png";
    } else if (detectedMime === "image/webp") {
      optimizedBuffer = await resized.webp({ quality: 82 }).toBuffer();
      outputMime = "image/webp";
    } else {
      optimizedBuffer = await resized.jpeg({ quality: 84, mozjpeg: true }).toBuffer();
      outputMime = "image/jpeg";
    }

    const optimizedMeta = await sharp(optimizedBuffer).metadata();
    width = optimizedMeta.width ?? metadata.width;
    height = optimizedMeta.height ?? metadata.height;

    const thumbDim = input.kind === "AVATAR" ? 192 : input.kind === "COVER" ? 600 : 480;
    const thumbPipeline = sharp(optimizedBuffer).resize({
      width: thumbDim,
      height: thumbDim,
      fit: "inside",
      withoutEnlargement: true
    });

    if (outputMime === "image/png") {
      thumbBuffer = await thumbPipeline.png({ compressionLevel: 8 }).toBuffer();
    } else if (outputMime === "image/webp") {
      thumbBuffer = await thumbPipeline.webp({ quality: 76 }).toBuffer();
    } else {
      thumbBuffer = await thumbPipeline.jpeg({ quality: 78, mozjpeg: true }).toBuffer();
    }
  } catch (err) {
    if (err instanceof CommunityError) throw err;
    throw new CommunityError(400, "VALIDATION_ERROR", "Invalid or unreadable image file.", ["image"]);
  }

  const id = randomBytes(16).toString("hex");
  const ext = extensionForMime(outputMime);
  const storageKey = `${id}${ext}`;
  const thumbnailKey = `${id}_thumb${ext}`;
  const storage = getCommunityMediaStorage();

  await storage.putObject(storageKey, optimizedBuffer, outputMime);
  try {
    await storage.putObject(thumbnailKey, thumbBuffer, outputMime);
  } catch (err) {
    await storage.deleteObject(storageKey).catch(() => undefined);
    throw err;
  }

  return {
    storageProvider: storage.providerName,
    storageKey,
    thumbnailKey,
    originalName: sanitizeImageOriginalName(input.originalName),
    mimeType: outputMime,
    sizeBytes: optimizedBuffer.length,
    width,
    height
  };
}

export function mimeTypeFromStorageKey(storageKey: string): CommunityAllowedMime {
  const lower = storageKey.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}
