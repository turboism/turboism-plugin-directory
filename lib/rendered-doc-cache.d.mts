import type { ReadmeRenderOptions } from "./readme-renderer";

export type RenderedDocKind = "readme" | "changelog";

export const MAX_RENDERED_HTML_CACHE_ENTRIES: number;

export function resetRenderedDocCacheForTest(): void;
export function getRenderedDocCacheSizeForTest(): number;

export interface RenderedDocCacheKeyParams {
  dir?: string;
  generationId?: string | null;
  fallbackGenerationId?: string | null;
  kind: RenderedDocKind;
  pluginId: string;
  version: string;
  locale: string;
  idPrefix?: string;
  repository?: string | null;
  gitRef?: string;
}

export function buildRenderedDocCacheKey(params: RenderedDocCacheKeyParams): string;

export interface RenderCachedPluginDocParams extends RenderedDocCacheKeyParams {
  markdown: string;
  renderMarkdown?: (
    markdown: string,
    repositoryUrl?: string,
    options?: ReadmeRenderOptions,
  ) => string;
}

export function renderCachedPluginDoc(params: RenderCachedPluginDocParams): string;

export function selectDefaultLocalizedDocEntry(
  docs: Record<string, string> | null | undefined,
): { locale: string; markdown: string } | null;

export interface RenderDefaultLocalizedDocCachedParams {
  docs: Record<string, string> | null | undefined;
  dir?: string;
  generationId?: string | null;
  fallbackGenerationId?: string | null;
  kind: RenderedDocKind;
  pluginId: string;
  version: string;
  idPrefix?: string;
  repository?: string | null;
  gitRef?: string;
  renderMarkdown?: (
    markdown: string,
    repositoryUrl?: string,
    options?: ReadmeRenderOptions,
  ) => string;
}

export function renderDefaultLocalizedDocCached(
  params: RenderDefaultLocalizedDocCachedParams,
): Record<string, string>;
