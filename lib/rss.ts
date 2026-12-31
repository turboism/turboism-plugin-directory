import {
  normalizeCatalogLocale,
  resolveLocalizedPlugin,
  sortPluginsByPublishedDesc,
  type CatalogLocale,
  type PluginChannel,
  type PluginTrust,
} from "./directory-view.mjs";
import {
  resolvePluginPublicRoutePath,
  resolvePluginPublisherSlug,
} from "./submissions/slug-namespace.mjs";
import type { DirectoryListingEntry } from "./directory";

export const SITE_ORIGIN = "https://turboism.dev";
export const BASE_PATH = "/plugins";
export const BASE_URL = `${SITE_ORIGIN}${BASE_PATH}`;
export const DIRECTORY_RSS_PATH = `${BASE_PATH}/rss.xml`;
const SITE_NAME = "Turboism Plugin Directory";
const SITE_DESCRIPTION =
  "The curated public directory for Official and Reviewed Third-Party Turboism plugins.";

export const RSS_CONTENT_TYPE = "application/rss+xml; charset=utf-8";
export const RSS_CACHE_CONTROL = "public, s-maxage=300, stale-while-revalidate=600";
export const DEFAULT_RSS_MAX_ITEMS = 30;
export const MAX_RSS_SNAPSHOT_CACHE_ENTRIES = 24;

const MAX_FILTER_PARAM_LENGTH = 100;
const XML_ESCAPE_RE = /[&<>"'\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g;
const XML_CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g;

const XML_ENTITY_MAP: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

const RSS_LANGUAGE_MAP: Readonly<Record<CatalogLocale, string>> = {
  en: "en",
  "zh-Hans": "zh-CN",
  "zh-Hant": "zh-TW",
  ja: "ja",
  ko: "ko",
};

export type RssChannelFilter = "all" | PluginChannel;
export type RssTrustFilter = "all" | PluginTrust;

export interface BuildDirectoryRssOptions {
  lang?: unknown;
  channel?: unknown;
  category?: unknown;
  trust?: unknown;
  publisher?: unknown;
  limit?: number;
  fallbackLastBuildDate?: string | Date | null;
}

export interface NormalizedDirectoryRssFilters {
  readonly lang: CatalogLocale;
  readonly channel: RssChannelFilter;
  readonly category: string | null;
  readonly trust: RssTrustFilter;
  readonly publisher: string | null;
  readonly maxItems: number;
}

export interface CachedDirectoryRssPayload {
  readonly xml: string;
  readonly etag: string;
}

export interface CreateDirectoryRssResponseOptions {
  headOnly?: boolean;
  fallbackLastBuildDate?: string | Date | null;
  limit?: number;
}

/**
 * Strips illegal XML 1.0 control characters and escapes reserved XML entities in a single pass.
 */
export function escapeXml(value: string): string {
  return value.replace(XML_ESCAPE_RE, (char) => XML_ENTITY_MAP[char] ?? "");
}

function sanitizeFilterToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(XML_CONTROL_CHARS_RE, "").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_FILTER_PARAM_LENGTH);
}

export function normalizeRssChannelFilter(raw: unknown): RssChannelFilter {
  const token = sanitizeFilterToken(raw)?.toLowerCase();
  if (token === "stable" || token === "preview") {
    return token;
  }
  return "all";
}

export function normalizeRssTrustFilter(raw: unknown): RssTrustFilter {
  const token = sanitizeFilterToken(raw)?.toLowerCase();
  if (token === "official" || token === "reviewed-third-party") {
    return token;
  }
  return "all";
}

export function normalizeRssCategoryFilter(raw: unknown): string | null {
  const token = sanitizeFilterToken(raw)?.toLowerCase();
  if (!token || token === "all") return null;
  return token;
}

