import {
  normalizeCatalogLocale,
  resolveLocalizedPlugin,
  sortPluginsByPublishedDesc,
  type CatalogLocale,
  type PluginChannel,
  type PluginTrust,
} from "./directory-view.mjs";
import { resolvePluginPublicRoutePath } from "./submissions/slug-namespace.mjs";
import type { DirectoryListingEntry } from "./directory";

export const RSS_CONTENT_TYPE = "application/rss+xml; charset=utf-8";
export const RSS_CACHE_CONTROL = "public, s-maxage=300, stale-while-revalidate=600";
export const DEFAULT_RSS_MAX_ITEMS = 50;
export const MAX_RSS_SNAPSHOT_CACHE_ENTRIES = 24;

const SITE_ORIGIN = "https://turboism.dev";
const BASE_PATH = "/plugins";
const BASE_URL = `${SITE_ORIGIN}${BASE_PATH}`;
const DIRECTORY_RSS_PATH = `${BASE_PATH}/rss.xml`;

const XML_ESCAPE_RE = /[&<>"'\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g;

const XML_ENTITY_MAP: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

const RSS_FEED_COPY: Readonly<
  Record<
    CatalogLocale,
    {
      htmlLang: string;
      title: string;
      description: string;
      officialLabel: string;
      reviewedThirdPartyLabel: string;
      stableLabel: string;
      previewLabel: string;
    }
  >
> = {
  en: {
    htmlLang: "en",
    title: "Turboism Plugin Directory",
    description:
      "The curated public directory for Official and Reviewed Third-Party Turboism plugins.",
    officialLabel: "Official",
    reviewedThirdPartyLabel: "Reviewed Third-Party",
    stableLabel: "Stable",
    previewLabel: "Preview",
  },
  "zh-Hans": {
    htmlLang: "zh-CN",
    title: "Turboism 插件目录",
    description: "Turboism 官方与经审核第三方插件的精选公开目录。",
    officialLabel: "官方",
    reviewedThirdPartyLabel: "经审核第三方",
    stableLabel: "稳定版",
    previewLabel: "预览版",
  },
  "zh-Hant": {
    htmlLang: "zh-TW",
    title: "Turboism 外掛目錄",
    description: "Turboism 官方與經審核第三方外掛的精選公開目錄。",
    officialLabel: "官方",
    reviewedThirdPartyLabel: "經審核第三方",
    stableLabel: "穩定版",
    previewLabel: "預覽版",
  },
  ja: {
    htmlLang: "ja",
    title: "Turboism プラグインディレクトリ",
    description: "公式および審査済みサードパーティ製 Turboism プラグインの公開ディレクトリ。",
    officialLabel: "公式",
    reviewedThirdPartyLabel: "審査済みサードパーティ",
    stableLabel: "安定版",
    previewLabel: "プレビュー",
  },
  ko: {
    htmlLang: "ko",
    title: "Turboism 플러그인 디렉터리",
    description: "공식 및 검토된 서드파티 Turboism 플러그인의 공개 디렉터리입니다.",
    officialLabel: "공식",
    reviewedThirdPartyLabel: "검토된 서드파티",
    stableLabel: "안정판",
    previewLabel: "프리뷰",
  },
};

export type RssChannelFilter = "all" | PluginChannel;
export type RssTrustFilter = "all" | PluginTrust;

export type DirectoryRssEntry = DirectoryListingEntry & {
  hidden?: boolean;
};

export interface BuildDirectoryRssOptions {
  lang?: unknown;
  channel?: unknown;
  category?: unknown;
  trust?: unknown;
  publisher?: unknown;
  limit?: number;
  fallbackDate?: Date;
}

export interface NormalizedRssQuery {
  lang: CatalogLocale;
  channel: RssChannelFilter;
  category: string | null;
  trust: RssTrustFilter;
  publisher: string | null;
  maxItems: number;
}

export interface CachedDirectoryRssPayload {
  readonly xml: string;
  readonly etag: string;
}

/**
 * Strips illegal XML 1.0 control characters and escapes reserved XML entities in a single pass.
 */
export function escapeXml(value: string): string {
  return value.replace(XML_ESCAPE_RE, (char) => XML_ENTITY_MAP[char] ?? "");
}

function parseChannelFilter(value: unknown): RssChannelFilter {
  if (typeof value !== "string") return "all";
  const normalized = value.trim().toLowerCase();
  if (normalized === "stable" || normalized === "preview") {
    return normalized;
  }
  return "all";
}

function parseTrustFilter(value: unknown): RssTrustFilter {
  if (typeof value !== "string") return "all";
  const normalized = value.trim().toLowerCase();
  if (normalized === "official" || normalized === "reviewed-third-party") {
    return normalized;
  }
  return "all";
}

function parseOptionalFilterValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "all") return null;
  return trimmed;
}

