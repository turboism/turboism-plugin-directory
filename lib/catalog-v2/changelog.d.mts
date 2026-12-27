export const MAX_CHANGELOG_BYTES: number;

export const MAX_CHANGELOG_CACHE_ENTRIES: number;

export const CHANGELOG_LOCALE_FILES: Readonly<Record<"en" | "zh" | "ja" | "ko", string>>;

export function resetPluginChangelogCacheForTest(): void;

export interface ExtractedChangelogEntry {
  locale: string;
  fileName: string;
  entryName: string;
  content: string;
  sha256: string;
  size: number;
}

export function extractJarChangelogs(
  jarPathOrBytes: string | Buffer | Uint8Array | Record<string, unknown>,
): Record<string, ExtractedChangelogEntry>;

export function writeGenerationChangelogs(
  genDir: string,
  manifest: Record<string, string>,
  extraChangelogsByKey?: Record<string, Record<string, string>>,
): {
  format: "turboism.plugin.changelogs";
  schemaVersion: 1;
  generationId: string;
  plugins: Record<
    string,
    Record<string, { file: string; path: string; sha256: string; size: number }>
  >;
};

export function loadPluginChangelogs(
  pluginId: string,
  version: string,
  options?: { dir?: string; generationId?: string | null },
): Record<string, string>;
