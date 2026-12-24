export const METADATA_SUMMARY_LOCALES: readonly ["en", "zh", "ja", "ko"];
export type MetadataSummaryLocale = (typeof METADATA_SUMMARY_LOCALES)[number];

export const MAX_AUTHOR_DISPLAY_CODE_POINTS: number;
export const MAX_SUMMARY_CODE_POINTS: number;
export const MAX_HTTPS_URL_LENGTH: number;
export const MAX_TAGS: number;
export const MIN_TOKEN_LENGTH: number;
export const MAX_TOKEN_LENGTH: number;

export const RE_KEBAB_TOKEN: RegExp;
export const RE_TAG_SPLIT: RegExp;
export const RE_WHITESPACE_RUN: RegExp;

export interface MetadataEditorFormValues {
  author: string;
  category: string;
  tagsInput: string;
  homepageUrl: string;
  supportUrl: string;
  summaries: Record<MetadataSummaryLocale, string>;
}

export interface NormalizedMetadataFormSnapshot {
  author: string;
  category: string;
  tags: string[];
  homepageUrl: string;
  supportUrl: string;
  summaries: Record<MetadataSummaryLocale, string>;
}

export interface StructuredMetadataIssue {
  path: string;
  message: string;
  code?: string;
  params?: Record<string, string | number>;
}

export function normalizeSummaryText(raw: string): string;
export function splitRawTagInput(rawTags: string): string[];
export function parseNormalizedTags(rawTags: string | string[]): string[];
export function normalizeCustomHttpsUrl(rawUrl: unknown): string | null;
export function validateThirdPartyAuthorDisplayName(
  rawName: unknown,
):
  | { ok: true; name: string }
  | { ok: false; error: string; code: string; params?: Record<string, string | number> };
export function buildInitialMetadataFormValues(
  plugin:
    | {
        author?: string;
        category?: string;
        tags?: string[];
        repository?: string;
        support?: string;
        summary?: string;
        localizations?: Record<string, { name?: string; summary?: string }>;
      }
    | null
    | undefined,
): MetadataEditorFormValues;
export function normalizeMetadataFormSnapshot(
  values: MetadataEditorFormValues,
): NormalizedMetadataFormSnapshot;
export function isMetadataFormDirty(
  initialValues: MetadataEditorFormValues,
  currentValues: MetadataEditorFormValues,
): boolean;
export function validateMetadataEditorForm(
  values: MetadataEditorFormValues,
): StructuredMetadataIssue[];
