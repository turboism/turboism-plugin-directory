import type { BrandLocale } from "./shell";

export const BRAND_LOCALES: readonly BrandLocale[];
export const DEFAULT_BRAND_DOCS_HREF: string;

export function normalizeBrandLocale(locale: unknown): BrandLocale;
export function resolveBrandDocsHref(locale?: BrandLocale | string, baseHref?: string): string;
export function resolveBrandNavHref(
  key: string,
  href: string,
  locale?: BrandLocale | string,
): string;
