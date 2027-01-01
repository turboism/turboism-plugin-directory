import { withBasePath } from "@/lib/base-path.mjs";
import type { PluginMetricCounts } from "@/lib/metrics/client";

export type ReviewSortOption = "newest" | "rating-desc" | "rating-asc";

export interface PluginReviewReplyItem {
  reviewId: string;
  pluginId: string;
  authorGithubId: number;
  authorLogin: string;
  authorName: string;
  authorAvatarUrl: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface PluginReviewItem {
  reviewId: string;
  pluginId: string;
  authorProvider: "github" | "discord" | "google";
  authorLogin: string;
  authorName: string;
  authorAvatarUrl: string;
  rating: number;
  body: string;
  pluginVersion: string;
  cubismVersion: string | null;
  createdAt: string;
  updatedAt: string;
  edited: boolean;
  reply: PluginReviewReplyItem | null;
}

export interface PluginReviewSummaryData {
  ratingCount: number;
  ratingSum: number;
  ratingAverage: number | null;
  histogram: Record<1 | 2 | 3 | 4 | 5, number>;
  availablePluginVersions: string[];
  availableCubismVersions: string[];
}

export interface PluginReviewsResponse {
  pluginId: string;
  summary: PluginReviewSummaryData;
  reviews: PluginReviewItem[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  filters: {
    sort: ReviewSortOption;
    rating: number | null;
    pluginVersion: string | null;
    cubismVersion: string | null;
    unreplied: boolean;
  };
  viewer: {
    authenticated: boolean;
    canReply: boolean;
    ownReview: PluginReviewItem | null;
  };
}

export interface ReviewApiError {
  code?: string;
  message?: string;
  status?: number;
}

export class ReviewClientError extends Error {
  code?: string;
  status?: number;

  constructor(message: string, options?: { code?: string; status?: number }) {
    super(message);
    this.name = "ReviewClientError";
    this.code = options?.code;
    this.status = options?.status;
  }
}

const REVIEWS_ENDPOINT = "/api/v2/reviews";
const REVIEWS_REPLY_ENDPOINT = "/api/v2/reviews/reply";

async function parseErrorResponse(response: Response): Promise<ReviewApiError> {
  try {
    const payload = (await response.json()) as { error?: ReviewApiError };
    return {
      code: typeof payload.error?.code === "string" ? payload.error.code : undefined,
      message:
        typeof payload.error?.message === "string"
          ? payload.error.message
          : `HTTP ${response.status}`,
      status: response.status,
    };
  } catch {
    return { message: `HTTP ${response.status}`, status: response.status };
  }
}

export async function fetchPluginReviews(
  params: {
    pluginId: string;
    page?: number;
    pageSize?: number;
    sort?: ReviewSortOption;
    rating?: number | null;
    pluginVersion?: string | null;
    cubismVersion?: string | null;
    unreplied?: boolean;
  },
  signal?: AbortSignal,
): Promise<PluginReviewsResponse> {
  const search = new URLSearchParams({ pluginId: params.pluginId });
  if (params.page && params.page > 1) search.set("page", String(params.page));
  if (params.pageSize) search.set("pageSize", String(params.pageSize));
  if (params.sort && params.sort !== "newest") search.set("sort", params.sort);
  if (params.rating) search.set("rating", String(params.rating));
  if (params.pluginVersion) search.set("pluginVersion", params.pluginVersion);
  if (params.cubismVersion) search.set("cubismVersion", params.cubismVersion);
  if (params.unreplied) search.set("unreplied", "true");

  const response = await fetch(withBasePath(`${REVIEWS_ENDPOINT}?${search.toString()}`), {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    const err = await parseErrorResponse(response);
    throw new ReviewClientError(err.message || `HTTP ${response.status}`, {
      code: err.code,
      status: err.status,
    });
  }
  return (await response.json()) as PluginReviewsResponse;
}

export async function submitPluginReview(input: {
  pluginId: string;
  rating: number;
  body?: string;
  pluginVersion: string;
  cubismVersion?: string | null;
}): Promise<{
  ok: true;
  review: PluginReviewItem;
  summary: PluginReviewSummaryData;
  metrics: PluginMetricCounts;
}> {
  const response = await fetch(withBasePath(REVIEWS_ENDPOINT), {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const err = await parseErrorResponse(response);
    throw new ReviewClientError(err.message || `HTTP ${response.status}`, {
      code: err.code,
      status: err.status,
    });
  }
  return (await response.json()) as {
    ok: true;
    review: PluginReviewItem;
    summary: PluginReviewSummaryData;
    metrics: PluginMetricCounts;
  };
}

export async function deletePluginReviewRequest(pluginId: string): Promise<{
  ok: true;
  deleted: boolean;
  summary: PluginReviewSummaryData;
  metrics: PluginMetricCounts;
}> {
  const search = new URLSearchParams({ pluginId });
  const response = await fetch(withBasePath(`${REVIEWS_ENDPOINT}?${search.toString()}`), {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (!response.ok) {
    const err = await parseErrorResponse(response);
    throw new ReviewClientError(err.message || `HTTP ${response.status}`, {
      code: err.code,
      status: err.status,
    });
  }
  return (await response.json()) as {
    ok: true;
    deleted: boolean;
    summary: PluginReviewSummaryData;
    metrics: PluginMetricCounts;
  };
}

export async function submitMaintainerReply(input: {
  pluginId: string;
  reviewId: string;
  body: string;
}): Promise<{ ok: true; reply: PluginReviewReplyItem }> {
  const response = await fetch(withBasePath(REVIEWS_REPLY_ENDPOINT), {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const err = await parseErrorResponse(response);
    throw new ReviewClientError(err.message || `HTTP ${response.status}`, {
      code: err.code,
      status: err.status,
    });
  }
  return (await response.json()) as { ok: true; reply: PluginReviewReplyItem };
}

export async function deleteMaintainerReplyRequest(input: {
  pluginId: string;
  reviewId: string;
}): Promise<{ ok: true; deleted: boolean }> {
  const search = new URLSearchParams({
    pluginId: input.pluginId,
    reviewId: input.reviewId,
  });
  const response = await fetch(withBasePath(`${REVIEWS_REPLY_ENDPOINT}?${search.toString()}`), {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (!response.ok) {
    const err = await parseErrorResponse(response);
    throw new ReviewClientError(err.message || `HTTP ${response.status}`, {
      code: err.code,
      status: err.status,
    });
  }
  return (await response.json()) as { ok: true; deleted: boolean };
}
