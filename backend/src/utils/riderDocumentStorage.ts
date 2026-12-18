import { randomBytes } from "node:crypto";
import path from "node:path";
import { documentExtension, decodePrivateDocument, safeDocumentOriginalName, validatePrivateDocumentMimeType, validatePrivateDocumentSignature } from "./documentValidation";
import { getPrivateDocumentStorage, resolvePrivateDocumentStorageRoot, type PrivateDocumentNamespace, PrivateDocumentStorageError } from "./privateDocumentStorage";

export interface SafeRiderDocument {
  buffer: Buffer;
  mimeType: string;
  size: number;
  originalName: string;
}

const NAMESPACE: PrivateDocumentNamespace = "rider-documents";
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

export interface RiderDocumentInput {
  fileName: string;
  mimeType: string;
  base64: string;
}

export async function storeRiderDocument(
  kind: "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION" | "PROFILE_PHOTO" | "PROOF_OF_DELIVERY",
  input: RiderDocumentInput
): Promise<{ documentId: string; kind: typeof kind; storagePath: string; originalName: string; mimeType: string; size: number; uploadedAt: Date }> {
  validatePrivateDocumentMimeType(input.mimeType);
  if (input.fileName.length > 180) throw new Error("Document filename is too long.");
  const buffer = decodePrivateDocument(input.base64);
  validatePrivateDocumentSignature(buffer, input.mimeType);
  const documentId = randomBytes(16).toString("hex");
  const storagePath = `${documentId}${documentExtension(input.mimeType)}`;
  await getPrivateDocumentStorage().put(NAMESPACE, storagePath, buffer);
  return {
    documentId,
    kind,
    storagePath,
    originalName: safeDocumentOriginalName(input.fileName),
    mimeType: input.mimeType,
    size: buffer.length,
    uploadedAt: new Date()
  };
}

export function assertValidRiderDocumentKey(storagePath: string): string {
  if (!storagePath || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}\.(?:jpg|jpeg|png|webp|pdf)$/i.test(storagePath)) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  return storagePath;
}

export function resolvePrivateDocumentPath(storagePath: string): string {
  const safePath = assertValidRiderDocumentKey(storagePath);
  return path.join(resolvePrivateDocumentStorageRoot(), NAMESPACE, safePath);
}

export async function readSafeRiderDocument(
  storagePath: string,
  declaredMimeType: string,
  originalName: string
): Promise<SafeRiderDocument> {
  if (!ALLOWED_MIME_TYPES.has(declaredMimeType)) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  const safePath = assertValidRiderDocumentKey(storagePath);
  const buffer = await getPrivateDocumentStorage().get(NAMESPACE, safePath);
  if (buffer.length > MAX_DOCUMENT_BYTES) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  return { buffer, mimeType: declaredMimeType, size: buffer.length, originalName };
}
