/**
 * Computes aggregate download, like, and weighted rating metrics across a publisher's visible
 * plugins. Pure browser-safe module shared between server aggregation and client views.
 *
 * @param {readonly { readonly id: string }[]} plugins
 * @param {Readonly<Record<string, Readonly<{ downloads: number; likes: number; ratingCount?: number; ratingSum?: number; ratingAverage?: number | null }>>>} [metricsMap]
 */
export function computePublisherMetrics(plugins, metricsMap = {}) {
  let totalDownloads = 0;
  let totalLikes = 0;
  let ratingCount = 0;
  let ratingSum = 0;

  for (const plugin of plugins) {
    const metric = metricsMap[plugin.id];
    if (!metric) continue;
    if (Number.isFinite(metric.downloads) && metric.downloads > 0) {
      totalDownloads += Math.floor(metric.downloads);
    }
    if (Number.isFinite(metric.likes) && metric.likes > 0) {
      totalLikes += Math.floor(metric.likes);
    }
    const count =
      typeof metric.ratingCount === "number" &&
      Number.isFinite(metric.ratingCount) &&
      metric.ratingCount > 0
        ? Math.floor(metric.ratingCount)
        : 0;
    if (count > 0) {
      ratingCount += count;
      if (
        typeof metric.ratingSum === "number" &&
        Number.isFinite(metric.ratingSum) &&
        metric.ratingSum > 0
      ) {
        ratingSum += metric.ratingSum;
      } else if (
        typeof metric.ratingAverage === "number" &&
        Number.isFinite(metric.ratingAverage) &&
        metric.ratingAverage > 0
      ) {
        ratingSum += metric.ratingAverage * count;
      }
    }
  }

  return {
    pluginCount: plugins.length,
    totalDownloads,
    totalLikes,
    ratingCount,
    ratingSum,
    weightedRatingAverage: ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : null,
  };
}

/**
 * Resolves publisher aggregate metrics from live client metrics when at least one plugin in
 * `plugins` has a live metrics entry, falling back to server-precomputed `fallback` metrics
 * otherwise (e.g. before live fetches complete or when live metrics fail/return empty).
 *
 * @param {readonly { readonly id: string }[]} plugins
 * @param {Readonly<Record<string, Readonly<{ downloads: number; likes: number; ratingCount?: number; ratingSum?: number; ratingAverage?: number | null }>>> | null | undefined} liveMetricsById
 * @param {{ pluginCount: number; totalDownloads: number; totalLikes: number; ratingCount: number; ratingSum: number; weightedRatingAverage: number | null }} fallback
 */
export function resolvePublisherMetrics(plugins, liveMetricsById, fallback) {
  const hasLiveMetrics =
    liveMetricsById != null && plugins.some((plugin) => Boolean(liveMetricsById[plugin.id]));
  if (!hasLiveMetrics) return fallback;
  return computePublisherMetrics(plugins, liveMetricsById);
}