export function normalizeRssPublisherFilter(raw: unknown): string | null {
  const token = sanitizeFilterToken(raw);
  if (!token || token.toLowerCase() === "all") return null;
  return token;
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

export function normalizeDirectoryRssOptions(
  options: BuildDirectoryRssOptions = {},
): NormalizedDirectoryRssFilters {
  return {
    lang: normalizeCatalogLocale(typeof options.lang === "string" ? options.lang : undefined),
    channel: normalizeRssChannelFilter(options.channel),
    category: normalizeRssCategoryFilter(options.category),
    trust: normalizeRssTrustFilter(options.trust),
    publisher: normalizeRssPublisherFilter(options.publisher),
    maxItems: normalizeRssMaxItems(options.limit),
  };
}

function toRssLanguageTag(locale: CatalogLocale): string {
  return RSS_LANGUAGE_MAP[locale] ?? "en";
}

function resolveValidDateMs(input?: string | Date | null): number | null {
  if (input instanceof Date) {
    const ms = input.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof input === "string" && input.trim().length > 0) {
    const ms = Date.parse(input);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/**
 * Formats an ISO-8601 timestamp or Date as an RFC 822 UTC date string, safely falling back on invalid input.
 */
export function formatRssDate(
  isoDate?: string | Date | null,
  fallbackDate?: string | Date | null,
): string {
  const primaryMs = resolveValidDateMs(isoDate);
  if (primaryMs !== null) {
    return new Date(primaryMs).toUTCString();
  }
  const fallbackMs = resolveValidDateMs(fallbackDate);
  if (fallbackMs !== null) {
    return new Date(fallbackMs).toUTCString();
  }
  return new Date().toUTCString();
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

function buildFeedSelfUrl(filters: NormalizedDirectoryRssFilters): string {
  const params = new URLSearchParams();
  if (filters.lang !== "en") {
    params.set("lang", filters.lang);
  }
  if (filters.channel !== "all") {
    params.set("channel", filters.channel);
  }
  if (filters.category !== null) {
    params.set("category", filters.category);
  }
  if (filters.trust !== "all") {
    params.set("trust", filters.trust);
  }
  if (filters.publisher !== null) {
    params.set("publisher", filters.publisher);
  }
  const query = params.toString();
  const baseSelf = `${SITE_ORIGIN}${DIRECTORY_RSS_PATH}`;
  return query ? `${baseSelf}?${query}` : baseSelf;
}

function buildFeedHtmlLink(filters: NormalizedDirectoryRssFilters): string {
  if (
    filters.publisher !== null &&
    filters.category === null &&
    filters.channel === "all" &&
    filters.trust === "all"
  ) {
    return `${BASE_URL}/publishers/${encodeURIComponent(filters.publisher)}`;
  }
  return BASE_URL;
}

function buildFeedTitle(filters: NormalizedDirectoryRssFilters): string {
  const qualifiers: string[] = [];
  if (filters.publisher !== null) {
    qualifiers.push(`publisher: ${filters.publisher}`);
  }
  if (filters.category !== null) {
    qualifiers.push(`category: ${filters.category}`);
  }
  if (filters.trust !== "all") {
    qualifiers.push(filters.trust);
  }
  if (filters.channel !== "all") {
    qualifiers.push(filters.channel);
  }
  return qualifiers.length > 0 ? `${SITE_NAME} (${qualifiers.join(", ")})` : SITE_NAME;
}

function resolvePluginPublisherKey(plugin: DirectoryListingEntry): string {
  return (
    plugin.publisherSlug ??
    resolvePluginPublisherSlug(plugin, plugin.verifiedOwnerLogin) ??
    ""
  ).trim();
}

function resolvePluginCanonicalUrl(plugin: DirectoryListingEntry): string {
  const rawRoutePath =
    typeof plugin.routePath === "string" && plugin.routePath.trim().length > 0
      ? plugin.routePath.trim()
      : resolvePluginPublicRoutePath(plugin, plugin.verifiedOwnerLogin);
  const normalizedPath = rawRoutePath.startsWith("/") ? rawRoutePath : `/${rawRoutePath}`;
  return `${BASE_URL}${normalizedPath}`;
}

function buildItemDescription(plugin: DirectoryListingEntry, localizedSummary: string): string {
  const summary = localizedSummary.trim();
  const metaParts: string[] = [];
  if (typeof plugin.author === "string" && plugin.author.trim()) {
    metaParts.push(`Author: ${plugin.author.trim()}`);
  }
  if (typeof plugin.latestVersion === "string" && plugin.latestVersion.trim()) {
    const channelSuffix = plugin.channel ? ` (${plugin.channel})` : "";
    metaParts.push(`Version: v${plugin.latestVersion.trim()}${channelSuffix}`);
  }
  if (typeof plugin.category === "string" && plugin.category.trim()) {
    metaParts.push(`Category: ${plugin.category.trim()}`);
  }
  if (plugin.trust === "official") {
    metaParts.push("Trust: official");
  } else if (plugin.trust === "reviewed-third-party") {
    metaParts.push("Trust: reviewed-third-party");
  }
  if (summary && metaParts.length > 0) {
    return `${summary}\n\n${metaParts.join(" · ")}`;
  }
  return summary || metaParts.join(" · ");
}

function findNewestPublishedAt(plugins: readonly DirectoryListingEntry[]): string | null {
  let newestMs = -1;
  let newestIso: string | null = null;
  for (const plugin of plugins) {
    const ms = resolveValidDateMs(plugin.publishedAt);
    if (ms !== null && ms > newestMs) {
      newestMs = ms;
      newestIso = plugin.publishedAt;
    }
  }
  return newestIso;
}

function filterDirectoryPluginsForRss(
  plugins: readonly DirectoryListingEntry[],
  filters: NormalizedDirectoryRssFilters,
): DirectoryListingEntry[] {
  const normalizedPublisher = filters.publisher?.toLowerCase() ?? null;
  const matched = plugins.filter((plugin) => {
    if (filters.channel !== "all" && plugin.channel !== filters.channel) {
      return false;
    }
    if (filters.trust !== "all" && plugin.trust !== filters.trust) {
      return false;
    }
    if (
      filters.category !== null &&
      String(plugin.category ?? "")
        .trim()
        .toLowerCase() !== filters.category
    ) {
      return false;
    }
    if (
      normalizedPublisher !== null &&
      resolvePluginPublisherKey(plugin).toLowerCase() !== normalizedPublisher
    ) {
      return false;
    }
    return true;
  });

  return sortPluginsByPublishedDesc(matched).slice(0, filters.maxItems);
}

// Plain-data-only bounded LRU cache for serialized RSS payloads.
const rssSnapshotCache = new Map<string, CachedDirectoryRssPayload>();

/** Clears the in-memory RSS payload cache for isolated tests. */
export function resetDirectoryRssCacheForTest(): void {
  rssSnapshotCache.clear();
}

function computePluginsSignature(
  plugins: readonly DirectoryListingEntry[],
  lang: CatalogLocale,
): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  const mix = (str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      const code = str.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= code + ((i & 0xff) << 8);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    h1 ^= 0xff;
    h1 = Math.imul(h1, 0x01000193);
  };

  for (const plugin of plugins) {
    const localized = resolveLocalizedPlugin(plugin, lang);
    mix(
      [
        plugin.id,
        plugin.slug,
        plugin.routePath ?? "",
        resolvePluginPublisherKey(plugin),
        plugin.latestVersion,
        plugin.channel,
        plugin.trust,
        plugin.category,
        plugin.publishedAt ?? "",
        plugin.author ?? "",
        localized.name,
        localized.summary,
      ].join("\u0001"),
    );
  }

  h1 ^= h1 >>> 16;
  h2 ^= h2 >>> 16;
  return `${plugins.length}:${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function buildRssSnapshotKey(
  filters: NormalizedDirectoryRssFilters,
  selectedPlugins: readonly DirectoryListingEntry[],
  lastBuildDateKey: string,
): string {
  const sig = computePluginsSignature(selectedPlugins, filters.lang);
  return [
    filters.lang,
    filters.channel,
    filters.category ?? "",
    filters.trust,
    filters.publisher ?? "",
    String(filters.maxItems),
    lastBuildDateKey,
    sig,
  ].join("\0");
}

function serializeDirectoryRssXml(
  selectedPlugins: readonly DirectoryListingEntry[],
  filters: NormalizedDirectoryRssFilters,
  lastBuildDate: string,
): string {
  const feedTitle = buildFeedTitle(filters);
  const feedLink = buildFeedHtmlLink(filters);
  const selfUrl = buildFeedSelfUrl(filters);
  const languageTag = toRssLanguageTag(filters.lang);

  const itemsXml = selectedPlugins
    .map((plugin) => {
      const localized = resolveLocalizedPlugin(plugin, filters.lang);
      const versionSuffix = plugin.latestVersion?.trim() ? ` v${plugin.latestVersion.trim()}` : "";
      const itemTitle = `${localized.name}${versionSuffix}`;
      const itemLink = resolvePluginCanonicalUrl(plugin);
      const guid = plugin.latestVersion?.trim()
        ? `turboism-plugin:${plugin.id}@${plugin.latestVersion.trim()}`
        : `turboism-plugin:${plugin.id}`;
      const pubDate = formatRssDate(plugin.publishedAt, lastBuildDate);
      const description = buildItemDescription(plugin, localized.summary);

      const categories: string[] = [];
      if (typeof plugin.category === "string" && plugin.category.trim()) {
        categories.push(plugin.category.trim());
      }
      if (
        typeof plugin.channel === "string" &&
        plugin.channel.trim() &&
        !categories.includes(plugin.channel.trim())
      ) {
        categories.push(plugin.channel.trim());
      }

      const lines = [
        "    <item>",
        `      <title>${escapeXml(itemTitle)}</title>`,
        `      <link>${escapeXml(itemLink)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(guid)}</guid>`,
        `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
        ...categories.map((cat) => `      <category>${escapeXml(cat)}</category>`),
        `      <description>${escapeXml(description)}</description>`,
        "    </item>",
      ];
      return lines.join("\n");
    })
    .join("\n");

  const channelLines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(feedTitle)}</title>`,
    `    <link>${escapeXml(feedLink)}</link>`,
    `    <description>${escapeXml(SITE_DESCRIPTION)}</description>`,
    `    <language>${escapeXml(languageTag)}</language>`,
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
 * Returns a cached RSS 2.0 XML document and deterministic ETag for a plugin directory listing snapshot.
 */
export function getDirectoryRssPayload(
  plugins: readonly DirectoryListingEntry[],
  options: BuildDirectoryRssOptions = {},
): CachedDirectoryRssPayload {
  const filters = normalizeDirectoryRssOptions(options);
  const selectedPlugins = filterDirectoryPluginsForRss(plugins, filters);

  const primaryTimestamp =
    selectedPlugins[0]?.publishedAt ?? findNewestPublishedAt(plugins) ?? null;
  const validTimestampMs =
    resolveValidDateMs(primaryTimestamp) ?? resolveValidDateMs(options.fallbackLastBuildDate);
  const lastBuildDate =
    validTimestampMs !== null ? new Date(validTimestampMs).toUTCString() : new Date().toUTCString();

  // Only cache when lastBuildDate is deterministic (derived from snapshot data or explicit fallback).
  const snapshotKey =
    validTimestampMs !== null
      ? buildRssSnapshotKey(filters, selectedPlugins, String(validTimestampMs))
      : null;

  if (snapshotKey !== null) {
    const cached = rssSnapshotCache.get(snapshotKey);
    if (cached) {
      rssSnapshotCache.delete(snapshotKey);
      rssSnapshotCache.set(snapshotKey, cached);
      return cached;
    }
  }

  const xml = serializeDirectoryRssXml(selectedPlugins, filters, lastBuildDate);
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
 * Serializes visible directory plugins into a standards-compliant RSS 2.0 XML document.
 */
export function buildDirectoryRssXml(
  plugins: readonly DirectoryListingEntry[],
  options: BuildDirectoryRssOptions = {},
): string {
  return getDirectoryRssPayload(plugins, options).xml;
}

/**
 * Builds a 503 Service Unavailable response when the directory snapshot cannot be loaded.
 */
export function createDirectoryRssUnavailableResponse(headOnly = false): Response {
  return new Response(headOnly ? null : "Plugin directory feed is temporarily unavailable.", {
    status: 503,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Builds an HTTP Response for `/plugins/rss.xml` with ETag, Cache-Control, HEAD, and 304 support.
 */
export function createDirectoryRssResponse(
  request: Request,
  plugins: readonly DirectoryListingEntry[],
  options: CreateDirectoryRssResponseOptions = {},
): Response {
  const headOnly = options.headOnly === true || request.method.toUpperCase() === "HEAD";
  const { searchParams } = new URL(request.url);
  const { xml, etag } = getDirectoryRssPayload(plugins, {
    lang: searchParams.get("lang"),
    channel: searchParams.get("channel"),
    category: searchParams.get("category"),
    trust: searchParams.get("trust"),
    publisher: searchParams.get("publisher"),
    limit: options.limit,
    fallbackLastBuildDate: options.fallbackLastBuildDate,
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

  return new Response(headOnly ? null : xml, {
    status: 200,
    headers: {
      "Content-Type": RSS_CONTENT_TYPE,
      "Cache-Control": RSS_CACHE_CONTROL,
      ETag: etag,
    },
  });
}
