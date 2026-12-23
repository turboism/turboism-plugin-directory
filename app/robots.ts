import type { MetadataRoute } from "next";
import { BASE_PATH, ROBOTS_DISALLOW_PATHS, SITEMAP_URL } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: `${BASE_PATH}/`,
      disallow: [...ROBOTS_DISALLOW_PATHS],
    },
    sitemap: SITEMAP_URL,
  };
}
