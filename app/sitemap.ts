import type { MetadataRoute } from "next";
import { getDirectoryPlugins } from "@/lib/directory";
import { BASE_URL } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  const plugins = getDirectoryPlugins();
  const now = new Date();

  return [
    {
      url: BASE_URL,
      lastModified: now,
      changeFrequency: "daily",
      priority: 1.0,
    },
    {
      url: `${BASE_URL}/submit`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.6,
    },
    ...plugins.map((plugin) => ({
      url: `${BASE_URL}/${plugin.slug}`,
      lastModified: new Date(plugin.publishedAt),
      changeFrequency: "weekly" as const,
      priority: 0.8,
    })),
  ];
}
