import type { RawCatalogV2 } from "../directory-view.d.mts";
import type { NormalizedPluginMediaManifestInput } from "../media/media-manifest.d.mts";

export interface PluginMetadataEditPayload {
  author?: string;
  homepageUrl?: string;
  supportUrl?: string;
  category?: string;
  tags?: string[];
  summaryOverrides?: Record<string, string>;
  media?: NormalizedPluginMediaManifestInput;
}

export interface EditablePluginMetadata {
  author: string;
  repository: string;
  support: string;
  summary: string;
  category: string;
  tags: string[];
  localizations: Record<string, { name: string; summary: string }>;
}

export interface MetadataValidationIssue {
  path: string;
  message: string;
  code?: string;
  params?: Record<string, string | number>;
}

export type NormalizeMetadataEditResult =
  | { ok: true; pluginId: string; metadata: PluginMetadataEditPayload }
  | { ok: false; errors: MetadataValidationIssue[] };

export type ApplyPluginMetadataResult =
  | { ok: true; changed: boolean; catalog: RawCatalogV2; plugin: Record<string, unknown> }
  | { ok: false; code: string; message: string };

export function normalizeMetadataEditInput(rawBody: unknown): NormalizeMetadataEditResult;

export function extractEditablePluginMetadata(
  plugin: Record<string, unknown> | null | undefined,
): EditablePluginMetadata;

export function applyPluginMetadataToCatalog(
  catalog: RawCatalogV2,
  pluginId: string,
  metadata: PluginMetadataEditPayload,
  options?: { validate?: boolean },
): ApplyPluginMetadataResult;
