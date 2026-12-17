import Image from "next/image";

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
    <Image
      src="/images/biteway-logo.webp"
      width={768}
      height={512}
      sizes="180px"
      alt={alt}
      priority={priority}
      className={`brand-logo-image${pulse ? " brand-logo-image--loading" : ""}${className ? ` ${className}` : ""}`}
    />
  );
}
