import { withBasePath } from "@/lib/base-path.mjs";
import type { DirectoryPagePayload } from "@/lib/directory";

const DIRECTORY_API_ENDPOINT = "/api/directory";

export interface DirectoryPageClientQuery {
  q?: string;
  category?: string | null;
  tags?: readonly string[];
  author?: string | null;
  license?: string | null;
  trust?: string | null;
  runtime?: string | null;
  access?: string | null;
  perms?: readonly string[];
  cubism?: string | null;
  cubismVersion?: string | null;
  turboismApi?: string | null;
  sort?: string | null;
  page?: number;
  locale?: string | null;
  liked?: boolean;
}

/** Builds a canonical query string for GET /api/directory. */
export function buildDirectoryApiQueryString(query: DirectoryPageClientQuery): string {
  const params = new URLSearchParams();
  const trimmedQ = typeof query.q === "string" ? query.q.trim() : "";
  if (trimmedQ) params.set("q", trimmedQ);
  if (query.category) params.set("category", query.category);
  if (Array.isArray(query.tags)) {
    const seen = new Set<string>();
    for (const raw of query.tags) {
      const trimmed = raw.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      params.append("tag", trimmed);
    }
  }
  if (query.author) params.set("author", query.author);
  if (query.license) params.set("license", query.license);
  if (query.trust) params.set("trust", query.trust);
  if (query.runtime) params.set("runtime", query.runtime);
  if (query.access) params.set("access", query.access);
  if (Array.isArray(query.perms)) {
    const seen = new Set<string>();
    for (const raw of query.perms) {
      const trimmed = raw.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      params.append("perm", trimmed);
    }
  }
  if (query.cubism) params.set("cubism", query.cubism);
  if (query.cubismVersion) params.set("cubismVersion", query.cubismVersion);
  if (query.turboismApi) params.set("turboismApi", query.turboismApi);
  if (query.sort && query.sort !== "published-desc") params.set("sort", query.sort);
  if (typeof query.page === "number" && query.page > 1) params.set("page", String(query.page));
  if (query.locale && query.locale !== "en") params.set("locale", query.locale);
  if (query.liked) params.set("liked", "1");
  return params.toString();
}

/** Fetches one paginated directory slice with metrics and live facet counts. */
export async function fetchDirectoryPage(
  query: DirectoryPageClientQuery,
  signal?: AbortSignal,
): Promise<DirectoryPagePayload> {
  const qs = buildDirectoryApiQueryString(query);
  const endpoint = qs ? `${DIRECTORY_API_ENDPOINT}?${qs}` : DIRECTORY_API_ENDPOINT;
  const response = await fetch(withBasePath(endpoint), {
    method: "GET",
    credentials: "same-origin",
    ...(query.liked ? { cache: "no-store" as const } : {}),
    signal,
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch directory page (HTTP ${response.status}).`);
  }
  return (await response.json()) as DirectoryPagePayload;
}
