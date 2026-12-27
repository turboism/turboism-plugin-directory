/** Shared GitHub repository star count loader and formatter for React and static SDK headers. */
export const GITHUB_REPO_FULL_NAME = "turboism/Turboism";
export const GITHUB_STARS_ENDPOINT = "https://turboism.dev/api/github-stars";
export const GITHUB_STARS_LOCAL_PATH = "/api/github-stars";
export const GITHUB_REPO_API_URL = `https://api.github.com/repos/${GITHUB_REPO_FULL_NAME}`;
export const STAR_CACHE_STORAGE_KEY = "turboism-github-stars-v1";
export const STAR_CACHE_TTL_MS = 15 * 60 * 1000;
export const STAR_FETCH_TIMEOUT_MS = 5000;

const APEX_ORIGINS = ["https://turboism.dev", "https://www.turboism.dev"];
const THOUSAND_THRESHOLD = 1000;
const COMPACT_HUNDRED_THOUSAND = 100000;
const MILLION_THRESHOLD = 1000000;
const MILLION_ROUNDING_BOUNDARY = 999950;
const LOCALHOST_ORIGIN_PATTERN = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

let inFlightStarsPromise = null;

export function isValidStarCount(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Formats repository stars in compact GitHub notation (e.g. 20, 1.2k, 28.7k). */
export function formatGitHubStars(count) {
  if (!isValidStarCount(count)) return "";
  if (count < THOUSAND_THRESHOLD) return String(count);
  if (count < MILLION_ROUNDING_BOUNDARY) {
    if (count >= COMPACT_HUNDRED_THOUSAND) {
      return `${Math.round(count / THOUSAND_THRESHOLD)}k`;
    }
    const scaled = (count / THOUSAND_THRESHOLD).toFixed(1);
    return `${scaled.endsWith(".0") ? scaled.slice(0, -2) : scaled}k`;
  }
  const scaled = (count / MILLION_THRESHOLD).toFixed(1);
  return `${scaled.endsWith(".0") ? scaled.slice(0, -2) : scaled}m`;
}

export function extractStarCount(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (isValidStarCount(payload.stars)) return payload.stars;
  if (isValidStarCount(payload.stargazers_count)) return payload.stargazers_count;
  return null;
}

export function resolveStarEndpoints(locationOrigin = "") {
  if (APEX_ORIGINS.includes(locationOrigin)) {
    return [GITHUB_STARS_LOCAL_PATH, GITHUB_REPO_API_URL];
  }
  if (LOCALHOST_ORIGIN_PATTERN.test(locationOrigin)) {
    return [GITHUB_STARS_LOCAL_PATH, GITHUB_STARS_ENDPOINT, GITHUB_REPO_API_URL];
  }
  return [GITHUB_STARS_ENDPOINT, GITHUB_REPO_API_URL];
}

export function readCachedGitHubStars(storage, nowMs = Date.now()) {
  if (!storage || typeof storage.getItem !== "function") return null;
  try {
    const raw = storage.getItem(STAR_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !isValidStarCount(parsed.stars)) return null;
    if (typeof parsed.fetchedAt !== "number" || !Number.isFinite(parsed.fetchedAt)) return null;
    const age = nowMs - parsed.fetchedAt;
    return {
      stars: parsed.stars,
      fresh: age >= -STAR_CACHE_TTL_MS && age < STAR_CACHE_TTL_MS,
    };
  } catch {
    return null;
  }
}

export function writeCachedGitHubStars(storage, stars, nowMs = Date.now()) {
  if (!storage || typeof storage.setItem !== "function" || !isValidStarCount(stars)) return;
  try {
    storage.setItem(STAR_CACHE_STORAGE_KEY, JSON.stringify({ stars, fetchedAt: nowMs }));
  } catch {
    // Ignore restricted storage environments such as private browsing quotas.
  }
}

async function fetchEndpointStarCount(url, fetcher, timeoutMs) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetcher(url, {
      headers: { Accept: "application/json" },
      signal: controller?.signal,
    });
    if (!response || !response.ok) {
      // Release an unused body; otherwise the request stays open until the page is closed.
      void response?.body?.cancel?.()?.catch?.(() => {});
      return null;
    }
    return extractStarCount(await response.json());
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function fetchGitHubStars({
  fetcher = globalThis.fetch,
  locationOrigin = globalThis.location?.origin ?? "",
  endpoints,
  timeoutMs = STAR_FETCH_TIMEOUT_MS,
} = {}) {
  if (typeof fetcher !== "function") return null;
  const useSharedDedupe =
    fetcher === globalThis.fetch && !endpoints && timeoutMs === STAR_FETCH_TIMEOUT_MS;
  if (useSharedDedupe && inFlightStarsPromise) return inFlightStarsPromise;

  const targetEndpoints = endpoints ?? resolveStarEndpoints(locationOrigin);
  const task = (async () => {
    for (const url of targetEndpoints) {
      const count = await fetchEndpointStarCount(url, fetcher, timeoutMs);
      if (count !== null) return count;
    }
    return null;
  })();

  if (!useSharedDedupe) return task;
  inFlightStarsPromise = task;
  try {
    return await task;
  } finally {
    if (inFlightStarsPromise === task) inFlightStarsPromise = null;
  }
}

function getDefaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Loads cached stars immediately and refreshes from the network when stale or absent. */
export async function loadGitHubStars({
  storage = getDefaultStorage(),
  fetcher = globalThis.fetch,
  locationOrigin = globalThis.location?.origin ?? "",
  endpoints,
  nowMs = Date.now(),
  onUpdate,
} = {}) {
  const cached = readCachedGitHubStars(storage, nowMs);
  if (cached) {
    onUpdate?.(cached.stars);
    if (cached.fresh) return cached.stars;
  }
  const latest = await fetchGitHubStars({ fetcher, locationOrigin, endpoints });
  if (latest !== null) {
    writeCachedGitHubStars(storage, latest, nowMs);
    onUpdate?.(latest);
    return latest;
  }
  return cached ? cached.stars : null;
}

export const DEFAULT_GITHUB_STAR_LABELS = {
  githubLabel: "Turboism GitHub",
  githubTitle: "GitHub",
  githubStarSingular: "star",
  githubStarPlural: "stars",
  githubStarsTitle: "GitHub ({count} {unit})",
};

export function formatGitHubStarCopy(count, labels = DEFAULT_GITHUB_STAR_LABELS, locale = "en") {
  const copy = { ...DEFAULT_GITHUB_STAR_LABELS, ...(labels ?? {}) };
  if (!isValidStarCount(count)) {
    return {
      formatted: "",
      exact: "",
      suffix: "",
      title: copy.githubTitle,
    };
  }
  const formatted = formatGitHubStars(count);
  const numberLocale = locale === "zh" ? "zh-CN" : locale || "en-US";
  const exact = count.toLocaleString(numberLocale);
  const unit = count === 1 ? copy.githubStarSingular : copy.githubStarPlural;
  return {
    formatted,
    exact,
    suffix: ` ${unit}`,
    title: copy.githubStarsTitle.replace("{count}", exact).replace("{unit}", unit),
  };
}

export function applyGitHubStarsToLink(
  link,
  count,
  labels = DEFAULT_GITHUB_STAR_LABELS,
  locale = "en",
) {
  if (!link || !isValidStarCount(count)) return;
  const { formatted, suffix, title } = formatGitHubStarCopy(count, labels, locale);
  const badge = link.querySelector?.("[data-tb-github-stars]");
  if (badge) badge.textContent = formatted;
  const suffixNode = link.querySelector?.("[data-tb-github-stars-suffix]");
  if (suffixNode) suffixNode.textContent = suffix;
  link.setAttribute?.("data-tb-github-stars-count", String(count));
  link.setAttribute?.("data-stars-loaded", "true");
  link.setAttribute?.("title", title);
}

export function attachGitHubStars(root, options = {}) {
  const link = root?.matches?.("[data-tb-github]")
    ? root
    : root?.querySelector?.("[data-tb-github]");
  if (!link) return () => {};
  let active = true;
  void loadGitHubStars({
    ...options,
    onUpdate: (count) => {
      if (!active) return;
      const locale =
        options.getLocale?.(link) ??
        link.closest?.("[data-tb-locale]")?.getAttribute?.("data-tb-locale") ??
        options.locale ??
        "en";
      const labels =
        options.labelsByLocale?.[locale] ?? options.labelsByLocale?.en ?? options.labels;
      applyGitHubStarsToLink(link, count, labels, locale);
    },
  });
  return () => {
    active = false;
  };
}

/** Generates a self-contained browser snippet for static SDK Javadoc headers. */
export function githubStarsStaticScript(labelsByLocale = null) {
  return `(()=>{const GITHUB_STARS_ENDPOINT=${JSON.stringify(GITHUB_STARS_ENDPOINT)};const GITHUB_STARS_LOCAL_PATH=${JSON.stringify(GITHUB_STARS_LOCAL_PATH)};const GITHUB_REPO_API_URL=${JSON.stringify(GITHUB_REPO_API_URL)};const STAR_CACHE_STORAGE_KEY=${JSON.stringify(STAR_CACHE_STORAGE_KEY)};const STAR_CACHE_TTL_MS=${STAR_CACHE_TTL_MS};const STAR_FETCH_TIMEOUT_MS=${STAR_FETCH_TIMEOUT_MS};const APEX_ORIGINS=${JSON.stringify(APEX_ORIGINS)};const THOUSAND_THRESHOLD=${THOUSAND_THRESHOLD};const COMPACT_HUNDRED_THOUSAND=${COMPACT_HUNDRED_THOUSAND};const MILLION_THRESHOLD=${MILLION_THRESHOLD};const MILLION_ROUNDING_BOUNDARY=${MILLION_ROUNDING_BOUNDARY};const LOCALHOST_ORIGIN_PATTERN=${LOCALHOST_ORIGIN_PATTERN.toString()};const DEFAULT_GITHUB_STAR_LABELS=${JSON.stringify(DEFAULT_GITHUB_STAR_LABELS)};const LABELS_BY_LOCALE=${JSON.stringify(labelsByLocale)};let inFlightStarsPromise=null;const isValidStarCount=${isValidStarCount.toString()};const formatGitHubStars=${formatGitHubStars.toString()};const extractStarCount=${extractStarCount.toString()};const resolveStarEndpoints=${resolveStarEndpoints.toString()};const readCachedGitHubStars=${readCachedGitHubStars.toString()};const writeCachedGitHubStars=${writeCachedGitHubStars.toString()};const fetchEndpointStarCount=${fetchEndpointStarCount.toString()};const fetchGitHubStars=${fetchGitHubStars.toString()};const getDefaultStorage=${getDefaultStorage.toString()};const loadGitHubStars=${loadGitHubStars.toString()};const formatGitHubStarCopy=${formatGitHubStarCopy.toString()};const applyGitHubStarsToLink=${applyGitHubStarsToLink.toString()};const attachGitHubStars=${attachGitHubStars.toString()};document.querySelectorAll('[data-tb-github]').forEach(node=>attachGitHubStars(node,{labelsByLocale:LABELS_BY_LOCALE}));})();`;
}
