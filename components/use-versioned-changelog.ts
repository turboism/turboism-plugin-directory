"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildChangelogCacheKey,
  changelogLocaleOf,
  loadVersionedChangelog,
} from "@/lib/versioned-changelog-loader.mjs";

export type VersionedChangelogStatus = "idle" | "loading" | "ready" | "not_found" | "error";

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
  const [cache, setCache] = useState<Map<string, Record<string, string>>>(() => new Map());
  const [retryNonce, setRetryNonce] = useState(0);
  const [failedState, setFailedState] = useState<{
    requestKey: string;
    notFound: boolean;
  } | null>(null);
  const requestSeqRef = useRef(0);

  const isRecommended = selectedVersion === recommendedVersion;
  const targetLocale = changelogLocaleOf(catalogLocale);
  const cacheKey = changelogBasePath
    ? buildChangelogCacheKey(changelogBasePath, selectedVersion, targetLocale)
    : "";
  const englishCacheKey = changelogBasePath
    ? buildChangelogCacheKey(changelogBasePath, selectedVersion, "en")
    : "";
  const requestKey = `${cacheKey}::${retryNonce}`;

  const cachedChangelogs = cacheKey ? cache.get(cacheKey) : undefined;
  const cachedEnglish = englishCacheKey ? (cache.get(englishCacheKey)?.en ?? null) : null;
  const isCached = cachedChangelogs !== undefined;

  useEffect(() => {
    if (!enabled || isRecommended || !changelogBasePath || isCached) {
      return;
    }

    const seq = ++requestSeqRef.current;
    const controller = new AbortController();

    void loadVersionedChangelog({
      changelogBasePath,
      version: selectedVersion,
      locale: targetLocale,
      signal: controller.signal,
      cachedEnglish,
    }).then((result) => {
      if (controller.signal.aborted || requestSeqRef.current !== seq) {
        return;
      }

      if (result.ok) {
        setCache((prev) => {
          const next = new Map(prev);
          next.set(cacheKey, result.changelogs);
          if (result.englishContent !== null) {
            next.set(englishCacheKey, { en: result.englishContent });
          }
          return next;
        });
        setFailedState((prev) => (prev?.requestKey === requestKey ? null : prev));
        return;
      }

      if (!result.aborted) {
        setFailedState({ requestKey, notFound: result.notFound });
      }
    });

    return () => {
      controller.abort();
    };
  }, [
    enabled,
    isRecommended,
    changelogBasePath,
    isCached,
    selectedVersion,
    targetLocale,
    cacheKey,
    englishCacheKey,
    cachedEnglish,
    retryNonce,
    requestKey,
  ]);

  const retry = useCallback(() => {
    setFailedState(null);
    setRetryNonce((nonce) => nonce + 1);
  }, []);

  if (!enabled || isRecommended || !changelogBasePath) {
    return {
      status: "idle",
      changelogs: isRecommended ? initialChangelogs : {},
      retry,
    };
  }

  if (cachedChangelogs) {
    return {
      status: "ready",
      changelogs: cachedChangelogs,
      retry,
    };
  }

  if (failedState && failedState.requestKey === requestKey) {
    return {
      status: failedState.notFound ? "not_found" : "error",
      changelogs: {},
      retry,
    };
  }

  return {
    status: "loading",
    changelogs: {},
    retry,
  };
}