function normalizeRssMaxItems(limit: unknown): number {
  if (limit === undefined || limit === null) {
    return DEFAULT_RSS_MAX_ITEMS;
  }
  const numeric = typeof limit === "number" ? limit : Number(limit);
  if (!Number.isFinite(numeric)) {
    return DEFAULT_RSS_MAX_ITEMS;
  }
  const truncated = Math.trunc(numeric);
  return truncated < 1 ? 1 : truncated;
}

export function normalizeDirectoryRssQuery(
  options: BuildDirectoryRssOptions = {},
): NormalizedRssQuery {
  return {
    lang: normalizeCatalogLocale(typeof options.lang === "string" ? options.lang : undefined),
    channel: parseChannelFilter(options.channel),
    category: parseOptionalFilterValue(options.category),
    trust: parseTrustFilter(options.trust),
    publisher: parseOptionalFilterValue(options.publisher),
    maxItems: normalizeRssMaxItems(options.limit),
  };
}

function formatRssDate(isoDate?: string | null, fallbackDate?: Date): string {
  const timestamp = typeof isoDate === "string" ? Date.parse(isoDate) : Number.NaN;
  const date = Number.isFinite(timestamp) ? new Date(timestamp) : (fallbackDate ?? new Date());
  return date.toUTCString();
}

function resolveCanonicalPluginUrl(plugin: DirectoryRssEntry): string {
  const rawRoute =
    typeof plugin.routePath === "string" && plugin.routePath.trim().length > 0
      ? plugin.routePath.trim()
      : resolvePluginPublicRoutePath(plugin, plugin.verifiedOwnerLogin);
  const normalizedPath = rawRoute.startsWith("/") ? rawRoute : `/${rawRoute}`;
  const encodedPath = normalizedPath
    .split("/")
    .map((segment) => {
      if (!segment) return "";
      try {
        return encodeURIComponent(decodeURIComponent(segment));
      } catch {
        return encodeURIComponent(segment);
      }
    })
    .join("/");
  return `${BASE_URL}${encodedPath}`;
}

function buildFeedSelfUrl(query: NormalizedRssQuery): string {
  const params = new URLSearchParams();
  if (query.lang !== "en") {
    params.set("lang", query.lang);
  }
  if (query.channel !== "all") {
    params.set("channel", query.channel);
  }
  if (query.category !== null) {
    params.set("category", query.category);
  }
  if (query.trust !== "all") {
    params.set("trust", query.trust);
  }
  if (query.publisher !== null) {
    params.set("publisher", query.publisher);
  }
  const serialized = params.toString();
  const baseSelfUrl = `${SITE_ORIGIN}${DIRECTORY_RSS_PATH}`;
  return serialized ? `${baseSelfUrl}?${serialized}` : baseSelfUrl;
}

function buildFeedLink(query: NormalizedRssQuery): string {
  if (query.publisher !== null) {
    return `${BASE_URL}/publishers/${encodeURIComponent(query.publisher)}`;
  }
  return BASE_URL;
}

