import type { AuthSessionState } from "@/lib/auth/client";
import type { PluginReviewsCopy } from "@/lib/i18n/plugin-reviews";
import type { ReviewSortOption } from "@/lib/reviews/client";

export type ReviewErrorAction = "load" | "submit" | "delete" | "replySave" | "replyDelete";

export interface ReviewErrorDescriptor {
  code?: string;
  status?: number;
}

export interface ReviewsLiveStatusPagination {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface ReviewsLiveStatusInput {
  hasInteracted?: boolean;
  loading?: boolean;
  loadError?: unknown;
  reviewsCount?: number;
  pagination?: ReviewsLiveStatusPagination | null;
  sort?: ReviewSortOption;
  hasActiveFilters?: boolean;
  unrepliedOnly?: boolean;
  hasOtherFilters?: boolean;
}

export function extractReviewErrorDescriptor(error: unknown): ReviewErrorDescriptor;

export function resolveReviewErrorMessage(
  error: unknown,
  action: ReviewErrorAction,
  copy: PluginReviewsCopy,
): string;

export function resolveNextStarFromKey(currentStar: number, key: string): number | null;

export function getViewerIdentityKey(session: AuthSessionState | null | undefined): string | null;

export function truncatePreviewText(text: string | null | undefined, maxLength?: number): string;

export function formatReviewsLiveStatus(
  input: ReviewsLiveStatusInput,
  copy: PluginReviewsCopy,
): string;
