"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildChangelogCacheKey,
  changelogLocaleOf,
  loadVersionedChangelog,
} from "@/lib/versioned-changelog-loader.mjs";

export type VersionedChangelogStatus = "idle" | "loading" | "ready" | "empty" | "error";

export interface UseVersionedChangelogOptions {
  selectedVersion: string;
  recommendedVersion: string;
  catalogLocale: string;
  changelogBasePath?: string;
  initialChangelogs: Record<string, string>;
}

export interface UseVersionedChangelogResult {
  status: VersionedChangelogStatus;
  changelogs: Record<string, string>;
  retry: () => void;
}

function hasAnyContent(record: Record<string, string>): boolean {
  return Object.values(record).some(
    (value) => typeof value === "string" && value.trim().length > 0,
  );
}

/**
 * Loads localized CHANGELOGs for non-recommended plugin versions with:
 * - AbortController cancellation + monotonic sequence guard against stale races
 * - Per-version, per-locale in-memory cache (Map), including negative 404 caching
 * - Automatic re-fetch when catalogLocale changes
 * - Explicit idle / loading / ready / empty / error states and retry action
 * - Zero client fetches for plugin.recommendedVersion (uses SSR initialChangelogs)
 */
export function useVersionedChangelog({
  selectedVersion,
  recommendedVersion,
  catalogLocale,
  changelogBasePath,
  initialChangelogs,
}: UseVersionedChangelogOptions): UseVersionedChangelogResult {
  const [cache, setCache] = useState<Map<string, Record<string, string> | null>>(() => new Map());
  const [retryNonce, setRetryNonce] = useState(0);
  const [failedRequestKey, setFailedRequestKey] = useState<string | null>(null);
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

  const isCached = cacheKey ? cache.has(cacheKey) : false;
  const cachedEntry = cacheKey ? cache.get(cacheKey) : undefined;
  const cachedEnglishEntry = englishCacheKey ? cache.get(englishCacheKey) : undefined;
  const cachedEnglish =
    cachedEnglishEntry && typeof cachedEnglishEntry.en === "string" ? cachedEnglishEntry.en : null;

  useEffect(() => {
    if (isRecommended || !changelogBasePath || isCached) {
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
        setFailedRequestKey((prev) => (prev === requestKey ? null : prev));
        return;
      }

      if (result.aborted) {
        return;
      }

      if (result.notFound) {
        setCache((prev) => {
          const next = new Map(prev);
          next.set(cacheKey, null);
          return next;
        });
        setFailedRequestKey((prev) => (prev === requestKey ? null : prev));
        return;
      }

      setFailedRequestKey(requestKey);
    });

    return () => {
      controller.abort();
    };
  }, [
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
    setFailedRequestKey(null);
    setRetryNonce((nonce) => nonce + 1);
  }, []);

  if (isRecommended || !changelogBasePath) {
    return {
      status: hasAnyContent(initialChangelogs) ? "ready" : "empty",
      changelogs: initialChangelogs,
      retry,
    };
  }

  if (isCached) {
    if (cachedEntry && hasAnyContent(cachedEntry)) {
      return {
        status: "ready",
        changelogs: cachedEntry,
        retry,
      };
    }
    return {
      status: "empty",
      changelogs: {},
      retry,
    };
  }

  if (failedRequestKey === requestKey) {
    return {
      status: "error",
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

export interface ReleaseHistoryChangelogEntry {
  status: VersionedChangelogStatus;
  changelogs: Record<string, string>;
}

/**
 * Manages on-demand per-row changelog fetches for expanded rows in the Version History table.
 * Shares the same locale resolution, AbortController cancellation, and Map cache semantics.
 */
export function useReleaseHistoryChangelogs({
  recommendedVersion,
  catalogLocale,
  changelogBasePath,
  initialChangelogs,
}: {
  recommendedVersion: string;
  catalogLocale: string;
  changelogBasePath?: string;
  initialChangelogs: Record<string, string>;
}) {
  const [cache, setCache] = useState<Map<string, Record<string, string> | null>>(() => new Map());
  const [loadingKeys, setLoadingKeys] = useState<Set<string>>(() => new Set());
  const [errorKeys, setErrorKeys] = useState<Set<string>>(() => new Set());
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const cacheRef = useRef(cache);

  useEffect(() => {
    cacheRef.current = cache;
  }, [cache]);

  const targetLocale = changelogLocaleOf(catalogLocale);

  useEffect(() => {
    const controllers = controllersRef.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
    };
  }, []);

  const fetchVersionChangelog = useCallback(
    (version: string, force = false) => {
      if (version === recommendedVersion || !changelogBasePath) {
        return;
      }

      const key = buildChangelogCacheKey(changelogBasePath, version, targetLocale);
      const englishKey = buildChangelogCacheKey(changelogBasePath, version, "en");

      if (!force && cacheRef.current.has(key)) {
        return;
      }

      const prevController = controllersRef.current.get(key);
      if (prevController) {
        prevController.abort();
      }
      const controller = new AbortController();
      controllersRef.current.set(key, controller);

      if (force) {
        setCache((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Map(prev);
          next.delete(key);
          return next;
        });
      }

      setErrorKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      setLoadingKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });

      const cachedEnglishEntry = cacheRef.current.get(englishKey);
      const cachedEnglish =
        cachedEnglishEntry && typeof cachedEnglishEntry.en === "string"
          ? cachedEnglishEntry.en
          : null;

      void loadVersionedChangelog({
        changelogBasePath,
        version,
        locale: targetLocale,
        signal: controller.signal,
        cachedEnglish,
      }).then((result) => {
        if (controllersRef.current.get(key) === controller) {
          controllersRef.current.delete(key);
        }
        if (controller.signal.aborted) {
          return;
        }

        setLoadingKeys((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });

        if (result.ok) {
          setCache((prev) => {
            const next = new Map(prev);
            next.set(key, result.changelogs);
            if (result.englishContent !== null) {
              next.set(englishKey, { en: result.englishContent });
            }
            return next;
          });
          return;
        }

        if (result.aborted) {
          return;
        }

        if (result.notFound) {
          setCache((prev) => {
            const next = new Map(prev);
            next.set(key, null);
            return next;
          });
          return;
        }

        setErrorKeys((prev) => {
          const next = new Set(prev);
          next.add(key);
          return next;
        });
      });
    },
    [recommendedVersion, changelogBasePath, targetLocale],
  );

  const getEntry = useCallback(
    (version: string): ReleaseHistoryChangelogEntry => {
      if (version === recommendedVersion || !changelogBasePath) {
        return {
          status: hasAnyContent(initialChangelogs) ? "ready" : "empty",
          changelogs: initialChangelogs,
        };
      }
      const key = buildChangelogCacheKey(changelogBasePath, version, targetLocale);
      if (loadingKeys.has(key)) {
        return { status: "loading", changelogs: {} };
      }
      if (cache.has(key)) {
        const entry = cache.get(key);
        if (entry && hasAnyContent(entry)) {
          return { status: "ready", changelogs: entry };
        }
        return { status: "empty", changelogs: {} };
      }
      if (errorKeys.has(key)) {
        return { status: "error", changelogs: {} };
      }
      return { status: "idle", changelogs: {} };
    },
    [
      recommendedVersion,
      changelogBasePath,
      initialChangelogs,
      targetLocale,
      loadingKeys,
      cache,
      errorKeys,
    ],
  );

  const retryVersion = useCallback(
    (version: string) => {
      fetchVersionChangelog(version, true);
    },
    [fetchVersionChangelog],
  );

  return {
    loadVersion: fetchVersionChangelog,
    retryVersion,
    getEntry,
  };
}
