export declare const MAX_CHANGELOG_BYTES: number;

export declare const CHANGELOG_LOCALE_FILES: Record<"en" | "zh" | "ja" | "ko", string>;

export interface ExtractedChangelogEntry {
  locale: string;
  fileName: string;
  entryName: string;
  content: string;
  sha256: string;
  size: number;
}

export declare function extractJarChangelogs(
  jarPathOrBytes: string | Buffer | Uint8Array,
): Record<string, ExtractedChangelogEntry>;

export declare function loadSubmissionChangelogs(
  submissionsDir: string,
): Record<string, Record<string, string>>;

export declare function writeGenerationChangelogs(
  genDir: string,
  manifest: Record<string, string>,
  options?: { submissionChangelogs?: Record<string, Record<string, string>> },
): {
  format: string;
  schemaVersion: number;
  generationId: string;
  plugins: Record<
    string,
    Record<string, { file: string; path: string; sha256: string; size: number }>
  >;
};

export declare function loadPluginChangelogs(
  pluginId: string,
  version: string,
  options?: { dir?: string; generationId?: string | null },
): Record<string, string>;
