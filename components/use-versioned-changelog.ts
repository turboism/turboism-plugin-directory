"use client";

import { useVersionedDoc, type VersionedDocStatus } from "@/components/use-versioned-doc";
import { CHANGELOG_LOCALE_FILES } from "@/lib/versioned-changelog-loader.mjs";

export type VersionedChangelogStatus = VersionedDocStatus;

export interface UseVersionedChangelogOptions {
  selectedVersion: string;
  recommendedVersion: string;
  catalogLocale: string;
  changelogBasePath?: string;
  initialChangelogs: Record<string, string>;
  enabled?: boolean;
}

export interface UseVersionedChangelogResult {
  status: VersionedChangelogStatus;
  changelogs: Record<string, string>;
  retry: () => void;
}

/**
 * Loads localized CHANGELOGs for non-recommended plugin versions with:
 * - AbortController cancellation + monotonic sequence guard against stale races
 * - Per-version, per-locale in-memory cache (Map)
 * - Automatic re-fetch when catalogLocale changes
 * - Explicit idle / loading / ready / not_found / error states and retry action
 * - Zero client fetches for plugin.recommendedVersion (uses SSR initialChangelogs)
 * - Optional lazy activation via `enabled` (e.g. when expanding a version history row)
 */
export function useVersionedChangelog({
  selectedVersion,
  recommendedVersion,
  catalogLocale,
  changelogBasePath,
  initialChangelogs,
  enabled = true,
}: UseVersionedChangelogOptions): UseVersionedChangelogResult {
  const { status, docs, retry } = useVersionedDoc({
    selectedVersion,
    recommendedVersion,
    catalogLocale,
    basePath: changelogBasePath,
    localeFiles: CHANGELOG_LOCALE_FILES,
    initialDocs: initialChangelogs,
    enabled,
    trackNotFound: true,
    fallbackInitialWhenIdle: false,
  });

  return {
    status,
    changelogs: docs,
    retry,
  };
}
