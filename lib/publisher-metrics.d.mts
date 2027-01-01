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
