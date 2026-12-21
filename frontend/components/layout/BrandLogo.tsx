export function BrandLogo({
  alt = "",
  className = "",
  pulse = false,
  priority = false
}: {
  alt?: string;
  className?: string;
  pulse?: boolean;
  priority?: boolean;
}) {
  return (
    // Keep this small, local brand asset out of next/image's injected style attribute.
    <img
      src="/images/biteway-logo.webp"
      width={768}
      height={512}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      className={`brand-logo-image${pulse ? " brand-logo-image--loading" : ""}${className ? ` ${className}` : ""}`}
    />
  );
}
