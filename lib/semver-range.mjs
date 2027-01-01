// Zero-dependency strict Semver and half-open version range utilities shared by
// the browser-safe directory view layer and the server-side catalog v2 core.

export const RE_STRICT_VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
export const RE_HALF_OPEN_RANGE =
  /^\[(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*),(?:(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*))?\)$/;
export const RE_HOST_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;

/** Parse a strict MAJOR.MINOR.PATCH version, or null. */
export function parseStrictVersion(value) {
  if (typeof value !== "string" || !RE_STRICT_VERSION.test(value)) return null;
  return value.split(".").map(Number);
}

/** Compare two strict version arrays; negative when a < b. */
export function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/**
 * Validate a version range: exact strict version, bounded [a,b) with a < b, or unbounded [a,).
 * Returns { lower, upper:null, exact:true } for exact, { lower, upper, exact:false } for bounded,
 * { lower, upper:null, exact:false } for unbounded, or null.
 * Leading/trailing whitespace is rejected unless options?.trim === true.
 */
export function parseVersionRange(value, options) {
  if (typeof value !== "string") return null;
  const candidate = options?.trim === true ? value.trim() : value;
  const exact = parseStrictVersion(candidate);
  if (exact) return { lower: exact, upper: null, exact: true };
  const match = RE_HALF_OPEN_RANGE.exec(candidate);
  if (!match) return null;
  const lower = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (match[4] === undefined) {
    return { lower, upper: null, exact: false };
  }
  const upper = [Number(match[4]), Number(match[5]), Number(match[6])];
  if (compareVersions(lower, upper) >= 0) return null;
  return { lower, upper, exact: false };
}

/** True when a parsed range contains a parsed strict version. */
export function rangeContains(range, version) {
  if (range.exact === true || (range.exact === undefined && range.upper === null)) {
    return compareVersions(range.lower, version) === 0;
  }
  if (compareVersions(range.lower, version) > 0) return false;
  return range.upper === null || compareVersions(version, range.upper) < 0;
}
