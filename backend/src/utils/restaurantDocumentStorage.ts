import { randomBytes } from "node:crypto";
import path from "node:path";
import { documentExtension, decodePrivateDocument, safeDocumentOriginalName, validatePrivateDocumentMimeType, validatePrivateDocumentSignature } from "./documentValidation";
import { getPrivateDocumentStorage, resolvePrivateDocumentStorageRoot, type PrivateDocumentNamespace, PrivateDocumentStorageError } from "./privateDocumentStorage";
import { RiderError } from "./riderErrors";

const NAMESPACE: PrivateDocumentNamespace = "restaurant-documents";
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

export interface RestaurantDocumentInput {
  fileName: string;
  mimeType: string;
  base64: string;
}

export interface StoredRestaurantDocument {
  documentId: string;
  kind: "LOGO" | "COVER" | "BUSINESS_REGISTRATION" | "OWNER_IDENTITY" | "ADDITIONAL";
  storagePath: string;
  originalName: string;
  mimeType: string;
  size: number;
  uploadedAt: Date;
}

export async function storeRestaurantDocument(
  kind: StoredRestaurantDocument["kind"],
  input: RestaurantDocumentInput
): Promise<StoredRestaurantDocument> {
  try {
    validatePrivateDocumentMimeType(input.mimeType);
    if (input.fileName.length > 180) throw new Error("Document filename is too long.");
    const bytes = decodePrivateDocument(input.base64);
    validatePrivateDocumentSignature(bytes, input.mimeType);
    const documentId = randomBytes(16).toString("hex");
    const storagePath = `${documentId}${documentExtension(input.mimeType)}`;
    await getPrivateDocumentStorage().put(NAMESPACE, storagePath, bytes);
    return {
      documentId,
      kind,
      storagePath,
      originalName: safeDocumentOriginalName(input.fileName),
      mimeType: input.mimeType,
      size: bytes.length,
      uploadedAt: new Date()
    };
  } catch (error) {
    if (error instanceof PrivateDocumentStorageError) throw error;
    throw new RiderError(400, "VALIDATION_ERROR", error instanceof Error ? error.message : "Document data is invalid.", ["document"]);
  }
}

export function assertValidRestaurantDocumentKey(storagePath: string): string {
  if (!storagePath || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}\.(?:jpg|jpeg|png|webp|pdf)$/i.test(storagePath)) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  return storagePath;
}

export function resolveRestaurantDocumentPath(storagePath: string): string {
  const safePath = assertValidRestaurantDocumentKey(storagePath);
  return path.join(resolvePrivateDocumentStorageRoot(), NAMESPACE, safePath);
}

export async function readRestaurantDocument(
  storagePath: string,
  mimeType: string,
  originalName: string
): Promise<{ buffer: Buffer; mimeType: string; size: number; originalName: string }> {
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  const safePath = assertValidRestaurantDocumentKey(storagePath);
  const buffer = await getPrivateDocumentStorage().get(NAMESPACE, safePath);
  if (buffer.length > MAX_DOCUMENT_BYTES) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  return { buffer, mimeType, size: buffer.length, originalName };
}
