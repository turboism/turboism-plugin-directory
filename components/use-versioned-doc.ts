"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildVersionedDocCacheKey,
  docLocaleOf,
  loadVersionedDoc,
  type DocLocale,
} from "@/lib/versioned-doc-loader.mjs";

export type VersionedDocStatus = "idle" | "loading" | "ready" | "not_found" | "error";

export interface UseVersionedDocOptions {
  selectedVersion: string;
  recommendedVersion: string;
  catalogLocale: string;
  basePath?: string;
  localeFiles: Record<DocLocale, string>;
  initialDocs: Record<string, string>;
  enabled?: boolean;
  trackNotFound?: boolean;
  fallbackInitialWhenIdle?: boolean;
}

export interface UseVersionedDocResult {
  status: VersionedDocStatus;
  docs: Record<string, string>;
  retry: () => void;
}

/**
 * Shared client state-machine hook for localized versioned plugin documents
 * (README and CHANGELOG) with:
 * - AbortController cancellation + monotonic sequence guard against stale races
 * - Per-version, per-locale in-memory cache (Map) with English fallback reuse
 * - Automatic re-fetch when catalogLocale changes
 * - Explicit idle / loading / ready / (optional) not_found / error states and retry action
 * - Zero client fetches for plugin.recommendedVersion (uses SSR initialDocs)
 * - Optional lazy activation via `enabled`
 */
export function useVersionedDoc({
  selectedVersion,
  recommendedVersion,
  catalogLocale,
  basePath,
  localeFiles,
  initialDocs,
  enabled = true,
  trackNotFound = false,
  fallbackInitialWhenIdle = false,
}: UseVersionedDocOptions): UseVersionedDocResult {
  const [cache, setCache] = useState<Map<string, Record<string, string>>>(() => new Map());
  const [retryNonce, setRetryNonce] = useState(0);
  const [failedState, setFailedState] = useState<{
    requestKey: string;
    notFound: boolean;
  } | null>(null);
  const requestSeqRef = useRef(0);

  const isRecommended = selectedVersion === recommendedVersion;
  const targetLocale = docLocaleOf(catalogLocale);
  const cacheKey = basePath
    ? buildVersionedDocCacheKey(basePath, selectedVersion, targetLocale)
    : "";
  const englishCacheKey = basePath
    ? buildVersionedDocCacheKey(basePath, selectedVersion, "en")
    : "";
  const requestKey = `${cacheKey}::${retryNonce}`;

  const cachedDocs = cacheKey ? cache.get(cacheKey) : undefined;
  const cachedEnglish = englishCacheKey ? (cache.get(englishCacheKey)?.en ?? null) : null;
  const isCached = cachedDocs !== undefined;

  useEffect(() => {
    if (!enabled || isRecommended || !basePath || isCached) {
      return;
    }

    const seq = ++requestSeqRef.current;
    const controller = new AbortController();

    void loadVersionedDoc({
      basePath,
      version: selectedVersion,
      locale: targetLocale,
      localeFiles,
      signal: controller.signal,
      cachedEnglish,
    }).then((result) => {
      if (controller.signal.aborted || requestSeqRef.current !== seq) {
        return;
      }

      if (result.ok) {
        setCache((prev) => {
          const next = new Map(prev);
          next.set(cacheKey, result.docs);
          if (result.englishContent !== null) {
            next.set(englishCacheKey, { en: result.englishContent });
          }
          return next;
        });
        setFailedState((prev) => (prev?.requestKey === requestKey ? null : prev));
        return;
      }

      if (!result.aborted) {
        setFailedState({ requestKey, notFound: trackNotFound ? result.notFound : false });
      }
    });

    return () => {
      controller.abort();
    };
  }, [
    enabled,
    isRecommended,
    basePath,
    localeFiles,
    isCached,
    selectedVersion,
    targetLocale,
    cacheKey,
    englishCacheKey,
    cachedEnglish,
    retryNonce,
    requestKey,
    trackNotFound,
  ]);

  const retry = useCallback(() => {
    setFailedState(null);
    setRetryNonce((nonce) => nonce + 1);
  }, []);

  if (!enabled || isRecommended || !basePath) {
    return {
      status: "idle",
      docs: isRecommended || fallbackInitialWhenIdle ? initialDocs : {},
      retry,
    };
  }

  if (cachedDocs) {
    return {
      status: "ready",
      docs: cachedDocs,
      retry,
    };
  }

  if (failedState && failedState.requestKey === requestKey) {
    return {
      status: trackNotFound && failedState.notFound ? "not_found" : "error",
      docs: {},
      retry,
    };
  }

  return {
    status: "loading",
    docs: {},
    retry,
  };
}
