const MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

export class DocumentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumentValidationError";
  }
}

export function decodePrivateDocument(base64: string): Buffer {
  const maxBytes = 10 * 1024 * 1024;
  const maxBase64Length = Math.ceil(maxBytes / 3) * 4;
  if (
    base64.length === 0 ||
    base64.length > maxBase64Length ||
    base64.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)
  ) {
    throw new DocumentValidationError("Document data is invalid.");
  }

  const data = Buffer.from(base64, "base64");
  if (data.length < 1 || data.length > maxBytes || data.toString("base64") !== base64) {
    throw new DocumentValidationError("Document must be 1–10 MB and contain valid base64 data.");
  }
  return data;
}

export function validatePrivateDocumentMimeType(mimeType: string): void {
  if (!MIME_TYPES.has(mimeType)) {
    throw new DocumentValidationError("Document type is not supported.");
  }
}

export function validatePrivateDocumentSignature(data: Buffer, mimeType: string): void {
  const valid = mimeType === "image/jpeg"
    ? data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
    : mimeType === "image/png"
      ? data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : mimeType === "image/webp"
        ? data.length >= 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP"
        : mimeType === "application/pdf"
          ? data.length >= 5 && data.toString("ascii", 0, 5) === "%PDF-"
          : false;
  if (!valid) throw new DocumentValidationError("Document content does not match its declared type.");
}

export function safeDocumentOriginalName(fileName: string): string {
  const basename = pathBasename(fileName);
  return basename.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120) || "document";
}

function pathBasename(fileName: string): string {
  return fileName.split(/[\\/]/).pop() ?? "";
}

export function documentExtension(mimeType: string): string {
  return mimeType === "application/pdf" ? ".pdf"
    : mimeType === "image/png" ? ".png"
      : mimeType === "image/webp" ? ".webp" : ".jpg";
}
