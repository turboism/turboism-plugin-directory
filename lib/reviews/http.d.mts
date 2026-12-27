import type { NeonStoreOptions } from "../storage/neon-store.d.mts";

export const MAX_REVIEW_BODY_LENGTH: number;

export interface ReviewsHandlerOptions extends NeonStoreOptions {
  lookupPlugin?: (
    pluginId: string,
  ) =>
    | { id: string; trust: "official" | "reviewed-third-party" }
    | null
    | Promise<{ id: string; trust: "official" | "reviewed-third-party" } | null>;
  rateLimitWindowMs?: number;
  rateLimitMaxWrites?: number;
  nowMs?: number;
}

export function resetReviewRateLimitForTest(): void;
export function handleReviewsOptions(): Response;
export function handleGetPluginReviews(
  request: Request,
  options?: ReviewsHandlerOptions,
): Promise<Response>;
export function handleUpsertPluginReview(
  request: Request,
  options?: ReviewsHandlerOptions,
): Promise<Response>;
export function handleDeletePluginReview(
  request: Request,
  options?: ReviewsHandlerOptions,
): Promise<Response>;
export function handleUpsertPluginReviewReply(
  request: Request,
  options?: ReviewsHandlerOptions,
): Promise<Response>;
export function handleDeletePluginReviewReply(
  request: Request,
  options?: ReviewsHandlerOptions,
): Promise<Response>;
