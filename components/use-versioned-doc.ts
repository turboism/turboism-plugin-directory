"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildRenderedDocUrl,
  buildVersionedDocCacheKey,
  docLocaleOf,
  loadVersionedDoc,
  type VersionedDocKind,
} from "@/lib/versioned-doc-loader.mjs";

export type VersionedDocStatus = "idle" | "loading" | "ready" | "not_found" | "error";

const EMPTY_DOCS: Record<string, string> = {};

export interface UseVersionedDocOptions {
  selectedVersion: string;
  recommendedVersion: string;
  catalogLocale: string;
  renderedDocEndpoint?: string;
  kind: VersionedDocKind;
  generationId?: string;
  pluginId: string;
  idPrefix?: string;
  initialDocs?: Record<string, string>;
  /**
   * When true, an empty `initialDocs` map for `recommendedVersion` indicates
   * that SSR confirmed no document exists in any locale (skipping fetches).
   * Set to false for lazy views that receive no SSR HTML for their `idPrefix`
   * (e.g. compare panel and version history changelog rows).
   */
  initialDocsAuthoritativeWhenEmpty?: boolean;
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
 * Shared client state-machine hook for localized server-sanitized HTML of
 * versioned plugin documents (README and CHANGELOG) with:
 * - AbortController cancellation + monotonic sequence guard against stale races
 * - Per-version, per-locale in-memory cache (Map) with English fallback reuse
 * - Automatic re-fetch when catalogLocale changes (including non-default locales
 *   of plugin.recommendedVersion when not pre-rendered in SSR initialDocs)
 * - Zero client fetches when SSR initialDocs already satisfies targetLocale
 * - Placeholder retention of SSR initialDocs during recommended-version locale loads
 * - Explicit idle / loading / ready / (optional) not_found / error states and retry action
 * - Optional lazy activation via `enabled`
 */
export function useVersionedDoc({
  selectedVersion,
  recommendedVersion,
  catalogLocale,
  renderedDocEndpoint,
  kind,
  generationId,
  pluginId,
  idPrefix,
  initialDocs = EMPTY_DOCS,
  initialDocsAuthoritativeWhenEmpty = true,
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
  const canFetch = Boolean(renderedDocEndpoint && generationId && pluginId);
  const hasInitialTargetLocale =
    isRecommended &&
    Object.hasOwn(initialDocs, targetLocale) &&
    typeof initialDocs[targetLocale] === "string" &&
    initialDocs[targetLocale].length > 0;
  const hasAnyInitialDocs =
    isRecommended &&
    Object.values(initialDocs).some((value) => typeof value === "string" && value.length > 0);
  const isRecommendedEmptyAuthoritative =
    isRecommended && initialDocsAuthoritativeWhenEmpty && !hasAnyInitialDocs;
  // SSR always selects "en" first when available; if SSR returned a non-en fallback
  // for recommendedVersion, "en" is already known to be absent.
  const isRecommendedMissingEnglish =
    isRecommended &&
    initialDocsAuthoritativeWhenEmpty &&
    hasAnyInitialDocs &&
    !Object.hasOwn(initialDocs, "en") &&
    targetLocale === "en";
  const shouldSkipFetch =
    !enabled ||
    !canFetch ||
    hasInitialTargetLocale ||
    isRecommendedEmptyAuthoritative ||
    isRecommendedMissingEnglish;

  const cacheScope = canFetch
    ? `${renderedDocEndpoint}::${kind}::${generationId}::${pluginId}::${idPrefix ?? ""}`
    : "";
  const cacheKey = cacheScope
    ? buildVersionedDocCacheKey(cacheScope, selectedVersion, targetLocale)
    : "";
  const englishCacheKey = cacheScope
    ? buildVersionedDocCacheKey(cacheScope, selectedVersion, "en")
    : "";
  const requestKey = `${cacheKey}::${retryNonce}`;

  const cachedDocs = cacheKey ? cache.get(cacheKey) : undefined;
  const initialEnglish =
    isRecommended && typeof initialDocs.en === "string" && initialDocs.en.length > 0
      ? initialDocs.en
      : null;
  const cachedEnglish =
    (englishCacheKey ? (cache.get(englishCacheKey)?.en ?? null) : null) ?? initialEnglish;
  const isCached = cachedDocs !== undefined;

  useEffect(() => {
    if (shouldSkipFetch || !renderedDocEndpoint || !generationId || isCached) {
      return;
    }

    const seq = ++requestSeqRef.current;
    const controller = new AbortController();

    void loadVersionedDoc({
      version: selectedVersion,
      locale: targetLocale,
      buildUrl: (candidateLocale) =>
        buildRenderedDocUrl({
          endpoint: renderedDocEndpoint,
          kind,
          generationId,
          pluginId,
          version: selectedVersion,
          locale: candidateLocale,
          idPrefix,
        }),
      responseFormat: "rendered-json",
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
    shouldSkipFetch,
    renderedDocEndpoint,
    kind,
    generationId,
    pluginId,
    idPrefix,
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

  if (shouldSkipFetch) {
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

  const placeholderDocs =
    isRecommended && fallbackInitialWhenIdle && hasAnyInitialDocs ? initialDocs : {};

  if (failedState && failedState.requestKey === requestKey) {
    return {
      status: trackNotFound && failedState.notFound ? "not_found" : "error",
      docs: placeholderDocs,
      retry,
    };
  }

  return {
    status: "loading",
    docs: placeholderDocs,
    retry,
  };
}
