export const MAX_SCREENSHOTS: number;
export const MAX_TOTAL_MEDIA: number;
export const MAX_MEDIA_ALT_TEXT_CODE_POINTS: number;
export const RE_MEDIA_ID: RegExp;

export interface PluginMediaRefInput {
  mediaId: string;
  altText?: string;
}

export interface NormalizedPluginMediaManifestInput {
  cover: { mediaId: string; altText: string } | null;
  screenshots: Array<{ mediaId: string; altText: string }>;
}

export interface MediaValidationIssue {
  path: string;
  message: string;
  code?: string;
  params?: Record<string, string | number>;
}

export type NormalizePluginMediaResult =
  | { ok: true; media: NormalizedPluginMediaManifestInput }
  | { ok: false; errors: MediaValidationIssue[] };

export function isValidMediaId(value: unknown): value is string;
export function buildPluginMediaUrl(mediaId: string): string;
export function normalizeMediaAltText(raw: unknown): string;
export function normalizePluginMediaInput(
  rawMedia: unknown,
  basePath?: string,
): NormalizePluginMediaResult;
