export const MAX_SCREENSHOTS: number;
export const MAX_TOTAL_MEDIA: number;
export const MAX_ALT_TEXT_CODE_POINTS: number;
export const MAX_MEDIA_IMAGE_BYTES: number;
export const RE_MEDIA_ID: RegExp;

export type PluginMediaKind = "cover" | "screenshot";

export interface PluginMediaItem {
  mediaId: string;
  url: string;
  kind: PluginMediaKind;
  contentType: string;
  width: number;
  height: number;
  sha256: string;
  altText: string;
  sortOrder: number;
}

export interface PluginMediaManifest {
  cover: PluginMediaItem | null;
  screenshots: PluginMediaItem[];
}

export interface PluginMediaItemInput {
  mediaId: string;
  altText?: string;
}

export interface PluginMediaManifestInput {
  cover?: PluginMediaItemInput | null;
  screenshots?: PluginMediaItemInput[];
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

export type NormalizeMediaManifestResult =
  | { ok: true; value: NormalizedPluginMediaManifestInput }
  | { ok: false; errors: MediaValidationIssue[] };

export function buildMediaPublicUrl(mediaId: string): string;
export function normalizeAltText(raw: unknown): string;
export function normalizeMediaManifestInput(rawMedia: unknown): NormalizeMediaManifestResult;
export function isMediaManifestEqual(
  a:
    | {
        cover?: { mediaId: string; altText?: string } | null;
        screenshots?: Array<{ mediaId: string; altText?: string }>;
      }
    | null
    | undefined,
  b:
    | {
        cover?: { mediaId: string; altText?: string } | null;
        screenshots?: Array<{ mediaId: string; altText?: string }>;
      }
    | null
    | undefined,
): boolean;
export function createEmptyMediaManifest(): PluginMediaManifest;
