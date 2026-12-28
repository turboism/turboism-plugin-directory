/**
 * Pure state-transition helpers for synchronizing PluginReviewsSection fetches
 * with publisher auth session resolution without triggering redundant mount fetches.
 */

/**
 * Evaluates whether an auth-session state update should trigger a reviews refetch.
 *
 * - While `authLoading` is true, no baseline is recorded and no refetch is triggered.
 * - On the first resolved auth check (`previousResolvedAuth === null`), records
 *   `Boolean(sessionAuthenticated)` as the baseline:
 *   - When `sessionKnown` is false (e.g. `/api/auth/session` failed and `session` is `null`),
 *     records `false` and does NOT trigger an extra retry.
 *   - When `sessionKnown` is true and `lastFetchedViewerAuth` is already known and differs
 *     from `sessionAuthenticated` (e.g. cookie changed in-flight between the parallel
 *     `/api/v2/reviews` and `/api/auth/session` requests), triggers a single reconciliation
 *     refetch unless already reconciled.
 * - On subsequent resolved auth updates, triggers a refetch only when the resolved
 *   authenticated boolean flips (`false <-> true`).
 */
export function evaluateReviewsAuthSync({
  authLoading,
  sessionKnown,
  sessionAuthenticated,
  previousResolvedAuth,
  lastFetchedViewerAuth,
  mismatchReconciled,
}) {
  if (authLoading) {
    return {
      nextResolvedAuth: previousResolvedAuth,
      shouldRefetch: false,
      shouldResetFormInit: false,
      nextMismatchReconciled: mismatchReconciled,
    };
  }

  const currentAuth = Boolean(sessionAuthenticated);

  if (previousResolvedAuth === null) {
    const hasParallelMismatch =
      Boolean(sessionKnown) &&
      lastFetchedViewerAuth !== null &&
      lastFetchedViewerAuth !== currentAuth &&
      !mismatchReconciled;

    return {
      nextResolvedAuth: currentAuth,
      shouldRefetch: hasParallelMismatch,
      shouldResetFormInit: hasParallelMismatch,
      nextMismatchReconciled: hasParallelMismatch ? true : Boolean(mismatchReconciled),
    };
  }

  if (previousResolvedAuth !== currentAuth) {
    return {
      nextResolvedAuth: currentAuth,
      shouldRefetch: true,
      shouldResetFormInit: true,
      nextMismatchReconciled: false,
    };
  }

  return {
    nextResolvedAuth: previousResolvedAuth,
    shouldRefetch: false,
    shouldResetFormInit: false,
    nextMismatchReconciled: Boolean(mismatchReconciled),
  };
}

/**
 * Evaluates whether a completed `/api/v2/reviews` response disagrees with an
 * already-resolved confirmed auth session (e.g. cookie changed in-flight while
 * the initial mount requests ran in parallel).
 */
export function shouldReconcileReviewsViewerAuth({
  sessionKnown,
  resolvedAuth,
  viewerAuthenticated,
  mismatchReconciled,
}) {
  if (!sessionKnown || resolvedAuth === null || mismatchReconciled) {
    return false;
  }
  return resolvedAuth !== Boolean(viewerAuthenticated);
}
