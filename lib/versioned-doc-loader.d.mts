export type DocLocale = "en" | "zh" | "ja" | "ko";

export type VersionedDocKind = "readme" | "changelog";

export declare const CHANGELOG_LOCALE_FILES: Record<DocLocale, string>;

export declare const README_LOCALE_FILES: Record<DocLocale, string>;

export declare function docLocaleOf(catalogLocale: string): DocLocale;

export declare function buildVersionedDocCacheKey(
  basePath: string,
  version: string,
  locale: DocLocale,
): string;

export interface BuildRenderedDocUrlOptions {
  endpoint: string;
  kind: VersionedDocKind;
  generationId: string;
  pluginId: string;
  version: string;
  locale: DocLocale;
  idPrefix?: string;
}

export declare function buildRenderedDocUrl(options: BuildRenderedDocUrlOptions): string;

export declare function isAbortError(error: unknown, signal?: AbortSignal): boolean;

export interface LoadVersionedDocOptions {
  basePath?: string;
  version: string;
  locale: string;
  localeFiles?: Record<DocLocale, string>;
  buildUrl?: (locale: DocLocale) => string;
  responseFormat?: "text" | "rendered-json";
  signal?: AbortSignal;
  cachedEnglish?: string | null;
  fetchImpl?: typeof fetch;
}

export type LoadVersionedDocResult =
  | {
      ok: true;
      aborted: false;
      docs: Record<string, string>;
      resolvedLocale: DocLocale;
      englishContent: string | null;
    }
  | {
      ok: false;
      aborted: boolean;
      notFound: boolean;
    };

export declare function loadVersionedDoc(
  options: LoadVersionedDocOptions,
): Promise<LoadVersionedDocResult>;

export type ChangelogLiveStatus = "idle" | "loading" | "ready" | "not_found" | "error";

export interface ChangelogLiveStatusInput {
  status?: ChangelogLiveStatus;
  hasContent?: boolean;
  version?: string;
}

export interface ChangelogLiveStatusCopy {
  changelogTitle?: string;
  changelogLoading: string;
  changelogLoaded: string;
  changelogUnavailable: string;
  changelogLoadFailed: string;
}

export declare function formatChangelogLiveStatus(
  input: ChangelogLiveStatusInput,
  copy: ChangelogLiveStatusCopy,
): string;
