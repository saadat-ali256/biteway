import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://globaljob11.com").replace(/\/+$/, "");
  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/restaurants",
          "/deals",
          "/community",
          "/support",
          "/search",
          "/about",
          "/contact",
          "/privacy",
          "/terms",
          "/refund-policy",
          "/cancellation-policy",
          "/delivery-policy"
        ],
        disallow: [
          "/admin/",
          "/restaurant/",
          "/rider/",
          "/account",
          "/cart",
          "/checkout",
          "/orders/",
          "/notifications",
          "/chat",
          "/api/"
        ]
      }
    ],
    sitemap: `${siteUrl}/sitemap.xml`
  };
}
