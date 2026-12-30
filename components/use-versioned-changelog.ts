"use client";

import { useVersionedDoc, type VersionedDocStatus } from "@/components/use-versioned-doc";

export type VersionedChangelogStatus = VersionedDocStatus;

export interface UseVersionedChangelogOptions {
  selectedVersion: string;
  recommendedVersion: string;
  catalogLocale: string;
  renderedDocEndpoint?: string;
  generationId?: string;
  pluginId: string;
  idPrefix?: string;
  initialChangelogsHtml: Record<string, string>;
  enabled?: boolean;
}

export interface UseVersionedChangelogResult {
  status: VersionedChangelogStatus;
  changelogsHtml: Record<string, string>;
  retry: () => void;
}

/**
 * Loads localized server-sanitized CHANGELOG HTML for non-recommended plugin versions with:
 * - AbortController cancellation + monotonic sequence guard against stale races
 * - Per-version, per-locale in-memory cache (Map)
 * - Automatic re-fetch when catalogLocale changes
 * - Explicit idle / loading / ready / not_found / error states and retry action
 * - Zero client fetches for plugin.recommendedVersion (uses SSR initialChangelogsHtml)
 * - Optional lazy activation via `enabled` (e.g. when expanding a version history row)
 */
export function useVersionedChangelog({
  selectedVersion,
  recommendedVersion,
  catalogLocale,
  renderedDocEndpoint,
  generationId,
  pluginId,
  idPrefix = "changelog-",
  initialChangelogsHtml,
  enabled = true,
}: UseVersionedChangelogOptions): UseVersionedChangelogResult {
  const { status, docs, retry } = useVersionedDoc({
    selectedVersion,
    recommendedVersion,
    catalogLocale,
    renderedDocEndpoint,
    kind: "changelog",
    generationId,
    pluginId,
    idPrefix,
    initialDocs: initialChangelogsHtml,
    enabled,
    trackNotFound: true,
    fallbackInitialWhenIdle: false,
  });

  return {
    status,
    changelogsHtml: docs,
    retry,
  };
}
