export type ReadmeLocale = "en" | "zh" | "ja" | "ko";

export declare const README_LOCALE_FILES: Record<ReadmeLocale, string>;

export declare function readmeLocaleOf(catalogLocale: string): ReadmeLocale;

export declare function buildReadmeCacheKey(
  readmeBasePath: string,
  version: string,
  locale: ReadmeLocale,
): string;

export interface LoadVersionedReadmeOptions {
  readmeBasePath: string;
  version: string;
  locale: string;
  signal?: AbortSignal;
  cachedEnglish?: string | null;
  fetchImpl?: typeof fetch;
}

export type LoadVersionedReadmeResult =
  | {
      ok: true;
      aborted: false;
      readmes: Record<string, string>;
      resolvedLocale: ReadmeLocale;
      englishContent: string | null;
    }
  | {
      ok: false;
      aborted: boolean;
    };

export declare function loadVersionedReadme(
  options: LoadVersionedReadmeOptions,
): Promise<LoadVersionedReadmeResult>;
