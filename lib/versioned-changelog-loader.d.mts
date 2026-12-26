export type ChangelogLocale = "en" | "zh" | "ja" | "ko";

export declare const CHANGELOG_LOCALE_FILES: Record<ChangelogLocale, string>;

export declare function changelogLocaleOf(catalogLocale: string): ChangelogLocale;

export declare function buildChangelogCacheKey(
  changelogBasePath: string,
  version: string,
  locale: ChangelogLocale,
): string;

export interface LoadVersionedChangelogOptions {
  changelogBasePath: string;
  version: string;
  locale: string;
  signal?: AbortSignal;
  cachedEnglish?: string | null;
  fetchImpl?: typeof fetch;
}

export type LoadVersionedChangelogResult =
  | {
      ok: true;
      aborted: false;
      notFound: false;
      changelogs: Record<string, string>;
      resolvedLocale: ChangelogLocale;
      englishContent: string | null;
    }
  | {
      ok: false;
      aborted: boolean;
      notFound: boolean;
    };

export declare function loadVersionedChangelog(
  options: LoadVersionedChangelogOptions,
): Promise<LoadVersionedChangelogResult>;
