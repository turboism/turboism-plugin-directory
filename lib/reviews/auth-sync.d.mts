export interface ReviewsAuthSyncInput {
  authLoading: boolean;
  sessionKnown: boolean;
  sessionAuthenticated: boolean;
  previousResolvedAuth: boolean | null;
  lastFetchedViewerAuth: boolean | null;
  mismatchReconciled: boolean;
}

export interface ReviewsAuthSyncDecision {
  nextResolvedAuth: boolean | null;
  shouldRefetch: boolean;
  shouldResetFormInit: boolean;
  nextMismatchReconciled: boolean;
}

export function evaluateReviewsAuthSync(input: ReviewsAuthSyncInput): ReviewsAuthSyncDecision;

export interface ReconcileViewerAuthInput {
  sessionKnown: boolean;
  resolvedAuth: boolean | null;
  viewerAuthenticated: boolean;
  mismatchReconciled: boolean;
}

export function shouldReconcileReviewsViewerAuth(input: ReconcileViewerAuthInput): boolean;
