import type { DirectoryStorageOptions, PluginEntry, PluginReleaseEntry } from "./directory";

export declare const IMMUTABLE_RENDERED_DOC_CACHE_CONTROL: string;
export declare const NOT_FOUND_RENDERED_DOC_CACHE_CONTROL: string;

export declare function resetRenderedDocCacheForTest(): void;

export declare function buildHistoryChangelogIdPrefix(version: string): string;

export interface RenderedVersionedDocStorage extends DirectoryStorageOptions {
  resolveRelease?: (
    pluginId: string,
    version: string,
    storage?: DirectoryStorageOptions,
  ) =>
    | Promise<{
        plugin: PluginEntry;
        release: PluginReleaseEntry;
        generationId: string;
      } | null>
    | {
        plugin: PluginEntry;
        release: PluginReleaseEntry;
        generationId: string;
      }
    | null;
}

export declare function serveRenderedVersionedDoc(
  request: Request,
  storage?: RenderedVersionedDocStorage,
  headOnly?: boolean,
): Promise<Response>;
