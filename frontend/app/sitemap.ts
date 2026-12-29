import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://globaljob11.com").replace(/\/+$/, "");
  const routes: Array<{ path: string; changeFrequency: "daily" | "weekly" | "monthly"; priority: number }> = [
    { path: "/", changeFrequency: "daily", priority: 1.0 },
    { path: "/restaurants", changeFrequency: "daily", priority: 0.9 },
    { path: "/deals", changeFrequency: "daily", priority: 0.8 },
    { path: "/community", changeFrequency: "daily", priority: 0.7 },
    { path: "/search", changeFrequency: "daily", priority: 0.7 },
    { path: "/support", changeFrequency: "weekly", priority: 0.6 },
    { path: "/about", changeFrequency: "monthly", priority: 0.5 },
    { path: "/contact", changeFrequency: "monthly", priority: 0.5 },
    { path: "/privacy", changeFrequency: "monthly", priority: 0.4 },
    { path: "/terms", changeFrequency: "monthly", priority: 0.4 },
    { path: "/refund-policy", changeFrequency: "monthly", priority: 0.4 },
    { path: "/cancellation-policy", changeFrequency: "monthly", priority: 0.4 },
    { path: "/delivery-policy", changeFrequency: "monthly", priority: 0.4 }
  ];

  return routes.map((route) => ({
    url: `${siteUrl}${route.path}`,
    changeFrequency: route.changeFrequency,
    priority: route.priority
  }));
}
