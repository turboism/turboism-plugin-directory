"use client";

import { useVersionedDoc } from "@/components/use-versioned-doc";

export type VersionedReadmeStatus = "idle" | "loading" | "ready" | "error";

export interface UseVersionedReadmeOptions {
  selectedVersion: string;
  recommendedVersion: string;
  catalogLocale: string;
  renderedDocEndpoint?: string;
  generationId?: string;
  pluginId: string;
  initialReadmesHtml: Record<string, string>;
}

export interface UseVersionedReadmeResult {
  status: VersionedReadmeStatus;
  readmesHtml: Record<string, string>;
  retry: () => void;
}

/**
 * Loads localized server-sanitized README HTML for plugin versions with:
 * - AbortController cancellation + monotonic sequence guard against stale races
 * - Per-version, per-locale in-memory cache (Map) with SSR English fallback reuse
 * - Automatic re-fetch when catalogLocale changes (including non-default locales of recommendedVersion)
 * - Zero client fetches when SSR initialReadmesHtml already contains the target locale
 * - Placeholder retention of SSR default-locale HTML while loading non-default locales
 * - Explicit idle / loading / ready / error states and retry action
 */
export function useVersionedReadme({
  selectedVersion,
  recommendedVersion,
  catalogLocale,
  renderedDocEndpoint,
  generationId,
  pluginId,
  initialReadmesHtml,
}: UseVersionedReadmeOptions): UseVersionedReadmeResult {
  const { status, docs, retry } = useVersionedDoc({
    selectedVersion,
    recommendedVersion,
    catalogLocale,
    renderedDocEndpoint,
    kind: "readme",
    generationId,
    pluginId,
    idPrefix: "readme-",
    initialDocs: initialReadmesHtml,
    initialDocsAuthoritativeWhenEmpty: true,
    trackNotFound: false,
    fallbackInitialWhenIdle: true,
  });

  return {
    status: status === "not_found" ? "error" : status,
    readmesHtml: docs,
    retry,
  };
}
