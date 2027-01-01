import type { Metadata } from "next";

export const SITE_ORIGIN = "https://turboism.dev";
export const BASE_PATH = "/plugins";
export const BASE_URL = `${SITE_ORIGIN}${BASE_PATH}`;
export const SITEMAP_URL = `${BASE_URL}/sitemap.xml`;
export const DIRECTORY_RSS_PATH = `${BASE_PATH}/rss.xml`;
export const SITE_NAME = "Turboism Plugin Directory";
export const SHORT_SITE_NAME = "Turboism Plugins";
export const TITLE_TEMPLATE = `%s · ${SHORT_SITE_NAME}`;
export const SITE_DESCRIPTION =
  "The curated public directory for Official and Reviewed Third-Party Turboism plugins.";

export const DIRECTORY_RSS_ALTERNATES: NonNullable<NonNullable<Metadata["alternates"]>["types"]> = {
  "application/rss+xml": [
    {
      url: DIRECTORY_RSS_PATH,
      title: `${SITE_NAME} RSS Feed`,
    },
  ],
};

/** Builds RSS autodiscovery alternates for a publisher profile page, including both the publisher feed and the full directory feed. */
export function buildPublisherRssAlternates(
  publisherSlug: string,
  displayName: string,
): NonNullable<NonNullable<Metadata["alternates"]>["types"]> {
  const normalizedSlug = publisherSlug.trim();
  const normalizedName = displayName.trim() || normalizedSlug;
  if (!normalizedSlug) {
    return DIRECTORY_RSS_ALTERNATES;
  }
  return {
    "application/rss+xml": [
      {
        url: `${DIRECTORY_RSS_PATH}?publisher=${encodeURIComponent(normalizedSlug)}`,
        title: `${normalizedName} · ${SITE_NAME} RSS Feed`,
      },
      {
        url: DIRECTORY_RSS_PATH,
        title: `${SITE_NAME} RSS Feed`,
      },
    ],
  };
}

export const SITE_KEYWORDS = [
  "Turboism plugins",
  "Live2D Cubism plugins",
  "Cubism Editor extensions",
  "Turboism Plugin Directory",
] as const;

export const ROBOTS_DISALLOW_PATHS = [`${BASE_PATH}/dashboard`, `${BASE_PATH}/api/`] as const;

export const DEFAULT_ROBOTS: Metadata["robots"] = {
  index: true,
  follow: true,
  googleBot: {
    index: true,
    follow: true,
    "max-image-preview": "large",
    "max-snippet": -1,
    "max-video-preview": -1,
  },
};

export const NOINDEX_ROBOTS: Metadata["robots"] = {
  index: false,
  follow: false,
};

const JSON_LD_ESCAPE_MAP: Record<string, string> = {
  "<": "\\u003c",
  ">": "\\u003e",
  "&": "\\u0026",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

/**
 * Serializes a JSON-LD payload safely for embedding inside a
 * `<script type="application/ld+json">` tag.
 */
export function serializeJsonLd(data: unknown): string {
  const json = JSON.stringify(data);
  if (json === undefined) {
    return "null";
  }
  return json.replace(/[<>&\u2028\u2029]/g, (char) => JSON_LD_ESCAPE_MAP[char]);
}

/** Builds CollectionPage JSON-LD for the curated plugin directory. */
export function buildDirectoryJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: SITE_NAME,
    description: SITE_DESCRIPTION,
    url: BASE_URL,
    isPartOf: {
      "@type": "WebSite",
      name: "Turboism",
      url: SITE_ORIGIN,
    },
    inLanguage: ["en", "zh-CN"],
  };
}

export interface PluginJsonLdInput {
  name: string;
  summary: string;
  canonicalPath: string;
  recommendedVersion?: string;
  image?: string;
  screenshots?: string[];
}

/** Builds SoftwareApplication JSON-LD for an individual plugin detail page. */
export function buildPluginJsonLd(plugin: PluginJsonLdInput) {
  const screenshots = Array.isArray(plugin.screenshots)
    ? plugin.screenshots.filter((url) => typeof url === "string" && url.length > 0)
    : [];
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: plugin.name,
    description: plugin.summary,
    url: `${SITE_ORIGIN}${plugin.canonicalPath}`,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Windows, macOS",
    ...(plugin.recommendedVersion ? { softwareVersion: plugin.recommendedVersion } : {}),
    ...(plugin.image ? { image: plugin.image } : {}),
    ...(screenshots.length > 0 ? { screenshot: screenshots } : {}),
    isPartOf: {
      "@type": "CollectionPage",
      name: SITE_NAME,
      url: BASE_URL,
    },
  };
}

export interface PublisherJsonLdInput {
  displayName: string;
  description: string;
  canonicalPath: string;
  kind: "official" | "verified-creator";
  githubUrl: string;
  verifiedOwnerLogin?: string | null;
  aliases?: readonly string[];
}

/** Builds ProfilePage JSON-LD (with Organization or Person mainEntity) for a publisher profile page. */
export function buildPublisherJsonLd(publisher: PublisherJsonLdInput) {
  const url = `${SITE_ORIGIN}${publisher.canonicalPath}`;
  const alternateNames = [
    ...(publisher.verifiedOwnerLogin ? [`@${publisher.verifiedOwnerLogin}`] : []),
    ...(Array.isArray(publisher.aliases)
      ? publisher.aliases.filter((alias) => typeof alias === "string" && alias.trim().length > 0)
      : []),
  ];
  const uniqueAlternateNames = [...new Set(alternateNames)];

  return {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    name: publisher.displayName,
    description: publisher.description,
    url,
    mainEntity: {
      "@type": publisher.kind === "official" ? "Organization" : "Person",
      name: publisher.displayName,
      url,
      sameAs: [publisher.githubUrl],
      ...(uniqueAlternateNames.length > 0 ? { alternateName: uniqueAlternateNames } : {}),
    },
    isPartOf: {
      "@type": "CollectionPage",
      name: SITE_NAME,
      url: BASE_URL,
    },
    inLanguage: ["en", "zh-CN"],
  };
}