function buildFeedTitle(query: NormalizedRssQuery): string {
  const copy = RSS_FEED_COPY[query.lang];
  const qualifiers: string[] = [];
  if (query.publisher !== null) {
    qualifiers.push(query.publisher);
  }
  if (query.trust !== "all") {
    qualifiers.push(query.trust === "official" ? copy.officialLabel : copy.reviewedThirdPartyLabel);
  }
  if (query.channel !== "all") {
    qualifiers.push(query.channel === "stable" ? copy.stableLabel : copy.previewLabel);
  }
  if (query.category !== null) {
    qualifiers.push(query.category);
  }
  return qualifiers.length > 0 ? `${copy.title} (${qualifiers.join(" · ")})` : copy.title;
}

function buildItemDescription(
  plugin: DirectoryRssEntry,
  localizedSummary: string,
  lang: CatalogLocale,
): string {
  const copy = RSS_FEED_COPY[lang];
  const trustLabel =
    plugin.trust === "official" ? copy.officialLabel : copy.reviewedThirdPartyLabel;
  const channelLabel = plugin.channel === "stable" ? copy.stableLabel : copy.previewLabel;
  const metadataParts = [
    plugin.latestVersion ? `v${plugin.latestVersion}` : null,
    plugin.author ? `by ${plugin.author}` : null,
    trustLabel,
    channelLabel,
    plugin.category || null,
  ].filter((part): part is string => Boolean(part && part.trim()));

  const summary = localizedSummary.trim();
  const parts: string[] = [];
  if (summary) {
    parts.push(summary);
  }
  if (metadataParts.length > 0) {
    parts.push(metadataParts.join(" · "));
  }
  return parts.join("\n\n");
}

function computeRssEtag(xml: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < xml.length; i += 1) {
    const code = xml.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i & 0xff) << 8);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  h1 ^= h1 >>> 16;
  h2 ^= h2 >>> 16;
  const hex1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const hex2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `"${hex1}${hex2}-${xml.length.toString(16)}"`;
}

function stripWeakPrefix(etag: string): string {
  return etag.startsWith("W/") ? etag.slice(2) : etag;
}

/**
 * Evaluates an HTTP If-None-Match header against an ETag using RFC 9110 weak comparison.
 */
export function matchesIfNoneMatch(ifNoneMatchHeader: string | null, etag: string): boolean {
  if (!ifNoneMatchHeader) {
    return false;
  }
  const trimmed = ifNoneMatchHeader.trim();
  if (!trimmed) {
    return false;
  }
  if (trimmed === "*") {
    return true;
  }
  const normalizedTarget = stripWeakPrefix(etag.trim());
  for (const rawCandidate of trimmed.split(",")) {
    const candidate = rawCandidate.trim();
    if (!candidate) {
      continue;
    }
    if (candidate === "*" || stripWeakPrefix(candidate) === normalizedTarget) {
      return true;
    }
  }
  return false;
}

function matchesQueryFilters(plugin: DirectoryRssEntry, query: NormalizedRssQuery): boolean {
  if (plugin.hidden === true) {
    return false;
  }
  if (query.channel !== "all" && plugin.channel !== query.channel) {
    return false;
  }
  if (query.trust !== "all" && plugin.trust !== query.trust) {
    return false;
  }
  if (
    query.category !== null &&
    (plugin.category ?? "").trim().toLowerCase() !== query.category.toLowerCase()
  ) {
    return false;
  }
  if (query.publisher !== null) {
    const targetPublisher = query.publisher.toLowerCase();
    const candidateSlugs = [plugin.publisherSlug, plugin.verifiedOwnerLogin]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .map((value) => value.trim().toLowerCase());
    if (!candidateSlugs.includes(targetPublisher)) {
      return false;
    }
  }
  return true;
}

// Plain-data-only bounded LRU cache for serialized RSS payloads.
const rssSnapshotCache = new Map<string, CachedDirectoryRssPayload>();

/** Clears the in-memory RSS snapshot cache (intended for unit tests). */
export function resetDirectoryRssCacheForTest(): void {
  rssSnapshotCache.clear();
}

