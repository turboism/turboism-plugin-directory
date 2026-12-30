"use client";

import Link from "next/link";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUpRight,
  Globe,
  Heart,
  Mail,
  Package,
  ShieldCheck,
  Star,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { DirectoryBrowser } from "@/components/directory-browser";
import { useLanguage } from "@/components/language-provider";
import {
  type FrameworkChannelHeads,
  trustBadgeClassName,
} from "@/components/plugin-directory-shared";
import type { PublisherAggregateMetrics, PublisherProfile } from "@/lib/directory";
import { getPublisherProfileCopy } from "@/lib/i18n/publisher-profile";
import {
  type PluginMetricCounts,
  formatMetricCount,
  formatRatingAverage,
} from "@/lib/metrics/client";

function computeLiveMetrics(
  pluginIds: readonly string[],
  metricsById: Readonly<Record<string, PluginMetricCounts>>,
  fallback: PublisherAggregateMetrics,
): PublisherAggregateMetrics {
  let hasAny = false;
  let totalDownloads = 0;
  let totalLikes = 0;
  let ratingCount = 0;
  let ratingSum = 0;

  for (const id of pluginIds) {
    const metric = metricsById[id];
    if (!metric) continue;
    hasAny = true;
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

  if (!hasAny) return fallback;

  return {
    pluginCount: pluginIds.length,
    totalDownloads,
    totalLikes,
    ratingCount,
    ratingSum,
    weightedRatingAverage: ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : null,
  };
}

export function PublisherProfileView({
  profile,
  frameworkChannels = {},
  initialMetrics = {},
}: {
  profile: PublisherProfile;
  frameworkChannels?: FrameworkChannelHeads;
  initialMetrics?: Record<string, PluginMetricCounts>;
}) {
  const { copy, language } = useLanguage();
  const profileCopy = getPublisherProfileCopy(language);
  const [liveMetricsById, setLiveMetricsById] =
    useState<Record<string, PluginMetricCounts>>(initialMetrics);

  const pluginIds = useMemo(() => profile.plugins.map((plugin) => plugin.id), [profile.plugins]);

  const handleMetricsChange = useCallback((nextMetrics: Record<string, PluginMetricCounts>) => {
    setLiveMetricsById(nextMetrics);
  }, []);

  const aggregateMetrics = useMemo(
    () => computeLiveMetrics(pluginIds, liveMetricsById, profile.metrics),
    [pluginIds, liveMetricsById, profile.metrics],
  );

  const isOfficial = profile.kind === "official";
  const githubHandle = isOfficial ? "turboism" : (profile.verifiedOwnerLogin ?? profile.slug);

  const headerSlot = (
    <div className="mb-8 space-y-5">
      <div>
        <Link
          href="/"
          className="tb-focus-ring inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-[var(--tb-muted)] hover:text-[var(--tb-violet)] transition-colors"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          <span>{copy.backToDirectory}</span>
        </Link>
      </div>

      <header className="rounded-3xl border border-[var(--tb-border)] bg-white p-6 md:p-8 shadow-xs">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {isOfficial && (
                <span
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 font-mono text-xs font-semibold uppercase tracking-wider ${trustBadgeClassName("official")}`}
                >
                  <ShieldCheck size={13} aria-hidden="true" />
                  <span>{profileCopy.officialTeamBadge}</span>
                </span>
              )}

              <a
                href={profile.githubUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={`${profileCopy.githubProfileLinkLabel}: @${githubHandle}`}
                className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-1 font-mono text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors"
              >
                <span>@{githubHandle}</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </a>

              {profile.website && (
                <a
                  href={profile.website}
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-label={`${profileCopy.websiteLinkLabel}: ${profile.website}`}
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-1 font-mono text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors"
                >
                  <Globe size={12} aria-hidden="true" />
                  <span>{profile.website.replace(/^https?:\/\//i, "").replace(/\/+$/, "")}</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
              )}

              {profile.email && (
                <a
                  href={`mailto:${profile.email}`}
                  aria-label={`${profileCopy.emailLinkLabel}: ${profile.email}`}
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-1 font-mono text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors"
                >
                  <Mail size={12} aria-hidden="true" />
                  <span>{profile.email}</span>
                </a>
              )}
            </div>

            <h1
              id="publisher-heading"
              className="text-3xl md:text-4xl font-extrabold tracking-tight text-[var(--tb-ink)] break-words"
            >
              {profile.displayName}
            </h1>

            <p className="text-sm md:text-base text-[var(--tb-muted)] max-w-2xl leading-relaxed">
              {isOfficial ? profileCopy.officialDescription : profileCopy.creatorDescription}
            </p>

            {profile.aliases.length > 0 && (
              <p className="text-xs text-[var(--tb-muted)]">
                <span className="font-semibold text-[var(--tb-ink)]">
                  {profileCopy.alsoPublishedAsLabel}:
                </span>{" "}
                <span>{profile.aliases.join(" · ")}</span>
              </p>
            )}
          </div>

          <dl className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-3 shrink-0">
            <div className="rounded-2xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-4 py-3 min-w-[7.5rem]">
              <dt className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[var(--tb-muted)]">
                <Package size={12} aria-hidden="true" />
                <span>{profileCopy.statPluginsLabel}</span>
              </dt>
              <dd className="mt-1 font-mono text-xl font-bold text-[var(--tb-ink)]">
                {formatMetricCount(aggregateMetrics.pluginCount)}
              </dd>
            </div>

            <div className="rounded-2xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-4 py-3 min-w-[7.5rem]">
              <dt className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[var(--tb-muted)]">
                <ArrowDown size={12} aria-hidden="true" />
                <span>{profileCopy.statDownloadsLabel}</span>
              </dt>
              <dd className="mt-1 font-mono text-xl font-bold text-[var(--tb-ink)]">
                {formatMetricCount(aggregateMetrics.totalDownloads)}
              </dd>
            </div>

            <div className="rounded-2xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-4 py-3 min-w-[7.5rem]">
              <dt className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[var(--tb-muted)]">
                <Heart size={12} aria-hidden="true" />
                <span>{profileCopy.statLikesLabel}</span>
              </dt>
              <dd className="mt-1 font-mono text-xl font-bold text-[var(--tb-ink)]">
                {formatMetricCount(aggregateMetrics.totalLikes)}
              </dd>
            </div>

            <div className="rounded-2xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-4 py-3 min-w-[7.5rem]">
              <dt className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[var(--tb-muted)]">
                <Star
                  size={12}
                  className="fill-[var(--tb-star-gold)] text-[var(--tb-star-gold-stroke)]"
                  aria-hidden="true"
                />
                <span>{profileCopy.statRatingLabel}</span>
              </dt>
              <dd className="mt-1">
                {aggregateMetrics.ratingCount > 0 &&
                aggregateMetrics.weightedRatingAverage !== null ? (
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono text-xl font-bold text-[var(--tb-star-gold-text)]">
                      {formatRatingAverage(aggregateMetrics.weightedRatingAverage)}
                    </span>
                    <span className="text-[11px] text-[var(--tb-muted)] whitespace-nowrap">
                      {profileCopy.statRatingCountLabel.replace(
                        "{count}",
                        formatMetricCount(aggregateMetrics.ratingCount),
                      )}
                    </span>
                  </div>
                ) : (
                  <span className="text-xs font-medium text-[var(--tb-muted)]">
                    {profileCopy.statNoRatingsLabel}
                  </span>
                )}
              </dd>
            </div>
          </dl>
        </div>
      </header>
    </div>
  );

  return (
    <DirectoryBrowser
      plugins={profile.plugins}
      frameworkChannels={frameworkChannels}
      initialMetrics={initialMetrics}
      header={headerSlot}
      headingId="publisher-heading"
      hideSourceFilter
      currentPublisherSlug={profile.slug}
      onMetricsChange={handleMetricsChange}
    />
  );
}
