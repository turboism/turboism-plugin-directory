export const DESCRIPTOR_ENTRY: "META-INF/turboism/plugin.json";
export const PYTHON_DESCRIPTOR_ENTRY: "plugin.json";
export const CUBISM_SIDECAR_ENTRY: "META-INF/turboism/cubism-versions.json";
export const MANIFEST_ENTRY: "META-INF/MANIFEST.MF";

export const ARCHIVE_ERROR_CODES: Readonly<{
  UNSUPPORTED_RAR_ARCHIVE: "unsupported_rar_archive";
  UNSUPPORTED_7Z_ARCHIVE: "unsupported_7z_archive";
  UNSUPPORTED_TAR_GZ_ARCHIVE: "unsupported_tar_gz_archive";
  EMPTY_PACKAGE: "empty_package";
  PACKAGE_TOO_LARGE: "package_too_large";
  INVALID_ARCHIVE_FORMAT: "invalid_archive_format";
  AMBIGUOUS_NESTED_JARS: "ambiguous_nested_jars";
  UNCOMPILED_JAVA_SOURCE: "uncompiled_java_source";
  PYTHON_SCRIPT_NOT_STANDALONE_PLUGIN: "python_script_not_standalone_plugin";
  MISSING_PLUGIN_DESCRIPTOR: "missing_plugin_descriptor";
  UNSAFE_ENTRY_PATH: "unsafe_entry_path";
}>;

export type ArchiveNormalizationMode =
  | "passthrough-jar"
  | "passthrough-zip"
  | "unwrapped-nested-jar"
  | "repacked-archive"
  | "repacked-zip";

export type ArchiveNormalizationResult =
  | {
      ok: true;
      jarBytes: Buffer;
      archiveContext?: Record<string, unknown>;
      suggestedFileName: string;
      normalizationMode: ArchiveNormalizationMode;
      runtime?: "java" | "python";
      extractedReadmes: Partial<Record<"en" | "zh" | "ja" | "ko", string>>;
      descriptor: Record<string, unknown> | null;
    }
  | {
      ok: false;
      code: string;
      message: string;
    };

export function extractZipEntriesToMap(
  bytes: Buffer,
):
  | { ok: true; files: Map<string, Buffer>; hasRawJunk: boolean }
  | { ok: false; code: string; message: string };

export function buildDeterministicJarBytes(
  entriesInput: Map<string, Buffer> | Array<{ name: string; data: Buffer | Uint8Array | string }>,
): Buffer;

export function buildDeterministicJarBytesAsync(
  entriesInput: Map<string, Buffer> | Array<{ name: string; data: Buffer | Uint8Array | string }>,
  options?: { concurrency?: number; level?: number },
): Promise<Buffer>;

export interface DescriptorClassificationOverrides {
  category?: string;
  tags?: string[];
}

export function normalizeUploadedArchive(input: {
  bytes: Buffer | Uint8Array;
  fileName?: string;
  descriptorOverrides?: DescriptorClassificationOverrides;
}): ArchiveNormalizationResult;

export function normalizeUploadedArchiveAsync(input: {
  bytes: Buffer | Uint8Array;
  fileName?: string;
  descriptorOverrides?: DescriptorClassificationOverrides;
}): Promise<ArchiveNormalizationResult>;

export function normalizeUploadedDirectoryEntries(input: {
  entries: Array<{ path: string; bytes: Buffer | Uint8Array }>;
  folderName?: string;
  descriptorOverrides?: DescriptorClassificationOverrides;
}): ArchiveNormalizationResult;

export function normalizeUploadedDirectoryEntriesAsync(input: {
  entries: Array<{ path: string; bytes: Buffer | Uint8Array }>;
  folderName?: string;
  descriptorOverrides?: DescriptorClassificationOverrides;
}): Promise<ArchiveNormalizationResult>;
