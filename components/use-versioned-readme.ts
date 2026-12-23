"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildReadmeCacheKey,
  loadVersionedReadme,
  readmeLocaleOf,
} from "@/lib/versioned-readme-loader.mjs";

export type VersionedReadmeStatus = "idle" | "loading" | "ready" | "error";

export interface UseVersionedReadmeOptions {
  selectedVersion: string;
  recommendedVersion: string;
  catalogLocale: string;
  readmeBasePath?: string;
  initialReadmes: Record<string, string>;
}

export interface UseVersionedReadmeResult {
  status: VersionedReadmeStatus;
  readmes: Record<string, string>;
  retry: () => void;
}

/**
 * Loads localized READMEs for non-recommended plugin versions with:
 * - AbortController cancellation + monotonic sequence guard against stale races
 * - Per-version, per-locale in-memory cache (Map)
 * - Automatic re-fetch when catalogLocale changes
 * - Explicit idle / loading / ready / error states and retry action
 * - Zero client fetches for plugin.recommendedVersion (uses SSR initialReadmes)
 */
export function useVersionedReadme({
  selectedVersion,
  recommendedVersion,
  catalogLocale,
  readmeBasePath,
  initialReadmes,
}: UseVersionedReadmeOptions): UseVersionedReadmeResult {
  const [cache, setCache] = useState<Map<string, Record<string, string>>>(() => new Map());
  const [retryNonce, setRetryNonce] = useState(0);
  const [failedRequestKey, setFailedRequestKey] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const isRecommended = selectedVersion === recommendedVersion;
  const targetLocale = readmeLocaleOf(catalogLocale);
  const cacheKey = readmeBasePath
    ? buildReadmeCacheKey(readmeBasePath, selectedVersion, targetLocale)
    : "";
  const englishCacheKey = readmeBasePath
    ? buildReadmeCacheKey(readmeBasePath, selectedVersion, "en")
    : "";
  const requestKey = `${cacheKey}::${retryNonce}`;

  const cachedReadmes = cacheKey ? cache.get(cacheKey) : undefined;
  const cachedEnglish = englishCacheKey ? (cache.get(englishCacheKey)?.en ?? null) : null;
  const isCached = cachedReadmes !== undefined;

  useEffect(() => {
    if (isRecommended || !readmeBasePath || isCached) {
      return;
    }

    const seq = ++requestSeqRef.current;
    const controller = new AbortController();

    void loadVersionedReadme({
      readmeBasePath,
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
          next.set(cacheKey, result.readmes);
          if (result.englishContent !== null) {
            next.set(englishCacheKey, { en: result.englishContent });
          }
          return next;
        });
        setFailedRequestKey((prev) => (prev === requestKey ? null : prev));
        return;
      }

      if (!result.aborted) {
        setFailedRequestKey(requestKey);
      }
    });

    return () => {
      controller.abort();
    };
  }, [
    isRecommended,
    readmeBasePath,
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
    setFailedRequestKey(null);
    setRetryNonce((nonce) => nonce + 1);
  }, []);

  if (isRecommended || !readmeBasePath) {
    return {
      status: "idle",
      readmes: initialReadmes,
      retry,
    };
  }

  if (cachedReadmes) {
    return {
      status: "ready",
      readmes: cachedReadmes,
      retry,
    };
  }

  if (failedRequestKey === requestKey) {
    return {
      status: "error",
      readmes: {},
      retry,
    };
  }

  return {
    status: "loading",
    readmes: {},
    retry,
  };
}
