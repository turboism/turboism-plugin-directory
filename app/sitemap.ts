import type { MetadataRoute } from "next";
import { getDirectoryPlugins, getDirectoryPublishers } from "@/lib/directory";
import { BASE_URL } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  const plugins = getDirectoryPlugins();
  const publishers = getDirectoryPublishers();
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
    ...publishers.map((publisher) => ({
      url: `${BASE_URL}/publishers/${encodeURIComponent(publisher.slug)}`,
      lastModified: new Date(publisher.latestPublishedAt),
      changeFrequency: "weekly" as const,
      priority: 0.7,
    })),
    ...plugins.map((plugin) => ({
      url: `${BASE_URL}/${plugin.slug}`,
      lastModified: new Date(plugin.publishedAt),
      changeFrequency: "weekly" as const,
      priority: 0.8,
    })),
  ];
}
