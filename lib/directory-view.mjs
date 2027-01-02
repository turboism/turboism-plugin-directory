import {
  SYSTEM_PERMISSION_NAMESPACES,
  buildCompactPermissionSummary,
} from "./permissions/taxonomy.mjs";

export const CATALOG_LOCALES = ["en", "zh-Hans", "zh-Hant", "ja", "ko"];
export const PERMISSION_ACCESS_FILTERS = Object.freeze(["editor-only", "system"]);
const SYSTEM_PERMISSION_NAMESPACE_SET = new Set(SYSTEM_PERMISSION_NAMESPACES);

export function normalizePermissionAccessParam(rawAccess) {
  if (typeof rawAccess !== "string") return null;
  const trimmed = rawAccess.trim().toLowerCase();
  if (trimmed === "editor-only" || trimmed === "system") {
    return trimmed;
  }
  return null;
}

export function normalizePermissionNamespaceParams(rawNamespaces) {
  const candidates =
    typeof rawNamespaces === "string"
      ? [rawNamespaces]
      : Array.isArray(rawNamespaces)
        ? rawNamespaces
        : [];
  const seen = new Set();
  const normalized = [];
  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed || !SYSTEM_PERMISSION_NAMESPACE_SET.has(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized;
}

function resolvePluginPermissionSummary(plugin) {
  if (plugin?.permissionSummary && typeof plugin.permissionSummary === "object") {
    return plugin.permissionSummary;
  }
  if (Array.isArray(plugin?.releases)) {
    const activeReleases = plugin.releases.filter((release) => release?.status === "active");
    const recommended = selectRecommendedRelease(activeReleases);
    return buildCompactPermissionSummary(recommended?.permissions ?? plugin.permissions ?? []);
  }
  return buildCompactPermissionSummary(plugin?.permissions ?? []);
}

const FALLBACK_CHAINS = {
  en: ["en"],
  "zh-Hans": ["zh-Hans", "zh-Hant", "en"],
  "zh-Hant": ["zh-Hant", "zh-Hans", "en"],
  ja: ["ja", "en"],
  ko: ["ko", "en"],
};

function isTraditionalChineseTag(tag) {
  if (!tag) return false;
  const lower = tag.trim().toLowerCase().replace(/_/g, "-");
  return (
    lower === "zh-hant" ||
    lower.startsWith("zh-hant-") ||
    lower === "zh-tw" ||
    lower === "zh-hk" ||
    lower === "zh-mo"
  );
}

export function normalizeCatalogLocale(locale, browserHint) {
  if (!locale) return "en";
  const trimmed = locale.trim();
  if (trimmed === "zh-Hant" || isTraditionalChineseTag(trimmed)) return "zh-Hant";
  if (trimmed === "zh-Hans") return "zh-Hans";
  const lower = trimmed.toLowerCase().replace(/_/g, "-");
  if (lower === "zh" || lower.startsWith("zh-")) {
    return isTraditionalChineseTag(browserHint) ? "zh-Hant" : "zh-Hans";
  }
  if (lower === "ja" || lower.startsWith("ja-")) return "ja";
  if (lower === "ko" || lower.startsWith("ko-")) return "ko";
  return "en";
}

export function resolveLocalizedPlugin(plugin, locale, browserHint) {
  const target = normalizeCatalogLocale(locale, browserHint);
  const chain = FALLBACK_CHAINS[target];
  let resolvedName = "";
  let resolvedSummary = "";
  let matchedLocale = "en";

  for (const candidate of chain) {
    const entry =
      candidate === "en"
        ? (plugin.localizations?.en ?? { name: plugin.name, summary: plugin.summary })
        : plugin.localizations?.[candidate];
    if (!entry) continue;
    if (!resolvedName && typeof entry.name === "string" && entry.name.trim()) {
      resolvedName = entry.name;
      matchedLocale = candidate;
    }
    if (!resolvedSummary && typeof entry.summary === "string" && entry.summary.trim()) {
      resolvedSummary = entry.summary;
    }
    if (resolvedName && resolvedSummary) break;
  }

  return {
    name: resolvedName || plugin.name,
    summary: resolvedSummary || plugin.summary,
    locale: matchedLocale,
  };
}

const FRAMEWORK_FLOOR_PATTERN = /^\[([0-9]+\.[0-9]+\.[0-9]+),/;
const STRICT_VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const RE_STRICT_VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const RE_HALF_OPEN_RANGE =
  /^\[(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*),(?:(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*))?\)$/;
const RE_HOST_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const RE_CUBISM_MINOR = /^[0-9]+\.[0-9]+$/;
const RE_POSITIVE_CANONICAL_INT = /^[1-9][0-9]*$/;
const PRERELEASE_CHANNELS = ["beta", "nightly"];

export const DIRECTORY_PAGE_SIZE = 12;
const DIRECTORY_FIRST_PAGE = 1;
const DEFAULT_PAGINATION_SIBLING_COUNT = 1;
const PAGINATION_ELLIPSIS = "ellipsis";
const PAGINATION_EDGE_BOUNDARY_SLOTS = 5;
const PAGINATION_LEFT_ELLIPSIS_THRESHOLD = 3;
const PAGINATION_RIGHT_ELLIPSIS_OFFSET = 2;
const PAGINATION_SIDE_RANGE_PADDING = 2;

export const DIRECTORY_SORT_OPTIONS = Object.freeze([
  "published-desc",
  "downloads-desc",
  "likes-desc",
  "rating-desc",
  "name-asc",
  "name-desc",
  "published-asc",
  "downloads-asc",
  "likes-asc",
  "rating-asc",
]);

const DIRECTORY_SORT_ALIASES = Object.freeze({
  newest: "published-desc",
  downloads: "downloads-desc",
  likes: "likes-desc",
  rating: "rating-desc",
  name: "name-asc",
});

export function normalizeDirectorySort(sortBy) {
  if (typeof sortBy !== "string") return "published-desc";
  const trimmed = sortBy.trim();
  if (DIRECTORY_SORT_OPTIONS.includes(trimmed)) return trimmed;
  if (Object.hasOwn(DIRECTORY_SORT_ALIASES, trimmed)) {
    return DIRECTORY_SORT_ALIASES[trimmed];
  }
  return "published-desc";
}

/** Normalizes a page query value to a positive safe integer, defaulting to page 1. */
export function normalizeDirectoryPage(rawPage) {
  if (typeof rawPage === "number") {
    return Number.isSafeInteger(rawPage) && rawPage >= DIRECTORY_FIRST_PAGE
      ? rawPage
      : DIRECTORY_FIRST_PAGE;
  }
  if (typeof rawPage !== "string") {
    return DIRECTORY_FIRST_PAGE;
  }
  const trimmed = rawPage.trim();
  if (!RE_POSITIVE_CANONICAL_INT.test(trimmed)) {
    return DIRECTORY_FIRST_PAGE;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= DIRECTORY_FIRST_PAGE
    ? parsed
    : DIRECTORY_FIRST_PAGE;
}

/** Slices directory items into a clamped page window with 1-indexed range metadata. */
export function paginateDirectoryItems(
  entries,
  requestedPage = DIRECTORY_FIRST_PAGE,
  pageSize = DIRECTORY_PAGE_SIZE,
) {
  const list = Array.isArray(entries) ? entries : [];
  const safePageSize =
    typeof pageSize === "number" && Number.isSafeInteger(pageSize) && pageSize >= 1
      ? pageSize
      : DIRECTORY_PAGE_SIZE;
  const totalItems = list.length;
  const totalPages = Math.max(DIRECTORY_FIRST_PAGE, Math.ceil(totalItems / safePageSize));
  const page = Math.min(normalizeDirectoryPage(requestedPage), totalPages);
  const startIndex = totalItems === 0 ? 0 : (page - DIRECTORY_FIRST_PAGE) * safePageSize;
  const endIndex = Math.min(startIndex + safePageSize, totalItems);
  return {
    items: list.slice(startIndex, endIndex),
    page,
    pageSize: safePageSize,
    totalItems,
    totalPages,
    startItem: totalItems === 0 ? 0 : startIndex + 1,
    endItem: endIndex,
    hasPrevious: page > DIRECTORY_FIRST_PAGE,
    hasNext: page < totalPages,
  };
}

function createNumberRange(start, end) {
  const result = [];
  for (let value = start; value <= end; value += 1) {
    result.push(value);
  }
  return result;
}

/** Computes compact page numbers with ellipsis gaps while preserving stable slot count. */
export function buildPaginationItems(
  currentPage,
  totalPages,
  siblingCount = DEFAULT_PAGINATION_SIBLING_COUNT,
) {
  const safeTotal =
    typeof totalPages === "number" && Number.isSafeInteger(totalPages) && totalPages >= 1
      ? totalPages
      : DIRECTORY_FIRST_PAGE;
  const safeSiblings =
    typeof siblingCount === "number" && Number.isSafeInteger(siblingCount) && siblingCount >= 0
      ? siblingCount
      : DEFAULT_PAGINATION_SIBLING_COUNT;
  const safeCurrent = Math.min(normalizeDirectoryPage(currentPage), safeTotal);
  const maxCompactSlots = PAGINATION_EDGE_BOUNDARY_SLOTS + safeSiblings * 2;

  if (safeTotal <= maxCompactSlots) {
    return createNumberRange(DIRECTORY_FIRST_PAGE, safeTotal);
  }

  const leftSibling = Math.max(safeCurrent - safeSiblings, DIRECTORY_FIRST_PAGE);
  const rightSibling = Math.min(safeCurrent + safeSiblings, safeTotal);
  const showLeftEllipsis = leftSibling > PAGINATION_LEFT_ELLIPSIS_THRESHOLD;
  const showRightEllipsis = rightSibling < safeTotal - PAGINATION_RIGHT_ELLIPSIS_OFFSET;
  const sideItemCount = PAGINATION_SIDE_RANGE_PADDING + safeSiblings * 2 + DIRECTORY_FIRST_PAGE;

  if (!showLeftEllipsis && showRightEllipsis) {
    return [
      ...createNumberRange(DIRECTORY_FIRST_PAGE, sideItemCount),
      PAGINATION_ELLIPSIS,
      safeTotal,
    ];
  }
  if (showLeftEllipsis && !showRightEllipsis) {
    return [
      DIRECTORY_FIRST_PAGE,
      PAGINATION_ELLIPSIS,
      ...createNumberRange(safeTotal - sideItemCount + 1, safeTotal),
    ];
  }
  return [
    DIRECTORY_FIRST_PAGE,
    PAGINATION_ELLIPSIS,
    ...createNumberRange(leftSibling, rightSibling),
    PAGINATION_ELLIPSIS,
    safeTotal,
  ];
}

function extractCubismMinor(version) {
  if (typeof version !== "string") return null;
  const trimmed = version.trim();
  if (RE_CUBISM_MINOR.test(trimmed)) return trimmed;
  if (!RE_HOST_VERSION.test(trimmed)) return null;
  const [major, minor] = trimmed.split(".");
  return `${major}.${minor}`;
}

function compareCubismMinorsDesc(a, b) {
  const [aMaj, aMin] = a.split(".").map((part) => Number.parseInt(part, 10));
  const [bMaj, bMin] = b.split(".").map((part) => Number.parseInt(part, 10));
  if (bMaj !== aMaj) return bMaj - aMaj;
  if (bMin !== aMin) return bMin - aMin;
  return b.localeCompare(a);
}

export function normalizeTurboismApiParam(rawVersion) {
  if (typeof rawVersion !== "string") return null;
  const trimmed = rawVersion.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/^[vV]/, "");
  return RE_STRICT_VERSION.test(stripped) ? stripped : null;
}

function parseStrictSemver(value) {
  if (typeof value !== "string" || !RE_STRICT_VERSION.test(value)) return null;
  return value.split(".").map(Number);
}

function compareSemverTuples(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function parseVersionRange(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const exact = parseStrictSemver(trimmed);
  if (exact) return { lower: exact, upper: null, exact: true };
  const match = RE_HALF_OPEN_RANGE.exec(trimmed);
  if (!match) return null;
  const lower = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (match[4] === undefined) {
    return { lower, upper: null, exact: false };
  }
  const upper = [Number(match[4]), Number(match[5]), Number(match[6])];
  if (compareSemverTuples(lower, upper) >= 0) return null;
  return { lower, upper, exact: false };
}

function rangeContains(range, version) {
  if (range.exact === true || (range.exact === undefined && range.upper === null)) {
    return compareSemverTuples(range.lower, version) === 0;
  }
  if (compareSemverTuples(range.lower, version) > 0) return false;
  return range.upper === null || compareSemverTuples(version, range.upper) < 0;
}

function releaseMatchesHostCompat(target, cubismVersion, parsedTurboismApi, cubismMinor = null) {
  if (parsedTurboismApi !== null) {
    const range = parseVersionRange(target?.turboismApi);
    if (range === null || !rangeContains(range, parsedTurboismApi)) {
      return false;
    }
  }
  if (cubismVersion !== null) {
    if (target?.requiresCubism !== false) {
      const versions = Array.isArray(target?.cubismVersions) ? target.cubismVersions : [];
      if (!versions.includes(cubismVersion)) {
        return false;
      }
    }
  }
  if (cubismMinor !== null) {
    if (target?.requiresCubism !== false) {
      const versions = Array.isArray(target?.cubismVersions) ? target.cubismVersions : [];
      const prefix = `${cubismMinor}.`;
      const matched = versions.some(
        (version) =>
          typeof version === "string" && (version === cubismMinor || version.startsWith(prefix)),
      );
      if (!matched) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Extracts the inclusive lower bound of an API requirement. A half-open range
 * such as "[0.67.0,1.0.0)" yields its lower bound; an exact version yields
 * itself. Returns null when the requirement carries no comparable bound.
 */
export function frameworkFloorOf(turboismApi) {
  const text = (turboismApi ?? "").trim();
  const rangeMatch = FRAMEWORK_FLOOR_PATTERN.exec(text);
  if (rangeMatch) return rangeMatch[1];
  return STRICT_VERSION_PATTERN.test(text) ? text : null;
}

/**
 * Selects the release the directory advertises. A stable release wins so that a
 * visitor without a preview framework still sees a version they can install;
 * preview-only plugins fall back to their newest release.
 */
export function selectRecommendedRelease(activeReleases) {
  if (!activeReleases || activeReleases.length === 0) return null;
  const sortedDesc = [...activeReleases].sort((a, b) =>
    compareStrictVersions(b.version, a.version),
  );
  const stable = sortedDesc.filter((release) => release.channel === "stable");
  return stable.length > 0 ? stable[0] : sortedDesc[0];
}

const BETA_PRERELEASE_PATTERN = /-beta\.([0-9]+)$/;

/**
 * Formats a plugin release version as a plain version string without channel
 * suffixes, because plugin descriptors carry no channel metadata.
 */
export function formatPluginVersionLabel(version) {
  return version ? String(version) : "";
}

/**
 * Normalizes a framework prerelease version for display, shortening
 * "-beta.N" to ".bN" (for example "0.68.1-beta.11" -> "0.68.1.b11").
 */
export function formatFrameworkHeadLabel(version) {
  if (!version) return "";
  return String(version).replace(BETA_PRERELEASE_PATTERN, ".b$1");
}

/**
 * Renders the framework requirement badge. The stable channel answers with an
 * open-ended floor ("0.67.0+"). A prerelease-only answer names the exact build
 * because the plain version does not exist on that channel yet.
 */
export function formatFrameworkRequirement(floor, channelHeads = {}) {
  if (!floor) return null;
  const stableHead = channelHeads.stable;
  if (stableHead && compareStrictVersions(stableHead, floor) >= 0) {
    return { label: `${floor}+`, kind: "stable" };
  }
  for (const channel of PRERELEASE_CHANNELS) {
    const head = channelHeads[channel];
    if (!head) continue;
    if (compareStrictVersions(head, floor) >= 0) {
      const label = channel === "beta" ? formatFrameworkHeadLabel(head) : head;
      return { label, kind: channel };
    }
  }
  return { label: `${floor}+`, kind: "unknown" };
}

function parseVersionParts(version) {
  const parts = version.split(".").map((part) => Number.parseInt(part, 10));
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

function compareStrictVersions(a, b) {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function mapRelease(release) {
  const entry = {
    version: release.version,
    channel: release.channel,
    status: release.status,
    publishedAt: release.publishedAt,
    category: release.category,
    tags: [...release.tags],
    turboismApi: release.turboismApi,
    requiresCubism: release.requiresCubism,
    cubismVersions: [...release.cubismVersions],
    platforms: [...release.platforms],
    dependencies: release.dependencies.map((dep) => ({ ...dep })),
    permissions: release.permissions.map((perm) => ({ ...perm })),
    releaseUrl: release.releaseUrl,
    downloadUrl: release.artifact.url,
    fileName: release.artifact.fileName,
    sha256: release.artifact.sha256,
    descriptorSha256: release.artifact.descriptorSha256,
    size: release.artifact.size,
    hotReload: Boolean(release.hotReload),
    runtime: release.runtime === "python" ? "python" : "java",
  };
  if (release.requiresPython !== undefined) {
    entry.requiresPython = release.requiresPython;
  }
  if (release.sourceRevision !== undefined) {
    entry.sourceRevision = release.sourceRevision;
  }
  return entry;
}

export function collectAvailableTags(entries) {
  return [...new Set(entries.flatMap((plugin) => plugin.tags))].sort();
}

export function collectAvailableCategories(entries) {
  return [...new Set(entries.map((plugin) => plugin.category).filter(Boolean))].sort();
}

export function collectAvailableCubismVersions(entries) {
  const versions = new Set();
  for (const plugin of entries ?? []) {
    if (Array.isArray(plugin.releases)) {
      for (const release of plugin.releases) {
        if (release?.status !== "active") continue;
        for (const version of release.cubismVersions ?? []) {
          if (typeof version === "string" && RE_HOST_VERSION.test(version)) {
            versions.add(version);
          }
        }
      }
      continue;
    }
    if (Array.isArray(plugin.compatibility)) {
      for (const compat of plugin.compatibility) {
        for (const version of compat?.cubismVersions ?? []) {
          if (typeof version === "string" && RE_HOST_VERSION.test(version)) {
            versions.add(version);
          }
        }
      }
      continue;
    }
    for (const version of plugin.cubismVersions ?? []) {
      if (typeof version === "string" && RE_HOST_VERSION.test(version)) {
        versions.add(version);
      }
    }
  }
  return [...versions].sort((a, b) => {
    const byVersion = compareStrictVersions(b, a);
    if (byVersion !== 0) return byVersion;
    return b.localeCompare(a);
  });
}

export function collectCubismMinorCounts(entries) {
  const explicitCounts = new Map();
  let independentCount = 0;

  for (const plugin of entries ?? []) {
    const targets = Array.isArray(plugin.releases)
      ? plugin.releases.filter((release) => release?.status === "active")
      : Array.isArray(plugin.compatibility)
        ? plugin.compatibility
        : [plugin];

    const isIndependent = targets.some((target) => target?.requiresCubism === false);
    if (isIndependent) {
      independentCount += 1;
    }

    const pluginMinors = new Set();
    for (const target of targets) {
      for (const version of target?.cubismVersions ?? []) {
        const minor = extractCubismMinor(version);
        if (minor) pluginMinors.add(minor);
      }
    }
    for (const minor of pluginMinors) {
      explicitCounts.set(minor, (explicitCounts.get(minor) ?? 0) + (isIndependent ? 0 : 1));
    }
  }

  return [...explicitCounts.entries()]
    .map(([version, explicitCount]) => ({
      version,
      count: explicitCount + independentCount,
    }))
    .sort((a, b) => compareCubismMinorsDesc(a.version, b.version));
}

export function sortPlugins(
  entries,
  sortBy = "published-desc",
  { metricsById = {}, locale = "en" } = {},
) {
  const normalizedSort = normalizeDirectorySort(sortBy);
  const ascending = normalizedSort.endsWith("-asc");
  const field = normalizedSort.slice(0, normalizedSort.lastIndexOf("-"));
  const idAsc = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const publishedDesc = (a, b) => {
    const byDate = (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "");
    return byDate !== 0 ? byDate : idAsc(a, b);
  };
  const metricCountOf = (entry, metricField) => {
    const raw = metricsById?.[entry.id]?.[metricField];
    return typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
  };
  const ratingInfoOf = (entry) => {
    const metric = metricsById?.[entry.id];
    const count =
      typeof metric?.ratingCount === "number" &&
      Number.isFinite(metric.ratingCount) &&
      metric.ratingCount > 0
        ? metric.ratingCount
        : 0;
    if (count <= 0) return { count: 0, average: null };
    if (typeof metric?.ratingAverage === "number" && Number.isFinite(metric.ratingAverage)) {
      return { count, average: metric.ratingAverage };
    }
    const sum =
      typeof metric?.ratingSum === "number" && Number.isFinite(metric.ratingSum)
        ? metric.ratingSum
        : 0;
    return { count, average: sum / count };
  };
  const nameKeyCache = new Map();
  const nameKeyOf = (entry) => {
    if (nameKeyCache.has(entry.id)) return nameKeyCache.get(entry.id);
    const key = resolveLocalizedPlugin(entry, locale).name.normalize("NFKC").toLowerCase();
    nameKeyCache.set(entry.id, key);
    return key;
  };
  if (field === "rating") {
    return [...entries].sort((a, b) => {
      const ra = ratingInfoOf(a);
      const rb = ratingInfoOf(b);
      const aRated = ra.count > 0 && ra.average !== null;
      const bRated = rb.count > 0 && rb.average !== null;
      // Always place unrated plugins after rated plugins regardless of sort direction.
      if (aRated !== bRated) return aRated ? -1 : 1;
      if (aRated && bRated) {
        const diff = (ra.average - rb.average) * (ascending ? 1 : -1);
        if (diff !== 0) return diff;
        if (rb.count !== ra.count) return rb.count - ra.count;
      }
      return publishedDesc(a, b);
    });
  }
  const primaryComparators = {
    published: (a, b) => (a.publishedAt ?? "").localeCompare(b.publishedAt ?? ""),
    downloads: (a, b) => metricCountOf(a, "downloads") - metricCountOf(b, "downloads"),
    likes: (a, b) => metricCountOf(a, "likes") - metricCountOf(b, "likes"),
    name: (a, b) => {
      const aName = nameKeyOf(a);
      const bName = nameKeyOf(b);
      return aName < bName ? -1 : aName > bName ? 1 : 0;
    },
  };
  const primaryCompare = primaryComparators[field] ?? primaryComparators.published;

  return [...entries].sort((a, b) => {
    const primary = primaryCompare(a, b) * (ascending ? 1 : -1);
    return primary !== 0 ? primary : publishedDesc(a, b);
  });
}

export function collectCategoryCounts(entries) {
  const counts = new Map();
  for (const plugin of entries) {
    if (!plugin.category) continue;
    counts.set(plugin.category, (counts.get(plugin.category) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) =>
      b.count !== a.count ? b.count - a.count : a.category.localeCompare(b.category),
    );
}

export function collectTagCounts(entries) {
  const counts = new Map();
  for (const plugin of entries) {
    const seen = new Set(plugin.tags ?? []);
    for (const tag of seen) {
      if (!tag) continue;
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.tag.localeCompare(b.tag)));
}

export function collectFacetTagCounts(allEntries, filteredEntries, selectedTag = null) {
  const activeTags = normalizeSelectedTags(selectedTag);
  const selectedSet = new Set(activeTags);
  const allTags = new Set(activeTags);

  for (const plugin of allEntries) {
    for (const tag of plugin.tags ?? []) {
      if (tag) allTags.add(tag);
    }
  }

  const filteredCounts = new Map();
  for (const plugin of filteredEntries) {
    const seen = new Set(plugin.tags ?? []);
    for (const tag of seen) {
      if (!tag) continue;
      filteredCounts.set(tag, (filteredCounts.get(tag) ?? 0) + 1);
    }
  }

  return [...allTags]
    .map((tag) => ({ tag, count: filteredCounts.get(tag) ?? 0 }))
    .sort((a, b) => {
      const aSelected = selectedSet.has(a.tag);
      const bSelected = selectedSet.has(b.tag);
      if (aSelected !== bSelected) return aSelected ? -1 : 1;
      if (b.count !== a.count) return b.count - a.count;
      return a.tag.localeCompare(b.tag);
    });
}

function formatCubismRangeValue(release) {
  if (!release?.requiresCubism || !release.cubismVersions || release.cubismVersions.length === 0) {
    return null;
  }
  const minors = [
    ...new Set(release.cubismVersions.map((v) => v.split(".").slice(0, 2).join("."))),
  ];
  return minors.length === 1 ? minors[0] : `${minors[0]}–${minors[minors.length - 1]}`;
}

function permissionKey(perm) {
  return `${perm.id}\0${perm.scope}`;
}

function dependencyKey(dep) {
  return `${dep.id}\0${dep.version}\0${dep.type}`;
}

/**
 * Compares a selected release against the recommended (latest) release across
 * framework requirement, Cubism support, permissions, dependencies, and SHA-256.
 */
export function comparePluginReleases(selectedRelease, latestRelease, channelHeads = {}) {
  const selectedFloor = frameworkFloorOf(selectedRelease.turboismApi);
  const latestFloor = frameworkFloorOf(latestRelease.turboismApi);
  const selectedReq = formatFrameworkRequirement(selectedFloor, channelHeads);
  const latestReq = formatFrameworkRequirement(latestFloor, channelHeads);
  const frameworkSelectedLabel = selectedReq?.label ?? selectedRelease.turboismApi ?? "-";
  const frameworkLatestLabel = latestReq?.label ?? latestRelease.turboismApi ?? "-";

  const selectedCubismRange = formatCubismRangeValue(selectedRelease);
  const latestCubismRange = formatCubismRangeValue(latestRelease);
  const selectedCubismVersions = selectedRelease.requiresCubism
    ? [...(selectedRelease.cubismVersions ?? [])]
    : [];
  const latestCubismVersions = latestRelease.requiresCubism
    ? [...(latestRelease.cubismVersions ?? [])]
    : [];
  const cubismChanged =
    Boolean(selectedRelease.requiresCubism) !== Boolean(latestRelease.requiresCubism) ||
    selectedCubismVersions.join(",") !== latestCubismVersions.join(",");

  const selectedPerms = selectedRelease.permissions ?? [];
  const latestPerms = latestRelease.permissions ?? [];
  const selectedPermKeys = new Set(selectedPerms.map(permissionKey));
  const latestPermKeys = new Set(latestPerms.map(permissionKey));
  const permissionsChanged =
    selectedPermKeys.size !== latestPermKeys.size ||
    [...selectedPermKeys].some((key) => !latestPermKeys.has(key));

  const selectedDeps = selectedRelease.dependencies ?? [];
  const latestDeps = latestRelease.dependencies ?? [];
  const selectedDepKeys = new Set(selectedDeps.map(dependencyKey));
  const latestDepKeys = new Set(latestDeps.map(dependencyKey));
  const dependenciesChanged =
    selectedDepKeys.size !== latestDepKeys.size ||
    [...selectedDepKeys].some((key) => !latestDepKeys.has(key));

  const sha256Changed = selectedRelease.sha256 !== latestRelease.sha256;

  return {
    frameworkFloor: {
      selected: frameworkSelectedLabel,
      latest: frameworkLatestLabel,
      selectedApi: selectedRelease.turboismApi,
      latestApi: latestRelease.turboismApi,
      changed:
        frameworkSelectedLabel !== frameworkLatestLabel ||
        selectedRelease.turboismApi !== latestRelease.turboismApi,
    },
    cubism: {
      selectedRange: selectedCubismRange,
      latestRange: latestCubismRange,
      selectedVersions: selectedCubismVersions,
      latestVersions: latestCubismVersions,
      changed: cubismChanged,
    },
    permissions: {
      selected: selectedPerms,
      latest: latestPerms,
      addedInLatest: latestPerms.filter((perm) => !selectedPermKeys.has(permissionKey(perm))),
      removedInLatest: selectedPerms.filter((perm) => !latestPermKeys.has(permissionKey(perm))),
      changed: permissionsChanged,
    },
    dependencies: {
      selected: selectedDeps,
      latest: latestDeps,
      addedInLatest: latestDeps.filter((dep) => !selectedDepKeys.has(dependencyKey(dep))),
      removedInLatest: selectedDeps.filter((dep) => !latestDepKeys.has(dependencyKey(dep))),
      changed: dependenciesChanged,
    },
    sha256: {
      selected: selectedRelease.sha256,
      latest: latestRelease.sha256,
      selectedFileName: selectedRelease.fileName,
      latestFileName: latestRelease.fileName,
      changed: sha256Changed,
    },
  };
}

export function projectCatalogToDirectory(catalog, generationId = "00000001") {
  const plugins = [];

  for (const rawPlugin of catalog.plugins ?? []) {
    const activeReleases = (rawPlugin.releases ?? []).filter(
      (release) => release.status === "active",
    );
    if (activeReleases.length === 0) continue;

    const sortedActiveDesc = [...activeReleases].sort((a, b) =>
      compareStrictVersions(b.version, a.version),
    );
    const latest = sortedActiveDesc[0];

    const localizations = {
      en: { name: rawPlugin.name, summary: rawPlugin.summary },
    };
    for (const locale of ["zh-Hans", "zh-Hant", "ja", "ko"]) {
      const item = rawPlugin.localizations?.[locale];
      if (item && typeof item.name === "string" && typeof item.summary === "string") {
        localizations[locale] = { name: item.name, summary: item.summary };
      }
    }

    const mappedLatest = mapRelease(latest);
    const mappedRecommended = mapRelease(selectRecommendedRelease(sortedActiveDesc));
    const entry = {
      id: rawPlugin.id,
      slug: rawPlugin.slug,
      name: rawPlugin.name,
      summary: rawPlugin.summary,
      localizations,
      trust: rawPlugin.trust,
      author: rawPlugin.author,
      license: rawPlugin.license,
      repository: rawPlugin.repository,
      support: rawPlugin.support,
      category: mappedLatest.category,
      tags: mappedLatest.tags,
      latestVersion: mappedLatest.version,
      channel: mappedLatest.channel,
      recommendedVersion: mappedRecommended.version,
      recommendedChannel: mappedRecommended.channel,
      recommendedDownloadUrl: mappedRecommended.downloadUrl,
      recommendedReleaseUrl: mappedRecommended.releaseUrl,
      frameworkFloor: frameworkFloorOf(mappedRecommended.turboismApi),
      publishedAt: mappedLatest.publishedAt,
      turboismApi: mappedLatest.turboismApi,
      requiresCubism: mappedLatest.requiresCubism,
      cubismVersions: mappedLatest.cubismVersions,
      platforms: mappedLatest.platforms,
      dependencies: mappedLatest.dependencies,
      permissions: mappedLatest.permissions,
      releaseUrl: mappedLatest.releaseUrl,
      downloadUrl: mappedLatest.downloadUrl,
      fileName: mappedLatest.fileName,
      sha256: mappedLatest.sha256,
      descriptorSha256: mappedLatest.descriptorSha256,
      size: mappedLatest.size,
      hotReload: mappedLatest.hotReload,
      runtime: mappedLatest.runtime,
      releases: sortedActiveDesc.map(mapRelease),
      verifiedRelease: mappedLatest.version,
      verifiedAgainst: mappedLatest.turboismApi,
      verifiedOn: mappedLatest.publishedAt.slice(0, 10),
      checksum: mappedLatest.sha256,
      verification: "verified",
    };
    if (mappedLatest.requiresPython !== undefined) {
      entry.requiresPython = mappedLatest.requiresPython;
    }
    if (mappedLatest.sourceRevision !== undefined) {
      entry.sourceRevision = mappedLatest.sourceRevision;
    }
    plugins.push(entry);
  }

  plugins.sort((a, b) => {
    const byDate = b.publishedAt.localeCompare(a.publishedAt);
    if (byDate !== 0) return byDate;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return {
    generationId,
    catalogVersion: catalog.catalogVersion,
    publishedAt: catalog.publishedAt,
    plugins,
    availableTags: collectAvailableTags(plugins),
    availableCategories: collectAvailableCategories(plugins),
  };
}

function normalizeSelectedTags(selectedTag) {
  if (typeof selectedTag === "string") {
    const trimmed = selectedTag.trim();
    return trimmed ? [trimmed] : [];
  }
  if (!Array.isArray(selectedTag)) {
    return [];
  }
  const seen = new Set();
  const normalized = [];
  for (const raw of selectedTag) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized;
}

const pluginSearchTermsCache = new WeakMap();

function buildPluginSearchTerms(plugin, normalizedLocale) {
  const localized = resolveLocalizedPlugin(plugin, normalizedLocale);
  const terms = [];
  const seen = new Set();
  const addTerm = (text) => {
    if (typeof text !== "string" || !text) return;
    const normalizedTerm = text.normalize("NFKC").toLowerCase();
    if (!normalizedTerm || seen.has(normalizedTerm)) return;
    seen.add(normalizedTerm);
    terms.push(normalizedTerm);
  };

  addTerm(plugin.id);
  addTerm(plugin.slug);
  addTerm(plugin.name);
  addTerm(plugin.summary);
  addTerm(localized.name);
  addTerm(localized.summary);
  if (plugin.localizations && typeof plugin.localizations === "object") {
    for (const item of Object.values(plugin.localizations)) {
      if (!item) continue;
      addTerm(item.name);
      addTerm(item.summary);
    }
  }
  addTerm(plugin.author);
  if (Array.isArray(plugin.authorAliases)) {
    for (const alias of plugin.authorAliases) {
      addTerm(alias);
    }
  }
  addTerm(plugin.category);
  addTerm(plugin.latestVersion);
  if (Array.isArray(plugin.tags)) {
    for (const tag of plugin.tags) {
      addTerm(tag);
    }
  }
  if (Array.isArray(plugin.cubismVersions)) {
    for (const version of plugin.cubismVersions) {
      addTerm(version);
    }
  }
  return Object.freeze(terms);
}

function getPluginSearchTerms(plugin, locale) {
  const normalizedLocale =
    typeof locale === "string" && Object.hasOwn(FALLBACK_CHAINS, locale)
      ? locale
      : normalizeCatalogLocale(locale);
  let localeCache = pluginSearchTermsCache.get(plugin);
  if (localeCache === undefined) {
    localeCache = new Map();
    pluginSearchTermsCache.set(plugin, localeCache);
  }
  let terms = localeCache.get(normalizedLocale);
  if (terms === undefined) {
    terms = buildPluginSearchTerms(plugin, normalizedLocale);
    localeCache.set(normalizedLocale, terms);
  }
  return terms;
}

function matchesAnySearchTerm(terms, normalizedQuery) {
  for (let i = 0; i < terms.length; i += 1) {
    if (terms[i].includes(normalizedQuery)) return true;
  }
  return false;
}

const OFFICIAL_PUBLISHER_AUTHOR_SLUG = "turboism";

function matchesSelectedAuthor(plugin, selectedAuthor) {
  if (!selectedAuthor) return true;
  const trimmed = String(selectedAuthor).trim();
  if (!trimmed) return true;
  if (plugin.author === trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (typeof plugin.author === "string" && plugin.author.trim().toLowerCase() === lower) {
    return true;
  }
  if (Array.isArray(plugin.authorAliases)) {
    for (let i = 0; i < plugin.authorAliases.length; i += 1) {
      const alias = plugin.authorAliases[i];
      if (typeof alias === "string" && alias.trim().toLowerCase() === lower) {
        return true;
      }
    }
  }
  if (
    typeof plugin.catalogAuthor === "string" &&
    plugin.catalogAuthor.trim().toLowerCase() === lower
  ) {
    return true;
  }
  if (
    typeof plugin.publisherSlug === "string" &&
    plugin.publisherSlug.trim().toLowerCase() === lower
  ) {
    return true;
  }
  if (
    typeof plugin.verifiedOwnerLogin === "string" &&
    plugin.verifiedOwnerLogin.trim().toLowerCase() === lower
  ) {
    return true;
  }
  if (plugin.trust === "official" && lower === OFFICIAL_PUBLISHER_AUTHOR_SLUG) {
    return true;
  }
  return false;
}

export function filterPlugins(
  entries,
  query,
  selectedTag = null,
  selectedCategory = null,
  locale = "en",
  selectedAuthor = null,
  selectedLicense = null,
  selectedTrust = null,
  selectedRuntime = null,
  {
    cubismVersion = null,
    turboismApi = null,
    selectedCubism = null,
    likedOnly = false,
    likedIds = null,
    permissionAccess = null,
    permissionNamespaces = null,
  } = {},
) {
  const normalized = query.normalize("NFKC").trim().toLowerCase();
  const normalizedLocale = normalized ? normalizeCatalogLocale(locale) : "en";
  const activeTags = normalizeSelectedTags(selectedTag);
  const activePermissionAccess = normalizePermissionAccessParam(permissionAccess);
  const activePermissionNamespaces = normalizePermissionNamespaceParams(permissionNamespaces);
  const hasPermissionFilter =
    activePermissionAccess !== null || activePermissionNamespaces.length > 0;
  const activeLikedOnly = Boolean(likedOnly);
  let activeLikedIds = null;
  if (activeLikedOnly) {
    if (likedIds instanceof Set) {
      activeLikedIds = likedIds;
    } else if (likedIds && typeof likedIds[Symbol.iterator] === "function") {
      activeLikedIds = new Set(likedIds);
    } else {
      activeLikedIds = new Set();
    }
    if (activeLikedIds.size === 0) {
      return [];
    }
  }
  const activeCubismVersion =
    typeof cubismVersion === "string" && cubismVersion.trim() ? cubismVersion.trim() : null;
  const trimmedCubismMinor = typeof selectedCubism === "string" ? selectedCubism.trim() : "";
  const activeCubismMinor = RE_CUBISM_MINOR.test(trimmedCubismMinor) ? trimmedCubismMinor : null;
  const activeTurboismApi =
    typeof turboismApi === "string" && turboismApi.trim() ? turboismApi.trim() : null;
  const normalizedTurboismApi = activeTurboismApi
    ? normalizeTurboismApiParam(activeTurboismApi)
    : null;
  const parsedTurboismApi = normalizedTurboismApi ? parseStrictSemver(normalizedTurboismApi) : null;
  if (activeTurboismApi !== null && parsedTurboismApi === null) {
    return [];
  }
  const hasHostCompatFilter =
    activeCubismVersion !== null || activeCubismMinor !== null || parsedTurboismApi !== null;

  return entries.filter((plugin) => {
    if (activeLikedIds && !activeLikedIds.has(plugin.id)) return false;
    if (selectedTrust && plugin.trust !== selectedTrust) return false;
    if (selectedRuntime && (plugin.runtime ?? "java") !== selectedRuntime) return false;
    if (activeTags.length > 0) {
      const pluginTags = Array.isArray(plugin.tags) ? plugin.tags : [];
      if (!activeTags.every((tag) => pluginTags.includes(tag))) return false;
    }
    if (selectedCategory && plugin.category !== selectedCategory) return false;
    if (selectedAuthor && !matchesSelectedAuthor(plugin, selectedAuthor)) return false;
    if (selectedLicense && plugin.license !== selectedLicense) return false;
    if (hasPermissionFilter) {
      const summary = resolvePluginPermissionSummary(plugin);
      if (activePermissionAccess === "editor-only" && summary.hasSystemAccess) return false;
      if (activePermissionAccess === "system" && !summary.hasSystemAccess) return false;
      if (activePermissionNamespaces.length > 0) {
        const pluginNamespaces = Array.isArray(summary.systemNamespaces)
          ? summary.systemNamespaces
          : [];
        if (!activePermissionNamespaces.every((ns) => pluginNamespaces.includes(ns))) {
          return false;
        }
      }
    }
    if (hasHostCompatFilter) {
      if (Array.isArray(plugin.releases)) {
        const hasCompatibleRelease = plugin.releases.some(
          (release) =>
            release?.status === "active" &&
            releaseMatchesHostCompat(
              release,
              activeCubismVersion,
              parsedTurboismApi,
              activeCubismMinor,
            ),
        );
        if (!hasCompatibleRelease) return false;
      } else if (Array.isArray(plugin.compatibility)) {
        const hasCompatibleEntry = plugin.compatibility.some((compat) =>
          releaseMatchesHostCompat(
            compat,
            activeCubismVersion,
            parsedTurboismApi,
            activeCubismMinor,
          ),
        );
        if (!hasCompatibleEntry) return false;
      } else if (
        !releaseMatchesHostCompat(plugin, activeCubismVersion, parsedTurboismApi, activeCubismMinor)
      ) {
        return false;
      }
    }
    if (!normalized) return true;

    const searchTerms = getPluginSearchTerms(plugin, normalizedLocale);
    return matchesAnySearchTerm(searchTerms, normalized);
  });
}

const DIRECTORY_HOST_REPO_OWNER = "turboism";
const DIRECTORY_HOST_REPO_NAME = "turboism-plugin-directory";
const OFFICIAL_BRAND_HOST = "turboism.dev";
const OFFICIAL_BRAND_HOST_SUFFIX = ".turboism.dev";
const GITHUB_HOST = "github.com";

/**
 * Resolves a plugin homepage or support URL for display, returning null when the
 * value is absent or points to a placeholder/directory-host fallback on third-party entries.
 */
export function resolveExternalPluginLink(
  rawUrl,
  { trust = "reviewed-third-party", verifiedOwnerLogin = null } = {},
) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;

  if (trust !== "official") {
    const host = parsed.hostname.toLowerCase();
    if (host === OFFICIAL_BRAND_HOST || host.endsWith(OFFICIAL_BRAND_HOST_SUFFIX)) {
      return null;
    }
    if (host === GITHUB_HOST) {
      const segments = parsed.pathname.split("/").filter(Boolean);
      if (
        segments.length >= 2 &&
        segments[0].toLowerCase() === DIRECTORY_HOST_REPO_OWNER &&
        segments[1].toLowerCase() === DIRECTORY_HOST_REPO_NAME
      ) {
        return null;
      }
      if (
        segments.length === 1 &&
        typeof verifiedOwnerLogin === "string" &&
        verifiedOwnerLogin.trim().length > 0 &&
        segments[0].toLowerCase() === verifiedOwnerLogin.trim().toLowerCase()
      ) {
        return null;
      }
    }
  }

  return parsed.href;
}

const ALLOWED_DIRECTORY_QUERY_KEYS = new Set([
  "q",
  "sort",
  "page",
  "cubism",
  "cubismVersion",
  "turboismApi",
  "trust",
  "runtime",
  "category",
  "tag",
  "author",
  "license",
  "liked",
  "access",
  "perm",
]);

export function sanitizeDirectoryQueryString(rawQuery) {
  if (typeof rawQuery !== "string") return "";
  const stripped = rawQuery.trim().replace(/^\?+/, "");
  if (!stripped) return "";
  const input = new URLSearchParams(stripped);
  const sanitized = new URLSearchParams();
  const seenTags = new Set();
  const seenPerms = new Set();
  for (const [key, value] of input.entries()) {
    if (!ALLOWED_DIRECTORY_QUERY_KEYS.has(key)) continue;
    const trimmedValue = value.trim();
    if (!trimmedValue) continue;
    if (key === "tag") {
      if (seenTags.has(trimmedValue)) continue;
      seenTags.add(trimmedValue);
      sanitized.append(key, trimmedValue);
    } else if (key === "perm") {
      const [normalizedPerm] = normalizePermissionNamespaceParams(trimmedValue);
      if (!normalizedPerm || seenPerms.has(normalizedPerm)) continue;
      seenPerms.add(normalizedPerm);
      sanitized.append(key, normalizedPerm);
    } else if (key === "access") {
      const normalizedAccess = normalizePermissionAccessParam(trimmedValue);
      if (normalizedAccess) {
        sanitized.set(key, normalizedAccess);
      } else {
        sanitized.delete(key);
      }
    } else if (key === "page") {
      const normalizedPage = normalizeDirectoryPage(trimmedValue);
      if (normalizedPage > DIRECTORY_FIRST_PAGE) {
        sanitized.set(key, String(normalizedPage));
      } else {
        sanitized.delete(key);
      }
    } else if (key === "liked") {
      if (trimmedValue === "1") {
        sanitized.set(key, "1");
      } else {
        sanitized.delete(key);
      }
    } else {
      sanitized.set(key, trimmedValue);
    }
  }
  return sanitized.toString();
}

const PUBLISHER_RETURN_PATH_RE = /^\/publishers\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})$/;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

const DEFAULT_DIRECTORY_RETURN_CONTEXT = Object.freeze({
  kind: "directory",
  basePath: "/",
  publisherSlug: null,
  query: "",
  href: "/",
  fromParam: "",
});

function parseAllowedReturnBasePath(rawBasePath) {
  if (typeof rawBasePath !== "string") return null;
  if (CONTROL_CHAR_RE.test(rawBasePath)) return null;
  const trimmed = rawBasePath.trim();
  if (!trimmed) return null;
  if (trimmed === "/") {
    return { kind: "directory", basePath: "/", publisherSlug: null };
  }
  const publisherMatch = PUBLISHER_RETURN_PATH_RE.exec(trimmed);
  if (publisherMatch) {
    const publisherSlug = publisherMatch[1];
    return {
      kind: "publisher",
      basePath: `/publishers/${publisherSlug}`,
      publisherSlug,
    };
  }
  return null;
}

export function parseDirectoryReturnContext(rawFrom) {
  if (typeof rawFrom !== "string") return { ...DEFAULT_DIRECTORY_RETURN_CONTEXT };
  if (CONTROL_CHAR_RE.test(rawFrom)) return { ...DEFAULT_DIRECTORY_RETURN_CONTEXT };
  const trimmed = rawFrom.trim();
  if (!trimmed) return { ...DEFAULT_DIRECTORY_RETURN_CONTEXT };
  if (trimmed.startsWith("//") || trimmed.startsWith("\\") || URL_SCHEME_RE.test(trimmed)) {
    return { ...DEFAULT_DIRECTORY_RETURN_CONTEXT };
  }

  if (trimmed.startsWith("/")) {
    const queryIndex = trimmed.indexOf("?");
    const rawPath = queryIndex === -1 ? trimmed : trimmed.slice(0, queryIndex);
    const rawQuery = queryIndex === -1 ? "" : trimmed.slice(queryIndex + 1);
    const parsedBase = parseAllowedReturnBasePath(rawPath);
    if (!parsedBase) {
      return { ...DEFAULT_DIRECTORY_RETURN_CONTEXT };
    }
    const query = sanitizeDirectoryQueryString(rawQuery);
    if (parsedBase.kind === "publisher") {
      const href = query ? `${parsedBase.basePath}?${query}` : parsedBase.basePath;
      return {
        kind: "publisher",
        basePath: parsedBase.basePath,
        publisherSlug: parsedBase.publisherSlug,
        query,
        href,
        fromParam: href,
      };
    }
    const href = query ? `/?${query}` : "/";
    return {
      kind: "directory",
      basePath: "/",
      publisherSlug: null,
      query,
      href,
      fromParam: query,
    };
  }

  const query = sanitizeDirectoryQueryString(trimmed);
  const href = query ? `/?${query}` : "/";
  return {
    kind: "directory",
    basePath: "/",
    publisherSlug: null,
    query,
    href,
    fromParam: query,
  };
}

export function buildPluginDetailHref(routePath, directorySearch = "", returnBasePath = null) {
  const basePath = typeof routePath === "string" && routePath ? routePath : "/";
  let fromValue = "";

  if (typeof returnBasePath === "string" && returnBasePath.trim().length > 0) {
    const parsedBase = parseAllowedReturnBasePath(returnBasePath);
    if (!parsedBase) {
      return basePath;
    }
    const sanitizedQuery = sanitizeDirectoryQueryString(directorySearch);
    if (parsedBase.kind === "publisher") {
      fromValue = sanitizedQuery ? `${parsedBase.basePath}?${sanitizedQuery}` : parsedBase.basePath;
    } else {
      fromValue = sanitizedQuery;
    }
  } else {
    fromValue = parseDirectoryReturnContext(directorySearch).fromParam;
  }

  if (!fromValue) return basePath;
  const separator = basePath.includes("?") ? "&" : "?";
  return `${basePath}${separator}from=${encodeURIComponent(fromValue)}`;
}

export function buildDirectoryReturnHref(rawFrom) {
  return parseDirectoryReturnContext(rawFrom).href;
}

const DIRECTORY_REPORT_BASE_URL =
  "https://github.com/turboism/turboism-plugin-directory/issues/new";
const DIRECTORY_REPORT_TEMPLATE = "directory-report.md";

export const DIRECTORY_REPORT_URL = `${DIRECTORY_REPORT_BASE_URL}?template=${DIRECTORY_REPORT_TEMPLATE}`;
export const SECURITY_ADVISORY_URL =
  "https://github.com/turboism/turboism-plugin-directory/security/advisories/new";

const MAX_REPORT_TITLE_LENGTH = 120;
const MAX_REPORT_URL_FIELD_LENGTH = 260;
const MAX_REPORT_ID_LENGTH = 120;
const MAX_REPORT_VERSION_LENGTH = 64;
const MAX_REPORT_SHA256_LENGTH = 128;
const MAX_REPORT_BODY_LENGTH = 900;
const MAX_REPORT_TOTAL_URL_LENGTH = 1950;

function sanitizeReportField(value, maxLength) {
  if (typeof value !== "string") return "";
  const normalized = value.replace(/[\r\n\t]+/g, " ").trim();
  if (!normalized) return "";
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function truncateText(value, maxLength) {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export function buildPluginReportUrl({
  pluginId,
  pluginSlug,
  pluginName,
  pluginUrl,
  version,
  sha256,
} = {}) {
  const safeId = sanitizeReportField(pluginId, MAX_REPORT_ID_LENGTH);
  const safeSlug = sanitizeReportField(pluginSlug, MAX_REPORT_ID_LENGTH);
  const safeName = sanitizeReportField(pluginName, MAX_REPORT_TITLE_LENGTH);
  const safeUrl = sanitizeReportField(pluginUrl, MAX_REPORT_URL_FIELD_LENGTH);
  const safeVersion = sanitizeReportField(version, MAX_REPORT_VERSION_LENGTH);
  const safeSha256 = sanitizeReportField(sha256, MAX_REPORT_SHA256_LENGTH);

  const titleSubject = safeName || safeSlug || safeId;
  let title = titleSubject
    ? truncateText(
        safeVersion
          ? `Directory report: ${titleSubject} (${safeVersion})`
          : `Directory report: ${titleSubject}`,
        MAX_REPORT_TITLE_LENGTH,
      )
    : "Directory report:";

  const listingTarget = safeUrl || safeSlug || safeId;
  const listingLines = [
    listingTarget ? `- Plugin URL or slug: ${listingTarget}` : "- Plugin URL or slug:",
  ];
  if (safeId) {
    listingLines.push(`- Plugin ID: ${safeId}`);
  }
  if (safeVersion) {
    listingLines.push(`- Selected version: ${safeVersion}`);
  }
  if (safeSha256) {
    listingLines.push(`- SHA-256: ${safeSha256}`);
  }

  let body = truncateText(
    [
      "## Listing",
      "",
      ...listingLines,
      "",
      "## Problem",
      "",
      `Describe the issue without publishing exploit details. Use the private security-report link for suspected malicious code or exploitable vulnerabilities: ${SECURITY_ADVISORY_URL}`,
    ].join("\n"),
    MAX_REPORT_BODY_LENGTH,
  );

  const buildUrl = (currentTitle, currentBody) => {
    const params = new URLSearchParams({
      template: DIRECTORY_REPORT_TEMPLATE,
      title: currentTitle,
      body: currentBody,
    });
    return `${DIRECTORY_REPORT_BASE_URL}?${params.toString()}`;
  };

  let url = buildUrl(title, body);
  if (url.length > MAX_REPORT_TOTAL_URL_LENGTH) {
    // Shrink title first if heavy percent-encoding pushed the URL over budget.
    while (url.length > MAX_REPORT_TOTAL_URL_LENGTH && title.length > 32) {
      title = truncateText(title, Math.max(32, Math.floor(title.length * 0.75)));
      url = buildUrl(title, body);
    }
    // Then shrink body if still over budget.
    while (url.length > MAX_REPORT_TOTAL_URL_LENGTH && body.length > 120) {
      body = truncateText(body, Math.max(120, Math.floor(body.length * 0.8)));
      url = buildUrl(title, body);
    }
  }

  return url;
}

const DEFAULT_MAX_RELATED_PLUGINS = 4;
const DEFAULT_MAX_SAME_AUTHOR_PLUGINS = 4;
const MAX_RECOMMENDATION_LIMIT = 6;

const RELATED_SCORE_SAME_CATEGORY = 4;
const RELATED_SCORE_PER_SHARED_TAG = 3;
const RELATED_SCORE_SAME_AUTHOR = 2;
const RELATED_SCORE_SAME_RUNTIME = 1;

function normalizeIdentityToken(value) {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase();
}

function clampRecommendationLimit(value, fallback) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(MAX_RECOMMENDATION_LIMIT, Math.floor(value)));
}

function resolveEffectiveOwnerLogin(plugin, claims) {
  const direct = normalizeIdentityToken(plugin.verifiedOwnerLogin);
  if (direct) return direct;
  if (plugin.trust === "official") return "";
  return normalizeIdentityToken(claims?.[plugin.id]?.ownerLogin);
}

function resolveEffectivePublisherSlug(plugin, claims) {
  const direct = normalizeIdentityToken(plugin.publisherSlug);
  if (direct) return direct;
  if (plugin.trust === "official") return "turboism";
  return resolveEffectiveOwnerLogin(plugin, claims);
}

function isSameAuthorIdentity(currentIdentity, candidate, claims) {
  if (currentIdentity.isOfficial && candidate.trust === "official") {
    return true;
  }
  if (currentIdentity.publisher) {
    const candidatePublisher = resolveEffectivePublisherSlug(candidate, claims);
    if (candidatePublisher && currentIdentity.publisher === candidatePublisher) {
      return true;
    }
  }
  if (currentIdentity.owner) {
    const candidateOwner = resolveEffectiveOwnerLogin(candidate, claims);
    if (candidateOwner && currentIdentity.owner === candidateOwner) {
      return true;
    }
  }
  if (currentIdentity.author) {
    const candidateAuthor = normalizeIdentityToken(candidate.author);
    if (candidateAuthor && currentIdentity.author === candidateAuthor) {
      return true;
    }
  }
  return false;
}

function collectNormalizedTags(plugin) {
  if (!Array.isArray(plugin?.tags)) return new Map();
  const map = new Map();
  for (const rawTag of plugin.tags) {
    if (typeof rawTag !== "string") continue;
    const trimmed = rawTag.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!map.has(key)) {
      map.set(key, trimmed);
    }
  }
  return map;
}

function collectSharedTags(currentTags, candidateTags) {
  if (currentTags.size === 0 || !Array.isArray(candidateTags) || candidateTags.length === 0) {
    return null;
  }
  let matchedTags = null;
  let seenMatched = null;
  for (const rawTag of candidateTags) {
    if (typeof rawTag !== "string") continue;
    const trimmed = rawTag.trim();
    if (!trimmed) continue;
    const originalTag = currentTags.get(trimmed.toLowerCase());
    if (originalTag === undefined) continue;
    if (matchedTags === null) {
      matchedTags = [originalTag];
    } else if (matchedTags.length === 1) {
      if (matchedTags[0] !== originalTag) {
        matchedTags.push(originalTag);
      }
    } else {
      if (seenMatched === null) {
        seenMatched = new Set(matchedTags);
      }
      if (!seenMatched.has(originalTag)) {
        seenMatched.add(originalTag);
        matchedTags.push(originalTag);
      }
    }
  }
  if (matchedTags !== null && matchedTags.length > 1) {
    matchedTags.sort((a, b) => a.localeCompare(b));
  }
  return matchedTags;
}

function parsePublishedTimestamp(plugin) {
  if (typeof plugin?.publishedAt !== "string") return 0;
  const parsed = Date.parse(plugin.publishedAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function compareRelatedMatches(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  if (b.sharedTags.length !== a.sharedTags.length) {
    return b.sharedTags.length - a.sharedTags.length;
  }
  if (b.publishedMs !== a.publishedMs) return b.publishedMs - a.publishedMs;
  return String(a.plugin.id ?? "").localeCompare(String(b.plugin.id ?? ""));
}

function canEnterTopK(top, limit, score, sharedTagCount) {
  if (limit <= 0) return false;
  if (top.length < limit) return true;
  const worst = top[limit - 1];
  if (score !== worst.score) return score > worst.score;
  return sharedTagCount >= worst.sharedTags.length;
}

function insertTopK(top, limit, entry) {
  if (limit <= 0) return;
  if (top.length === limit && compareRelatedMatches(entry, top[limit - 1]) >= 0) {
    return;
  }
  let idx = top.length;
  if (idx < limit) {
    top.push(entry);
  } else {
    idx = limit - 1;
    top[idx] = entry;
  }
  while (idx > 0 && compareRelatedMatches(entry, top[idx - 1]) < 0) {
    top[idx] = top[idx - 1];
    idx -= 1;
  }
  top[idx] = entry;
}

function toPublicRelatedMatch(item) {
  return {
    plugin: item.plugin,
    score: item.score,
    reasons: item.reasons,
    sharedTags: item.sharedTags,
  };
}

/**
 * Deterministically selects same-author and related plugins from a directory candidate list.
 * Excludes the current plugin itself and any hidden entries, deduplicating same-author picks
 * from the general related list by default.
 */
export function selectRelatedPlugins(
  currentPlugin,
  candidates,
  {
    maxRelated = DEFAULT_MAX_RELATED_PLUGINS,
    maxSameAuthor = DEFAULT_MAX_SAME_AUTHOR_PLUGINS,
    claims = null,
    excludeSameAuthorFromRelated = true,
  } = {},
) {
  if (!currentPlugin || !Array.isArray(candidates) || candidates.length === 0) {
    return { sameAuthor: [], related: [] };
  }

  const sameAuthorLimit = clampRecommendationLimit(maxSameAuthor, DEFAULT_MAX_SAME_AUTHOR_PLUGINS);
  const relatedLimit = clampRecommendationLimit(maxRelated, DEFAULT_MAX_RELATED_PLUGINS);
  if (sameAuthorLimit === 0 && relatedLimit === 0) {
    return { sameAuthor: [], related: [] };
  }

  const relatedCapacity =
    relatedLimit === 0
      ? 0
      : excludeSameAuthorFromRelated
        ? relatedLimit + sameAuthorLimit
        : relatedLimit;

  const currentId = currentPlugin.id;
  const currentCategory = normalizeIdentityToken(currentPlugin.category);
  const currentRuntime = normalizeIdentityToken(currentPlugin.runtime ?? "java");
  const currentTags = collectNormalizedTags(currentPlugin);
  const currentIdentity = {
    isOfficial: currentPlugin.trust === "official",
    publisher: resolveEffectivePublisherSlug(currentPlugin, claims),
    owner: resolveEffectiveOwnerLogin(currentPlugin, claims),
    author: normalizeIdentityToken(currentPlugin.author),
  };

  const sameAuthorTop = [];
  const relatedTop = [];
  const seenCandidateIds = new Set();

  for (const candidate of candidates) {
    if (!candidate || typeof candidate.id !== "string" || !candidate.id) continue;
    if (candidate.id === currentId) continue;
    if (seenCandidateIds.has(candidate.id)) continue;
    seenCandidateIds.add(candidate.id);
    if (candidate.hidden === true || claims?.[candidate.id]?.hidden === true) continue;

    const sameAuthor = isSameAuthorIdentity(currentIdentity, candidate, claims);
    const candidateCategory = normalizeIdentityToken(candidate.category);
    const sameCategory = Boolean(currentCategory && candidateCategory === currentCategory);
    const matchedTags = collectSharedTags(currentTags, candidate.tags);
    const sharedTagCount = matchedTags === null ? 0 : matchedTags.length;
    const hasTopicalMatch = sameCategory || sharedTagCount > 0;

    if (!sameAuthor && !hasTopicalMatch) continue;

    const candidateRuntime = normalizeIdentityToken(candidate.runtime ?? "java");
    const sameRuntime = Boolean(currentRuntime && candidateRuntime === currentRuntime);

    let score = 0;
    if (sameAuthor) score += RELATED_SCORE_SAME_AUTHOR;
    if (sameCategory) score += RELATED_SCORE_SAME_CATEGORY;
    if (sharedTagCount > 0) score += sharedTagCount * RELATED_SCORE_PER_SHARED_TAG;
    if (sameRuntime) score += RELATED_SCORE_SAME_RUNTIME;

    const wantSameAuthor =
      sameAuthor && canEnterTopK(sameAuthorTop, sameAuthorLimit, score, sharedTagCount);
    const wantRelated =
      hasTopicalMatch && canEnterTopK(relatedTop, relatedCapacity, score, sharedTagCount);
    if (!wantSameAuthor && !wantRelated) continue;

    const reasons = [];
    if (sameAuthor) reasons.push("same-author");
    if (sameCategory) reasons.push("same-category");
    if (sharedTagCount > 0) reasons.push("shared-tags");
    if (sameRuntime) reasons.push("same-runtime");

    const entry = {
      plugin: candidate,
      score,
      reasons,
      sharedTags: matchedTags ?? [],
      publishedMs: parsePublishedTimestamp(candidate),
    };

    if (wantSameAuthor) {
      insertTopK(sameAuthorTop, sameAuthorLimit, entry);
    }
    if (wantRelated) {
      insertTopK(relatedTop, relatedCapacity, entry);
    }
  }

  const sameAuthor = sameAuthorTop.map(toPublicRelatedMatch);
  const sameAuthorIds =
    excludeSameAuthorFromRelated && sameAuthor.length > 0
      ? new Set(sameAuthor.map((item) => item.plugin.id))
      : null;

  const related = [];
  for (const item of relatedTop) {
    if (sameAuthorIds !== null && sameAuthorIds.has(item.plugin.id)) continue;
    related.push(toPublicRelatedMatch(item));
    if (related.length >= relatedLimit) break;
  }

  return { sameAuthor, related };
}

export const LIKED_SYNC_STATUSES = Object.freeze(["idle", "loading", "synced", "error"]);

/**
 * Computes the next liked-metrics sync state for a lifecycle event.
 * Aborted request callbacks never overwrite the current state.
 */
export function transitionLikedSyncStatus(currentStatus, event, { aborted = false } = {}) {
  const normalizedStatus = LIKED_SYNC_STATUSES.includes(currentStatus) ? currentStatus : "idle";
  if (aborted) return normalizedStatus;
  switch (event) {
    case "start":
      return "loading";
    case "success":
    case "signed-out":
      return "synced";
    case "error":
      return "error";
    default:
      return normalizedStatus;
  }
}

/**
 * Reports whether the directory should automatically fetch /api/v2/metrics.
 * Allows initial sync from "idle" when metrics/identity/auth/likedOnly require it,
 * and allows automatic re-fetch when entering the liked-only view after a prior error.
 */
export function shouldAutoSyncLikedMetrics({
  status = "idle",
  hasInitialMetrics = false,
  hasClientLikeIdentity = false,
  isAuthenticated = false,
  likedOnly = false,
} = {}) {
  if (status === "loading" || status === "synced") {
    return false;
  }
  if (status === "error") {
    return Boolean(likedOnly);
  }
  return Boolean(!hasInitialMetrics || hasClientLikeIdentity || isAuthenticated || likedOnly);
}

/**
 * Decides how DirectoryBrowser should react to an AUTH_SESSION_SYNCED_EVENT
 * without aborting or restarting in-flight/completed syncs for identical auth state.
 */
export function resolveDirectoryAuthSyncAction({
  status = "idle",
  wasKnown = false,
  wasAuthenticated = false,
  previousIdentityKey = null,
  authenticated = false,
  identityKey = null,
  hasClientLikeIdentity = false,
  isServerPaginated = false,
  likedOnly = false,
} = {}) {
  const hasSyncedOrLoading = status === "loading" || status === "synced";
  const normalizedPrevIdentity =
    typeof previousIdentityKey === "string" && previousIdentityKey.length > 0
      ? previousIdentityKey
      : wasAuthenticated
        ? "__authenticated__"
        : null;
  const normalizedNextIdentity =
    typeof identityKey === "string" && identityKey.length > 0
      ? identityKey
      : authenticated
        ? "__authenticated__"
        : null;
  const authChanged =
    wasKnown &&
    (Boolean(authenticated) !== Boolean(wasAuthenticated) ||
      normalizedNextIdentity !== normalizedPrevIdentity);

  if (!wasKnown) {
    if ((authenticated || hasClientLikeIdentity) && !hasSyncedOrLoading) {
      return { action: "sync", refreshServerPage: false };
    }
    return { action: "noop", refreshServerPage: false };
  }

  if (authChanged) {
    const refreshServerPage = Boolean(isServerPaginated && likedOnly);
    if (authenticated || hasClientLikeIdentity) {
      return { action: "sync", refreshServerPage };
    }
    if (wasAuthenticated) {
      return { action: "signed-out", refreshServerPage };
    }
    return { action: "noop", refreshServerPage: false };
  }

  if ((authenticated || hasClientLikeIdentity) && !hasSyncedOrLoading) {
    return { action: "sync", refreshServerPage: false };
  }
  return { action: "noop", refreshServerPage: false };
}

/**
 * Parses an ISO-8601 publication timestamp into epoch milliseconds, returning 0 on missing or invalid input.
 */
export function parsePublishedTimestampMs(publishedAt) {
  if (typeof publishedAt !== "string") return 0;
  const parsed = Date.parse(publishedAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Returns a new array sorted descending by `publishedAt`, breaking ties deterministically by `id`.
 */
export function sortPluginsByPublishedDesc(plugins) {
  if (!Array.isArray(plugins) || plugins.length <= 1) {
    return Array.isArray(plugins) ? [...plugins] : [];
  }
  const decorated = plugins.map((plugin) => ({
    plugin,
    publishedMs: parsePublishedTimestampMs(plugin.publishedAt),
  }));
  decorated.sort((a, b) => {
    if (b.publishedMs !== a.publishedMs) return b.publishedMs - a.publishedMs;
    return String(a.plugin.id ?? "").localeCompare(String(b.plugin.id ?? ""));
  });
  return decorated.map((entry) => entry.plugin);
}
