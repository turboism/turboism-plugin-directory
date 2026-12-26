export const GITHUB_REPO_FULL_NAME: string;
export const GITHUB_STARS_ENDPOINT: string;
export const GITHUB_STARS_LOCAL_PATH: string;
export const GITHUB_REPO_API_URL: string;
export const STAR_CACHE_STORAGE_KEY: string;
export const STAR_CACHE_TTL_MS: number;
export const STAR_FETCH_TIMEOUT_MS: number;

export interface CachedGitHubStars {
  stars: number;
  fresh: boolean;
}

export interface LoadGitHubStarsOptions {
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  fetcher?: typeof fetch;
  locationOrigin?: string;
  endpoints?: readonly string[];
  nowMs?: number;
  onUpdate?: (stars: number) => void;
}

export function isValidStarCount(value: unknown): value is number;
export function formatGitHubStars(count: number): string;
export function extractStarCount(payload: unknown): number | null;
export function resolveStarEndpoints(locationOrigin?: string): string[];
export function readCachedGitHubStars(
  storage: Pick<Storage, "getItem"> | null | undefined,
  nowMs?: number,
): CachedGitHubStars | null;
export function writeCachedGitHubStars(
  storage: Pick<Storage, "setItem"> | null | undefined,
  stars: number,
  nowMs?: number,
): void;
export function fetchGitHubStars(options?: {
  fetcher?: typeof fetch;
  locationOrigin?: string;
  endpoints?: readonly string[];
  timeoutMs?: number;
}): Promise<number | null>;
export interface GitHubStarLabels {
  githubLabel?: string;
  githubTitle?: string;
  githubStarSingular?: string;
  githubStarPlural?: string;
  githubStarsTitle?: string;
}

export interface FormattedGitHubStarCopy {
  formatted: string;
  exact: string;
  suffix: string;
  title: string;
}

export interface AttachGitHubStarsOptions extends LoadGitHubStarsOptions {
  locale?: string;
  labels?: GitHubStarLabels;
  labelsByLocale?: Record<string, GitHubStarLabels>;
  getLocale?: (link: Element) => string | null | undefined;
}

export const DEFAULT_GITHUB_STAR_LABELS: Required<GitHubStarLabels>;

export function loadGitHubStars(options?: LoadGitHubStarsOptions): Promise<number | null>;
export function formatGitHubStarCopy(
  count: number | null,
  labels?: GitHubStarLabels,
  locale?: string,
): FormattedGitHubStarCopy;
export function applyGitHubStarsToLink(
  link: Element,
  count: number,
  labels?: GitHubStarLabels,
  locale?: string,
): void;
export function attachGitHubStars(root: Element, options?: AttachGitHubStarsOptions): () => void;
export function githubStarsStaticScript(
  labelsByLocale?: Record<string, GitHubStarLabels> | null,
): string;