function buildRssSnapshotKey(
  sortedVisiblePlugins: readonly DirectoryRssEntry[],
  query: NormalizedRssQuery,
  fallbackDate?: Date,
): string | null {
  if (sortedVisiblePlugins.length === 0 && !fallbackDate) {
    return null;
  }
  let sigHash1 = 0x811c9dc5;
  let sigHash2 = 0x9e3779b1;
  for (let i = 0; i < sortedVisiblePlugins.length; i += 1) {
    const plugin = sortedVisiblePlugins[i];
    const token = `${plugin.id}\u0001${plugin.latestVersion ?? ""}\u0001${plugin.publishedAt ?? ""}\u0001${plugin.routePath ?? plugin.slug ?? ""}\u0001${plugin.publisherSlug ?? ""}\u0001${plugin.name ?? ""}\u0001${plugin.summary ?? ""}\u0001${plugin.category ?? ""}\u0001${plugin.channel ?? ""}\u0001${plugin.trust ?? ""}`;
    for (let j = 0; j < token.length; j += 1) {
      const code = token.charCodeAt(j);
      sigHash1 ^= code;
      sigHash1 = Math.imul(sigHash1, 0x01000193);
      sigHash2 ^= code + (((i + j) & 0xff) << 8);
      sigHash2 = Math.imul(sigHash2, 0x85ebca6b);
    }
  }
  const digest = `${(sigHash1 >>> 0).toString(16).padStart(8, "0")}${(sigHash2 >>> 0).toString(16).padStart(8, "0")}`;
  const fallbackKey = fallbackDate ? String(fallbackDate.getTime()) : "";
  return [
    query.lang,
    query.channel,
    query.category ?? "",
    query.trust,
    query.publisher ?? "",
    String(query.maxItems),
    String(sortedVisiblePlugins.length),
    digest,
    fallbackKey,
  ].join("\0");
}

