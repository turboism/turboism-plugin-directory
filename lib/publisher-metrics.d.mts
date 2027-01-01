import type { PluginMetricCounts } from "./metrics/client";

export interface PublisherAggregateMetrics {
  pluginCount: number;
  totalDownloads: number;
  totalLikes: number;
  ratingCount: number;
  ratingSum: number;
  weightedRatingAverage: number | null;
}

export declare function computePublisherMetrics(
  plugins: readonly { readonly id: string }[],
  metricsMap?: Readonly<Record<string, Readonly<PluginMetricCounts>>>,
): PublisherAggregateMetrics;

export declare function resolvePublisherMetrics(
  plugins: readonly { readonly id: string }[],
  liveMetricsById: Readonly<Record<string, Readonly<PluginMetricCounts>>> | null | undefined,
  fallback: PublisherAggregateMetrics,
): PublisherAggregateMetrics;
