"use client";

import { useState, type ImgHTMLAttributes, type ReactNode } from "react";
import { apiAssetUrl } from "@/services/apiClient";

type AssetImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & {
  path?: string | null;
  fallback?: ReactNode;
};

export function AssetImage({ path, fallback = null, alt = "", ...rest }: AssetImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const resolvedSrc = path ? apiAssetUrl(path) : null;
  if (!resolvedSrc || failedSrc === resolvedSrc) {
    return <>{fallback}</>;
  }
  return (
    <img
      {...rest}
      src={resolvedSrc}
      alt={alt}
      onError={() => setFailedSrc(resolvedSrc)}
    />
  );
}