function serializeDirectoryRssXml(
  sortedVisiblePlugins: readonly DirectoryRssEntry[],
  query: NormalizedRssQuery,
  fallbackDate?: Date,
): string {
  const copy = RSS_FEED_COPY[query.lang];
  const matchedPlugins = sortedVisiblePlugins
    .filter((plugin) => matchesQueryFilters(plugin, query))
    .slice(0, query.maxItems);

  const feedTitle = buildFeedTitle(query);
  const feedLink = buildFeedLink(query);
  const selfUrl = buildFeedSelfUrl(query);
  const newestKnownIso =
    matchedPlugins[0]?.publishedAt ?? sortedVisiblePlugins[0]?.publishedAt ?? null;
  const lastBuildDate = formatRssDate(newestKnownIso, fallbackDate);

  const itemsXml = matchedPlugins
    .map((plugin) => {
      const localized = resolveLocalizedPlugin(plugin, query.lang);
      const itemTitle = plugin.latestVersion
        ? `${localized.name} v${plugin.latestVersion}`
        : localized.name;
      const itemLink = resolveCanonicalPluginUrl(plugin);
      const guid = plugin.latestVersion
        ? `turboism-plugin:${plugin.id}@${plugin.latestVersion}`
        : `turboism-plugin:${plugin.id}`;
      const pubDate = formatRssDate(plugin.publishedAt, fallbackDate);
      const description = buildItemDescription(plugin, localized.summary, query.lang);
      const categories = [...new Set([plugin.category, plugin.channel, plugin.trust])].filter(
        (category): category is string =>
          typeof category === "string" && category.trim().length > 0,
      );

      return [
        "    <item>",
        `      <title>${escapeXml(itemTitle)}</title>`,
        `      <link>${escapeXml(itemLink)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(guid)}</guid>`,
        `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
        ...categories.map((category) => `      <category>${escapeXml(category)}</category>`),
        `      <description>${escapeXml(description)}</description>`,
        "    </item>",
      ].join("\n");
    })
    .join("\n");

  const channelLines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(feedTitle)}</title>`,
    `    <link>${escapeXml(feedLink)}</link>`,
    `    <description>${escapeXml(copy.description)}</description>`,
    `    <language>${escapeXml(copy.htmlLang)}</language>`,
    `    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml" />`,
  ];

  if (itemsXml) {
    channelLines.push(itemsXml);
  }

  channelLines.push("  </channel>", "</rss>");
  return `${channelLines.join("\n")}\n`;
}

/**
 * Returns a cached RSS 2.0 XML document and deterministic ETag for a plugin listing snapshot.
 */
export function getDirectoryRssPayload(
  plugins: readonly DirectoryRssEntry[],
  options: BuildDirectoryRssOptions = {},
): CachedDirectoryRssPayload {
  const query = normalizeDirectoryRssQuery(options);
  const visiblePlugins = Array.isArray(plugins)
    ? plugins.filter((plugin) => plugin && plugin.hidden !== true)
    : [];
  const sortedVisiblePlugins = sortPluginsByPublishedDesc(visiblePlugins);

  const snapshotKey = buildRssSnapshotKey(sortedVisiblePlugins, query, options.fallbackDate);
  if (snapshotKey !== null) {
    const cached = rssSnapshotCache.get(snapshotKey);
    if (cached) {
      rssSnapshotCache.delete(snapshotKey);
      rssSnapshotCache.set(snapshotKey, cached);
      return cached;
    }
  }

  const xml = serializeDirectoryRssXml(sortedVisiblePlugins, query, options.fallbackDate);
  const payload: CachedDirectoryRssPayload = {
    xml,
    etag: computeRssEtag(xml),
  };

  if (snapshotKey !== null) {
    if (rssSnapshotCache.has(snapshotKey)) {
      rssSnapshotCache.delete(snapshotKey);
    } else if (rssSnapshotCache.size >= MAX_RSS_SNAPSHOT_CACHE_ENTRIES) {
      const oldestKey = rssSnapshotCache.keys().next().value;
      if (oldestKey !== undefined) {
        rssSnapshotCache.delete(oldestKey);
      }
    }
    rssSnapshotCache.set(snapshotKey, payload);
  }

  return payload;
}

/**
 * Serializes plugin directory entries into a standards-compliant RSS 2.0 XML document.
 */
export function buildDirectoryRssXml(
  plugins: readonly DirectoryRssEntry[],
  options: BuildDirectoryRssOptions = {},
): string {
  return getDirectoryRssPayload(plugins, options).xml;
}

/**
 * Returns a 503 Service Unavailable response when the directory snapshot cannot be loaded.
 */
export function createRssUnavailableResponse(headOnly = false): Response {
  return new Response(headOnly ? null : "Plugin directory feed is temporarily unavailable.", {
    status: 503,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export interface CreateDirectoryRssResponseOptions {
  headOnly?: boolean;
  limit?: number;
  fallbackDate?: Date;
}

/**
 * Builds an HTTP Response for `/plugins/rss.xml` with ETag, Cache-Control, HEAD, and 304 support.
 */
export function createDirectoryRssResponse(
  request: Request,
  plugins: readonly DirectoryRssEntry[],
  options: CreateDirectoryRssResponseOptions = {},
): Response {
  const { searchParams } = new URL(request.url);
  const { xml, etag } = getDirectoryRssPayload(plugins, {
    lang: searchParams.get("lang"),
    channel: searchParams.get("channel"),
    category: searchParams.get("category"),
    trust: searchParams.get("trust"),
    publisher: searchParams.get("publisher"),
    limit: options.limit,
    fallbackDate: options.fallbackDate,
  });

  if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
    return new Response(null, {
      status: 304,
      headers: {
        "Cache-Control": RSS_CACHE_CONTROL,
        ETag: etag,
      },
    });
  }

  return new Response(options.headOnly ? null : xml, {
    status: 200,
    headers: {
      "Content-Type": RSS_CONTENT_TYPE,
      "Cache-Control": RSS_CACHE_CONTROL,
      ETag: etag,
    },
  });
}
