"use client";

import { useVersionedDoc } from "@/components/use-versioned-doc";
import { README_LOCALE_FILES } from "@/lib/versioned-readme-loader.mjs";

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
  const { status, docs, retry } = useVersionedDoc({
    selectedVersion,
    recommendedVersion,
    catalogLocale,
    basePath: readmeBasePath,
    localeFiles: README_LOCALE_FILES,
    initialDocs: initialReadmes,
    trackNotFound: false,
    fallbackInitialWhenIdle: true,
  });

  return {
    status: status === "not_found" ? "error" : status,
    readmes: docs,
    retry,
  };
}
