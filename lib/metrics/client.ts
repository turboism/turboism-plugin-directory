import { withBasePath } from "@/lib/base-path.mjs";

export interface PluginMetricCounts {
  downloads: number;
  likes: number;
  ratingCount?: number;
  ratingSum?: number;
  ratingAverage?: number | null;
}

export interface PluginMetricsResponse {
  metrics: Record<string, PluginMetricCounts>;
  likedIds: string[];
}

const THOUSAND_THRESHOLD = 1_000;
const MILLION_THRESHOLD = 1_000_000;
const COMPACT_DECIMALS = 1;
const METRICS_ENDPOINT = "/api/v2/metrics";
const DOWNLOAD_ENDPOINT = "/api/v2/metrics/download";
const LIKE_ENDPOINT = "/api/v2/metrics/like";
const LIKE_IDENTITY_STORAGE_KEY = "turboism.metrics.hasLikeIdentity";
const CLIENT_IDENTITY_COOKIE_NAMES = ["tb_visitor_id", "turboism_plugin_session"] as const;
export const CLIENT_LIKE_IDENTITY_CHANGED_EVENT = "turboism:like-identity-changed";

/** Reports whether the current browser has a known visitor or session like identity. */
export function hasClientLikeIdentity(): boolean {
  if (typeof window !== "undefined") {
    try {
      if (window.localStorage.getItem(LIKE_IDENTITY_STORAGE_KEY) === "1") {
        return true;
      }
    } catch {
      // Ignore storage access errors in restricted browsing contexts.
    }
  }
  if (typeof document !== "undefined" && typeof document.cookie === "string") {
    for (const cookieName of CLIENT_IDENTITY_COOKIE_NAMES) {
      if (document.cookie.includes(`${cookieName}=`)) {
        return true;
      }
    }
  }
  return false;
}

/** Marks the current browser as having a visitor like identity for subsequent page mounts. */
export function markClientLikeIdentity(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LIKE_IDENTITY_STORAGE_KEY, "1");
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
  window.dispatchEvent(new CustomEvent(CLIENT_LIKE_IDENTITY_CHANGED_EVENT));
}

/** Formats a non-negative metric counter concisely (for example 42, 1.2k, 3.4M). */
export function formatMetricCount(value: number): string {
  const safe = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  if (safe >= MILLION_THRESHOLD) {
    return `${(safe / MILLION_THRESHOLD).toFixed(COMPACT_DECIMALS).replace(/\.0$/, "")}M`;
  }
  if (safe >= THOUSAND_THRESHOLD) {
    return `${(safe / THOUSAND_THRESHOLD).toFixed(COMPACT_DECIMALS).replace(/\.0$/, "")}k`;
  }
  return String(safe);
}

/** Formats an average 1-5 star rating to one decimal place (for example 4.8). */
export function formatRatingAverage(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return "0.0";
  }
  return value.toFixed(1);
}

/** Fetches live aggregate plugin counts and caller-liked plugin IDs. */
export async function fetchPluginMetrics(
  signal?: AbortSignal,
  options?: { pluginId?: string },
): Promise<PluginMetricsResponse> {
  const trimmedPluginId = options?.pluginId?.trim();
  const endpoint = trimmedPluginId
    ? `${METRICS_ENDPOINT}?pluginId=${encodeURIComponent(trimmedPluginId)}`
    : METRICS_ENDPOINT;
  const response = await fetch(withBasePath(endpoint), {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch plugin metrics (HTTP ${response.status}).`);
  }
  return (await response.json()) as PluginMetricsResponse;
}

/** Records a plugin download event without blocking browser file download navigation. */
export async function trackPluginDownload(
  pluginId: string,
  version?: string,
): Promise<{ downloads: number; likes: number } | null> {
  try {
    const response = await fetch(withBasePath(DOWNLOAD_ENDPOINT), {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pluginId, source: "web", ...(version ? { version } : {}) }),
      keepalive: true,
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { downloads?: number; likes?: number };
    return {
      downloads: typeof payload.downloads === "number" ? payload.downloads : 0,
      likes: typeof payload.likes === "number" ? payload.likes : 0,
    };
  } catch {
    return null;
  }
}

/** Toggles a plugin like for the current browser session or anonymous visitor cookie. */
export async function togglePluginLikeRequest(
  pluginId: string,
): Promise<{ liked: boolean; downloads: number; likes: number } | null> {
  try {
    const response = await fetch(withBasePath(LIKE_ENDPOINT), {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pluginId }),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      liked?: boolean;
      downloads?: number;
      likes?: number;
    };
    markClientLikeIdentity();
    return {
      liked: Boolean(payload.liked),
      downloads: typeof payload.downloads === "number" ? payload.downloads : 0,
      likes: typeof payload.likes === "number" ? payload.likes : 0,
    };
  } catch {
    return null;
  }
}
