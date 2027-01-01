export type SemverTuple = [number, number, number];

export interface ParsedVersionRange {
  lower: SemverTuple;
  upper: SemverTuple | null;
  exact: boolean;
}

export interface VersionRangeLike {
  lower: readonly [number, number, number];
  upper: readonly [number, number, number] | null;
  exact?: boolean;
}

export interface ParseVersionRangeOptions {
  trim?: boolean;
}

export const RE_STRICT_VERSION: RegExp;
export const RE_HALF_OPEN_RANGE: RegExp;
export const RE_HOST_VERSION: RegExp;

export function parseStrictVersion(value: unknown): SemverTuple | null;
export function compareVersions(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number;
export function parseVersionRange(
  value: unknown,
  options?: ParseVersionRangeOptions,
): ParsedVersionRange | null;
export function rangeContains(
  range: VersionRangeLike,
  version: readonly [number, number, number],
): boolean;
