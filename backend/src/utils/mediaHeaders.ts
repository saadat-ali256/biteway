import type { Response } from "express";

export function setPublicMediaHeaders(
  res: Response,
  options: {
    mimeType: string;
    size?: number;
    cacheControl: string;
  }
): void {
  res.setHeader("Content-Type", options.mimeType);
  if (typeof options.size === "number") {
    res.setHeader("Content-Length", String(options.size));
  }
  res.setHeader("Cache-Control", options.cacheControl);
  res.setHeader("X-Content-Type-Options", "nosniff");
  // Public catalog, menu, homepage, and community media must load inside the cross-origin frontend (e.g. Vercel -> Railway).
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
}
