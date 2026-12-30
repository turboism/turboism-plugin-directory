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
 * Loads localized server-sanitized README HTML for non-recommended plugin versions with:
 * - AbortController cancellation + monotonic sequence guard against stale races
 * - Per-version, per-locale in-memory cache (Map)
 * - Automatic re-fetch when catalogLocale changes
 * - Explicit idle / loading / ready / error states and retry action
 * - Zero client fetches for plugin.recommendedVersion (uses SSR initialReadmesHtml)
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
    trackNotFound: false,
    fallbackInitialWhenIdle: true,
  });

  return {
    status: status === "not_found" ? "error" : status,
    readmesHtml: docs,
    retry,
  };
}
