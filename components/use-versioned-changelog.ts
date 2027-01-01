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
  initialChangelogsHtml?: Record<string, string>;
  initialDocsAuthoritativeWhenEmpty?: boolean;
  enabled?: boolean;
}

export interface UseVersionedChangelogResult {
  status: VersionedChangelogStatus;
  changelogsHtml: Record<string, string>;
  retry: () => void;
}

/**
 * Loads localized server-sanitized CHANGELOG HTML for plugin versions with:
 * - AbortController cancellation + monotonic sequence guard against stale races
 * - Per-version, per-locale in-memory cache (Map) with SSR English fallback reuse
 * - Automatic re-fetch when catalogLocale changes (including non-default locales of recommendedVersion)
 * - Zero client fetches when SSR initialChangelogsHtml already contains the target locale
 * - Explicit idle / loading / ready / not_found / error states and retry action
 * - Optional lazy activation via `enabled` (e.g. when opening compare panel or expanding a version history row)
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
  initialDocsAuthoritativeWhenEmpty = initialChangelogsHtml !== undefined,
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
    initialDocsAuthoritativeWhenEmpty,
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
