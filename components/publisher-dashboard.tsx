"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Filter,
  FolderGit2,
  GitPullRequest,
  Heart,
  Loader2,
  MessageSquare,
  Package,
  Pencil,
  PlusCircle,
  RefreshCw,
  Star,
  Undo2,
  Workflow,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuthorProfile } from "@/components/author-profile-provider";
import { trustBadgeClassName } from "@/components/plugin-directory-shared";
import { useLanguage } from "@/components/language-provider";
import { PluginMetadataEditorModal } from "@/components/plugin-metadata-editor-modal";
import { PublisherOidcSetupModal } from "@/components/publisher-oidc-setup-modal";
import { getDashboardCopy } from "@/lib/i18n/publisher-dashboard";
import { getPublisherSharedCopy } from "@/lib/i18n/publisher-shared";
import { getSubmissionErrors } from "@/lib/i18n/submission-errors";
import { PublisherSignInGate } from "@/components/publisher-sign-in-gate";
import { usePublisherAuthSession } from "@/components/use-publisher-auth-session";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusBanner, restoreFocusAfterDismiss } from "@/components/ui/status-banner";
import { resolvePluginPublicRoutePath } from "@/lib/submissions/slug-namespace.mjs";
import {
  type AuthorCatalogedPlugin,
  type AuthorDashboardSummary,
  type AuthorSubmissionPrItem,
  type PluginMetadataUpdateResponse,
  type PluginVisibilityUpdateResponse,
  type SubmissionApiErrorPayload,
  type SubmissionsMineResponse,
  extractRepoFullName,
  resolveSubmissionErrorMessage,
} from "@/lib/auth/client";
import { withBasePath } from "@/lib/base-path.mjs";
import { formatMetricCount, formatRatingAverage } from "@/lib/metrics/client";
import type { PluginTrust } from "@/lib/directory";

const PR_VERSION_PATTERN = /\bv([0-9]+\.[0-9]+\.[0-9]+)\b/;
const DIRECTORY_HOSTED_REPO_LOWER = "turboism/turboism-plugin-directory";

type VisibilityNoticeState = {
  message: string;
  undoPlugin?: AuthorCatalogedPlugin;
};

function resolvePrStatusKey(item: AuthorSubmissionPrItem): "merged" | "open" | "closed" {
  if (item.mergedAt) return "merged";
  return item.state === "open" ? "open" : "closed";
}

function prStatusBadgeClass(statusKey: "merged" | "open" | "closed"): string {
  if (statusKey === "merged") {
    return "border-[var(--tb-border)] bg-[var(--tb-soft)] text-[var(--tb-violet)]";
  }
  if (statusKey === "open") {
    return "border-emerald-300 bg-emerald-50 text-emerald-800";
  }
  return "border-slate-300 bg-slate-100 text-slate-700";
}

function extractTargetVersion(title: string): string | null {
  const match = PR_VERSION_PATTERN.exec(title);
  return match ? match[1] : null;
}

function computeUnrepliedBreakdown(plugins: AuthorCatalogedPlugin[]): {
  visibleUnreplied: number;
  hiddenUnreplied: number;
} {
  let visibleUnreplied = 0;
  let hiddenUnreplied = 0;
  for (const plugin of plugins) {
    const count = plugin.unrepliedReviewCount ?? 0;
    if (plugin.hidden) {
      hiddenUnreplied += count;
    } else {
      visibleUnreplied += count;
    }
  }
  return { visibleUnreplied, hiddenUnreplied };
}

function resolveDashboardSummary(data: SubmissionsMineResponse | null): AuthorDashboardSummary {
  const plugins = data?.catalogedPlugins ?? [];
  const { visibleUnreplied, hiddenUnreplied } = computeUnrepliedBreakdown(plugins);
  if (data?.summary) {
    return {
      ...data.summary,
      hiddenUnrepliedReviewCount: data.summary.hiddenUnrepliedReviewCount ?? hiddenUnreplied,
    };
  }
  let totalDownloads = 0;
  let totalLikes = 0;
  let totalRatingCount = 0;
  let weightedSum = 0;
  for (const plugin of plugins) {
    totalDownloads += plugin.downloads ?? 0;
    totalLikes += plugin.likes ?? 0;
    const count = plugin.ratingCount ?? 0;
    totalRatingCount += count;
    if (count > 0 && typeof plugin.ratingAverage === "number") {
      weightedSum += plugin.ratingAverage * count;
    }
  }
  return {
    totalDownloads,
    totalLikes,
    totalRatingCount,
    weightedRatingAverage:
      totalRatingCount > 0 ? Math.round((weightedSum / totalRatingCount) * 100) / 100 : null,
    totalUnrepliedReviewCount: visibleUnreplied,
    hiddenUnrepliedReviewCount: hiddenUnreplied,
    metricsAvailable: true,
    reviewStatsAvailable: true,
  };
}

/**
 * Publisher Console (/dashboard) displaying submission PR history on the left
 * and published plugins with marketplace visibility controls on the right.
 */
export function PublisherDashboard() {
  const { copy, language } = useLanguage();
  const dashboardCopy = getDashboardCopy(language);
  const sharedCopy = getPublisherSharedCopy(language);
  const submissionErrors = getSubmissionErrors(language);
  const router = useRouter();
  const { session, loading: sessionLoading } = usePublisherAuthSession();
  const { authorProfile, userLogin, isProfileModalOpen, openAuthorProfileModal } =
    useAuthorProfile();
  const [data, setData] = useState<SubmissionsMineResponse | null>(null);
  const [loadingMine, setLoadingMine] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [togglingPluginId, setTogglingPluginId] = useState<string | null>(null);
  const [visibilityNotice, setVisibilityNotice] = useState<VisibilityNoticeState | null>(null);
  const [confirmHidePlugin, setConfirmHidePlugin] = useState<AuthorCatalogedPlugin | null>(null);
  const [editingPlugin, setEditingPlugin] = useState<AuthorCatalogedPlugin | null>(null);
  const [oidcSetupPlugin, setOidcSetupPlugin] = useState<AuthorCatalogedPlugin | null>(null);
  const [unrepliedOnlyFilter, setUnrepliedOnlyFilter] = useState(false);
  const hideTriggerRef = useRef<HTMLButtonElement | null>(null);
  const editTriggerRef = useRef<HTMLButtonElement | null>(null);
  const oidcTriggerRef = useRef<HTMLButtonElement | null>(null);
  const noticeTriggerRef = useRef<HTMLElement | null>(null);
  const pageHeadingRef = useRef<HTMLHeadingElement | null>(null);

  const loadMine = useCallback(
    async (signal?: AbortSignal) => {
      setLoadingMine(true);
      setVisibilityNotice(null);
      try {
        const response = await fetch(withBasePath("/api/submissions/mine"), {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal,
        });
        if (!response.ok) {
          const errPayload = (await response.json().catch(() => ({}))) as SubmissionApiErrorPayload;
          if (!signal?.aborted) {
            setError(
              resolveSubmissionErrorMessage(
                submissionErrors,
                errPayload.error?.code,
                errPayload.error?.message,
              ),
            );
          }
          return;
        }
        const payload = (await response.json()) as SubmissionsMineResponse;
        if (!signal?.aborted) {
          setData(payload);
          setError(null);
        }
      } catch {
        if (!signal?.aborted) {
          setError(submissionErrors.unknown);
        }
      } finally {
        if (!signal?.aborted) {
          setLoadingMine(false);
        }
      }
    },
    [submissionErrors],
  );

  const handleToggleVisibility = useCallback(
    async (plugin: AuthorCatalogedPlugin, targetHidden?: boolean) => {
      const nextHidden = targetHidden ?? !Boolean(plugin.hidden);
      setTogglingPluginId(plugin.pluginId);
      setError(null);
      setVisibilityNotice(null);
      try {
        const response = await fetch(withBasePath("/api/submissions/visibility"), {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pluginId: plugin.pluginId,
            hidden: nextHidden,
          }),
        });
        if (!response.ok) {
          const errPayload = (await response.json().catch(() => ({}))) as SubmissionApiErrorPayload;
          setError(
            resolveSubmissionErrorMessage(
              submissionErrors,
              errPayload.error?.code,
              errPayload.error?.message,
            ),
          );
          return;
        }
        const payload = (await response.json()) as PluginVisibilityUpdateResponse;
        setData((prev) => {
          if (!prev) return prev;
          const nextPlugins = prev.catalogedPlugins.map((entry) =>
            entry.pluginId === plugin.pluginId ? { ...entry, hidden: payload.hidden } : entry,
          );
          const { visibleUnreplied, hiddenUnreplied } = computeUnrepliedBreakdown(nextPlugins);
          return {
            ...prev,
            catalogedPlugins: nextPlugins,
            summary: prev.summary
              ? {
                  ...prev.summary,
                  totalUnrepliedReviewCount: visibleUnreplied,
                  hiddenUnrepliedReviewCount: hiddenUnreplied,
                }
              : prev.summary,
          };
        });
        const baseMessage = payload.hidden
          ? dashboardCopy.visibilityUpdatedHiddenNotice
          : dashboardCopy.visibilityUpdatedVisibleNotice;
        const message = payload.simulated
          ? `${baseMessage} ${dashboardCopy.visibilitySimulatedSuffix}`
          : baseMessage;
        setVisibilityNotice({
          message,
          undoPlugin: payload.hidden ? { ...plugin, hidden: true } : undefined,
        });
        router.refresh();
      } catch {
        setError(submissionErrors.unknown);
      } finally {
        setTogglingPluginId(null);
        setConfirmHidePlugin(null);
      }
    },
    [dashboardCopy, router, submissionErrors],
  );

  const handleMetadataSaveStart = useCallback(() => {
    setVisibilityNotice(null);
  }, []);

  const handleMetadataSaved = useCallback(
    (pluginId: string, payload: PluginMetadataUpdateResponse) => {
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          catalogedPlugins: prev.catalogedPlugins.map((entry) =>
            entry.pluginId === pluginId
              ? {
                  ...entry,
                  author: payload.metadata.author,
                  repository: payload.metadata.repository,
                  support: payload.metadata.support,
                  summary: payload.metadata.summary,
                  category: payload.metadata.category,
                  tags: payload.metadata.tags,
                  localizations: payload.metadata.localizations,
                  ...(payload.media ? { media: payload.media } : {}),
                }
              : entry,
          ),
        };
      });
      const baseMessage = payload.changed
        ? dashboardCopy.editMetadataSuccessNotice
        : dashboardCopy.editMetadataNoChangeNotice;
      setVisibilityNotice({
        message: payload.simulated
          ? `${baseMessage} ${dashboardCopy.editMetadataSimulatedSuffix}`
          : baseMessage,
      });
      setEditingPlugin(null);
      router.refresh();
    },
    [copy, router],
  );

  useEffect(() => {
    if (!session?.authenticated) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadMine(controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [session?.authenticated, loadMine]);

  const activeData = session?.authenticated ? data : null;
  const submissions = activeData?.submissions ?? [];
  const catalogedPlugins = activeData?.catalogedPlugins ?? [];
  const dashboardSummary = resolveDashboardSummary(activeData);
  const metricsAvailable = dashboardSummary.metricsAvailable !== false;
  const reviewStatsAvailable = dashboardSummary.reviewStatsAvailable !== false;
  const hiddenUnrepliedCount = dashboardSummary.hiddenUnrepliedReviewCount ?? 0;
  const isUnrepliedFilterActive = unrepliedOnlyFilter && reviewStatsAvailable;
  const displayedPlugins = isUnrepliedFilterActive
    ? catalogedPlugins.filter((plugin) => !plugin.hidden && (plugin.unrepliedReviewCount ?? 0) > 0)
    : catalogedPlugins;
  const statsDegradedMessage =
    !metricsAvailable && !reviewStatsAvailable
      ? dashboardCopy.statsDegradedAllNotice
      : !metricsAvailable
        ? dashboardCopy.statsDegradedMetricsNotice
        : !reviewStatsAvailable
          ? dashboardCopy.statsDegradedReviewsNotice
          : null;
  const isConfirmingHide =
    confirmHidePlugin !== null && togglingPluginId === confirmHidePlugin.pluginId;

  return (
    <section className="container mx-auto max-w-7xl px-4 py-10 md:px-8">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--tb-muted)] hover:text-[var(--tb-violet)] transition-colors mb-4"
          >
            <ArrowLeft size={15} />
            {copy.backToDirectory}
          </Link>
          <h1
            ref={pageHeadingRef}
            tabIndex={-1}
            className="tb-focus-ring rounded-sm text-3xl md:text-4xl font-bold tracking-tight text-[var(--tb-ink)] mb-2"
          >
            {dashboardCopy.pageTitle}
          </h1>
          <p className="text-base text-[var(--tb-muted)] max-w-2xl leading-relaxed">
            {dashboardCopy.pageSubtitle}
          </p>
        </div>

        {session?.authenticated && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadMine()}
              disabled={loadingMine}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-4 py-2 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw size={14} className={loadingMine ? "animate-spin" : ""} />
              {sharedCopy.refreshButton}
            </button>
            <Link
              href="/submit"
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--tb-violet)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--tb-deep)] transition-colors"
            >
              <PlusCircle size={14} />
              {copy.auth.submitPluginAction}
            </Link>
          </div>
        )}
      </div>

      {sessionLoading || !session?.authenticated ? (
        <PublisherSignInGate
          loading={sessionLoading}
          session={session}
          returnPath="/dashboard"
          title={dashboardCopy.loginRequiredTitle}
          body={dashboardCopy.loginRequiredBody}
          cardClassName="max-w-3xl"
        />
      ) : !activeData && !error ? (
        <div
          role="status"
          aria-busy="true"
          aria-label={dashboardCopy.loadingDashboard}
          className="space-y-6"
        >
          <span className="sr-only">{dashboardCopy.loadingDashboard}</span>
          <div aria-hidden="true" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-[var(--tb-border)] bg-white px-4 py-3.5 sm:px-5 sm:py-4 shadow-sm animate-pulse"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="h-3.5 w-24 rounded bg-[var(--tb-soft)]" />
                  <div className="h-3.5 w-3.5 rounded-full bg-[var(--tb-soft)]" />
                </div>
                <div className="mt-2.5 h-7 w-20 rounded bg-[var(--tb-soft)]" />
              </div>
            ))}
          </div>

          <div aria-hidden="true" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-sm space-y-5 animate-pulse">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--tb-border)]">
                <div className="h-5 w-32 rounded bg-[var(--tb-soft)]" />
                <div className="h-5 w-8 rounded-full bg-[var(--tb-soft)]" />
              </div>
              <div className="space-y-4">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="space-y-2 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="h-4 w-28 rounded-full bg-[var(--tb-soft)]" />
                      <div className="h-6 w-20 rounded-full bg-[var(--tb-soft)]" />
                    </div>
                    <div className="h-4 w-3/4 rounded bg-[var(--tb-soft)]" />
                    <div className="h-3 w-24 rounded bg-[var(--tb-soft)]" />
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7 rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-sm space-y-5 animate-pulse">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--tb-border)]">
                <div className="h-5 w-36 rounded bg-[var(--tb-soft)]" />
                <div className="h-5 w-8 rounded-full bg-[var(--tb-soft)]" />
              </div>
              <div className="space-y-3">
                {[0, 1].map((idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-4 sm:p-5 space-y-3.5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="h-5 w-40 rounded bg-[var(--tb-soft)]" />
                      <div className="h-5 w-20 rounded-full bg-[var(--tb-soft)]" />
                      <div className="h-5 w-14 rounded-full bg-[var(--tb-soft)]" />
                    </div>
                    <div className="h-3.5 w-2/3 rounded bg-[var(--tb-soft)]" />
                    <div className="flex flex-wrap gap-2">
                      <div className="h-5 w-16 rounded-full bg-[var(--tb-soft)]" />
                      <div className="h-5 w-14 rounded-full bg-[var(--tb-soft)]" />
                      <div className="h-5 w-24 rounded-full bg-[var(--tb-soft)]" />
                    </div>
                    <div className="flex flex-wrap gap-2 pt-3 border-t border-[var(--tb-border)]">
                      <div className="h-7 w-28 rounded-full bg-[var(--tb-soft)]" />
                      <div className="h-7 w-24 rounded-full bg-[var(--tb-soft)]" />
                      <div className="h-7 w-24 rounded-full bg-[var(--tb-soft)]" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {error && (
            <StatusBanner tone="error">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="min-w-0 flex-1">{error}</span>
                <button
                  type="button"
                  onClick={() => void loadMine()}
                  disabled={loadingMine}
                  aria-busy={loadingMine}
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-rose-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100 disabled:opacity-60 transition-colors cursor-pointer shrink-0"
                >
                  {loadingMine ? (
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size={13} aria-hidden="true" />
                  )}
                  {copy.retryAction}
                </button>
              </div>
            </StatusBanner>
          )}

          {visibilityNotice && (
            <StatusBanner
              tone="success"
              onDismiss={() => setVisibilityNotice(null)}
              dismissLabel={copy.dismissVisibilityNotice}
              returnFocusRef={noticeTriggerRef}
              fallbackFocusRef={pageHeadingRef}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <CheckCircle2
                    size={17}
                    className="mt-0.5 shrink-0 text-emerald-700"
                    aria-hidden="true"
                  />
                  <span>{visibilityNotice.message}</span>
                </div>
                {visibilityNotice.undoPlugin && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleToggleVisibility(visibilityNotice.undoPlugin!, false);
                      if (
                        typeof window !== "undefined" &&
                        typeof window.requestAnimationFrame === "function"
                      ) {
                        window.requestAnimationFrame(() => {
                          restoreFocusAfterDismiss(noticeTriggerRef, pageHeadingRef);
                        });
                      } else {
                        restoreFocusAfterDismiss(noticeTriggerRef, pageHeadingRef);
                      }
                    }}
                    disabled={togglingPluginId !== null}
                    className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-emerald-400 bg-white px-3 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                  >
                    {togglingPluginId === visibilityNotice.undoPlugin.pluginId ? (
                      <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Undo2 size={12} aria-hidden="true" />
                    )}
                    {dashboardCopy.visibilityUndoButton}
                  </button>
                )}
              </div>
            </StatusBanner>
          )}

          {activeData && statsDegradedMessage && (
            <StatusBanner
              tone="warning"
              className="text-xs sm:text-sm leading-relaxed text-amber-950"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  size={16}
                  className="mt-0.5 shrink-0 text-amber-700"
                  aria-hidden="true"
                />
                <span>{statsDegradedMessage}</span>
              </div>
            </StatusBanner>
          )}

          {activeData && (
            <section
              aria-label={dashboardCopy.metricsSummaryHeading}
              className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4"
            >
              <div className="rounded-2xl border border-[var(--tb-border)] bg-white px-4 py-3.5 sm:px-5 sm:py-4 shadow-sm">
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--tb-muted)]">
                  <span>{dashboardCopy.summaryTotalDownloadsLabel}</span>
                  <ArrowDown
                    size={14}
                    className="shrink-0 text-[var(--tb-violet)]"
                    aria-hidden="true"
                  />
                </div>
                {metricsAvailable ? (
                  <p className="mt-1.5 font-mono text-xl sm:text-2xl font-bold text-[var(--tb-ink)]">
                    {formatMetricCount(dashboardSummary.totalDownloads)}
                  </p>
                ) : (
                  <p
                    title={statsDegradedMessage ?? dashboardCopy.metricUnavailablePlaceholder}
                    className="mt-1.5 text-sm font-semibold text-[var(--tb-muted)]"
                  >
                    {dashboardCopy.metricUnavailablePlaceholder}
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-[var(--tb-border)] bg-white px-4 py-3.5 sm:px-5 sm:py-4 shadow-sm">
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--tb-muted)]">
                  <span>{dashboardCopy.summaryTotalLikesLabel}</span>
                  <Heart size={14} className="shrink-0 text-rose-500" aria-hidden="true" />
                </div>
                {metricsAvailable ? (
                  <p className="mt-1.5 font-mono text-xl sm:text-2xl font-bold text-[var(--tb-ink)]">
                    {formatMetricCount(dashboardSummary.totalLikes)}
                  </p>
                ) : (
                  <p
                    title={statsDegradedMessage ?? dashboardCopy.metricUnavailablePlaceholder}
                    className="mt-1.5 text-sm font-semibold text-[var(--tb-muted)]"
                  >
                    {dashboardCopy.metricUnavailablePlaceholder}
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-[var(--tb-border)] bg-white px-4 py-3.5 sm:px-5 sm:py-4 shadow-sm">
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--tb-muted)]">
                  <span>{dashboardCopy.summaryAverageRatingLabel}</span>
                  <Star
                    size={14}
                    aria-hidden="true"
                    className={
                      metricsAvailable && dashboardSummary.totalRatingCount > 0
                        ? "shrink-0 fill-[var(--tb-star-gold)] text-[var(--tb-star-gold-stroke)]"
                        : "shrink-0 text-[var(--tb-muted)]"
                    }
                  />
                </div>
                {!metricsAvailable ? (
                  <p
                    title={statsDegradedMessage ?? dashboardCopy.metricUnavailablePlaceholder}
                    className="mt-1.5 text-sm font-semibold text-[var(--tb-muted)]"
                  >
                    {dashboardCopy.metricUnavailablePlaceholder}
                  </p>
                ) : dashboardSummary.totalRatingCount > 0 &&
                  typeof dashboardSummary.weightedRatingAverage === "number" ? (
                  <div className="mt-1.5 flex items-baseline gap-2 flex-wrap">
                    <span className="font-mono text-xl sm:text-2xl font-bold text-[var(--tb-ink)]">
                      {formatRatingAverage(dashboardSummary.weightedRatingAverage)}
                    </span>
                    <span className="text-xs text-[var(--tb-muted)]">
                      {dashboardCopy.summaryReviewsCountSuffix.replace(
                        "{count}",
                        formatMetricCount(dashboardSummary.totalRatingCount),
                      )}
                    </span>
                  </div>
                ) : (
                  <p className="mt-1.5 text-sm font-medium text-[var(--tb-muted)]">
                    {dashboardCopy.metricNoRatingYet}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => setUnrepliedOnlyFilter((prev) => !prev)}
                disabled={!reviewStatsAvailable}
                aria-pressed={isUnrepliedFilterActive}
                title={
                  reviewStatsAvailable
                    ? dashboardCopy.unrepliedFilterHint
                    : (statsDegradedMessage ?? dashboardCopy.metricUnavailablePlaceholder)
                }
                className={`tb-focus-ring w-full text-left rounded-2xl border px-4 py-3.5 sm:px-5 sm:py-4 shadow-sm transition-all ${
                  !reviewStatsAvailable
                    ? "border-[var(--tb-border)] bg-white opacity-80 cursor-not-allowed"
                    : isUnrepliedFilterActive
                      ? "border-[var(--tb-violet)] bg-[var(--tb-soft)] ring-2 ring-[var(--tb-violet)]/30 cursor-pointer"
                      : dashboardSummary.totalUnrepliedReviewCount > 0
                        ? "border-amber-300 bg-amber-50/60 hover:border-amber-400 hover:bg-amber-50 cursor-pointer"
                        : "border-[var(--tb-border)] bg-white hover:border-[var(--tb-violet)] cursor-pointer"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--tb-muted)]">
                  <span
                    className={
                      isUnrepliedFilterActive
                        ? "text-[var(--tb-violet)] font-semibold"
                        : reviewStatsAvailable && dashboardSummary.totalUnrepliedReviewCount > 0
                          ? "text-amber-900"
                          : undefined
                    }
                  >
                    {dashboardCopy.summaryUnrepliedReviewsLabel}
                  </span>
                  <MessageSquare
                    size={14}
                    aria-hidden="true"
                    className={
                      isUnrepliedFilterActive
                        ? "shrink-0 text-[var(--tb-violet)]"
                        : reviewStatsAvailable && dashboardSummary.totalUnrepliedReviewCount > 0
                          ? "shrink-0 text-amber-600"
                          : "shrink-0 text-[var(--tb-muted)]"
                    }
                  />
                </div>
                {reviewStatsAvailable ? (
                  <>
                    <p
                      className={`mt-1.5 font-mono text-xl sm:text-2xl font-bold ${
                        isUnrepliedFilterActive
                          ? "text-[var(--tb-violet)]"
                          : dashboardSummary.totalUnrepliedReviewCount > 0
                            ? "text-amber-950"
                            : "text-[var(--tb-ink)]"
                      }`}
                    >
                      {formatMetricCount(dashboardSummary.totalUnrepliedReviewCount)}
                    </p>
                    {hiddenUnrepliedCount > 0 && (
                      <p className="mt-1 text-[11px] font-medium text-amber-900/80">
                        {dashboardCopy.summaryHiddenUnrepliedHint.replace(
                          "{count}",
                          formatMetricCount(hiddenUnrepliedCount),
                        )}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="mt-1.5 text-sm font-semibold text-[var(--tb-muted)]">
                    {dashboardCopy.metricUnavailablePlaceholder}
                  </p>
                )}
              </button>
            </section>
          )}

          {activeData && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left column: Submission History */}
              <section className="lg:col-span-5 rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-sm space-y-5">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--tb-border)]">
                  <div className="flex items-center gap-2">
                    <GitPullRequest size={18} className="text-[var(--tb-violet)]" />
                    <h2 className="text-lg font-bold text-[var(--tb-ink)]">
                      {dashboardCopy.prsSectionTitle}
                    </h2>
                  </div>
                  <span className="inline-flex items-center rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-2.5 py-0.5 font-mono text-xs font-semibold text-[var(--tb-muted)]">
                    {submissions.length}
                  </span>
                </div>

                {activeData && !activeData.prIntegrationConfigured && (
                  <StatusBanner tone="warning" className="text-xs leading-relaxed text-amber-950">
                    {dashboardCopy.prIntegrationNotice}
                  </StatusBanner>
                )}

                {activeData && submissions.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[var(--tb-border)] bg-[var(--tb-paper)] px-5 py-8 text-center text-sm text-[var(--tb-muted)]">
                    {dashboardCopy.noPrsYet}
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--tb-border)]">
                    {submissions.map((item) => {
                      const statusKey = resolvePrStatusKey(item);
                      const targetVersion = extractTargetVersion(item.title);
                      return (
                        <li key={item.number} className="py-4 first:pt-0 last:pb-0 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${prStatusBadgeClass(statusKey)}`}
                              >
                                {dashboardCopy.prStatusLabels[statusKey] ?? item.state}
                              </span>
                              <span className="font-mono text-xs text-[var(--tb-muted)]">
                                #{item.number}
                              </span>
                              {targetVersion && (
                                <span className="rounded border border-[var(--tb-border)] bg-[var(--tb-paper)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--tb-ink)]">
                                  v{targetVersion}
                                </span>
                              )}
                              {item.slug && (
                                <span className="font-mono text-xs text-[var(--tb-violet)]">
                                  /{item.slug}
                                </span>
                              )}
                            </div>

                            <a
                              href={item.htmlUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-1 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors shrink-0"
                            >
                              {dashboardCopy.openPrOnGitHub}
                              <ArrowUpRight size={13} />
                            </a>
                          </div>

                          <p className="text-sm font-semibold text-[var(--tb-ink)] leading-snug break-words">
                            {item.title}
                          </p>

                          <p className="text-xs text-[var(--tb-muted)] font-mono">
                            {dashboardCopy.prUpdatedLabel}: {item.updatedAt.slice(0, 10)}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Right column: Published Plugins */}
              <section className="lg:col-span-7 rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-sm space-y-5">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--tb-border)]">
                  <div className="flex items-center gap-2">
                    <FolderGit2 size={18} className="text-[var(--tb-violet)]" />
                    <h2 className="text-lg font-bold text-[var(--tb-ink)]">
                      {dashboardCopy.claimedSectionTitle}
                    </h2>
                  </div>
                  <span className="inline-flex items-center rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-2.5 py-0.5 font-mono text-xs font-semibold text-[var(--tb-muted)]">
                    {isUnrepliedFilterActive
                      ? `${displayedPlugins.length} / ${catalogedPlugins.length}`
                      : catalogedPlugins.length}
                  </span>
                </div>

                {isUnrepliedFilterActive && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-soft)]/70 px-3.5 py-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--tb-violet)]">
                      <Filter size={13} aria-hidden="true" />
                      <span>{dashboardCopy.unrepliedFilterActiveLabel}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setUnrepliedOnlyFilter(false)}
                      className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-white px-2.5 py-1 text-xs font-semibold text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
                    >
                      <X size={12} aria-hidden="true" />
                      <span>{dashboardCopy.unrepliedFilterClearButton}</span>
                    </button>
                  </div>
                )}

                {activeData && catalogedPlugins.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--tb-border)] bg-[var(--tb-paper)] p-8 text-center space-y-4">
                    <p className="text-sm text-[var(--tb-muted)]">
                      {dashboardCopy.noClaimedPlugins}
                    </p>
                    <Link
                      href="/submit"
                      className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-5 py-2.5 text-sm font-medium text-white hover:bg-[var(--tb-deep)] transition-colors"
                    >
                      <PlusCircle size={15} />
                      {dashboardCopy.submitFirstPluginButton}
                    </Link>
                  </div>
                ) : displayedPlugins.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--tb-border)] bg-[var(--tb-paper)] p-8 text-center space-y-3">
                    <p className="text-sm text-[var(--tb-muted)]">
                      {dashboardCopy.unrepliedFilterEmptyNotice}
                    </p>
                    {hiddenUnrepliedCount > 0 && (
                      <p className="text-xs font-medium text-amber-900">
                        {dashboardCopy.summaryHiddenUnrepliedHint.replace(
                          "{count}",
                          formatMetricCount(hiddenUnrepliedCount),
                        )}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => setUnrepliedOnlyFilter(false)}
                      className="tb-focus-ring inline-flex items-center justify-center rounded-full border border-[var(--tb-border)] bg-white px-4 py-1.5 text-xs font-semibold text-[var(--tb-violet)] hover:border-[var(--tb-violet)] hover:bg-[var(--tb-soft)] transition-colors cursor-pointer"
                    >
                      {dashboardCopy.unrepliedFilterClearButton}
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {displayedPlugins.map((plugin) => {
                      const hostRepo = plugin.releaseHostRepository ?? plugin.repository;
                      const ownerRepo = extractRepoFullName(hostRepo);
                      const isDirectHosted =
                        Boolean(plugin.isDirectHosted) ||
                        ownerRepo.toLowerCase() === DIRECTORY_HOSTED_REPO_LOWER;
                      const submitHref = isDirectHosted
                        ? `/submit?mode=upload&slug=${encodeURIComponent(plugin.slug)}`
                        : `/submit?mode=github&repo=${encodeURIComponent(ownerRepo)}`;
                      const trustValue: PluginTrust =
                        plugin.trust === "official" ? "official" : "reviewed-third-party";
                      const isHidden = Boolean(plugin.hidden);
                      const isToggling = togglingPluginId === plugin.pluginId;
                      const publicHref = resolvePluginPublicRoutePath(
                        { slug: plugin.slug, trust: plugin.trust },
                        activeData?.user?.login,
                      );
                      const reviewsHref = `${publicHref}#plugin-reviews`;
                      const unrepliedReviewsHref = `${publicHref}?unreplied=true#plugin-reviews`;
                      const pluginDownloads = plugin.downloads ?? 0;
                      const pluginLikes = plugin.likes ?? 0;
                      const pluginRatingCount = plugin.ratingCount ?? 0;
                      const pluginRatingAverage = plugin.ratingAverage ?? null;
                      const pluginUnrepliedCount = plugin.unrepliedReviewCount ?? 0;

                      return (
                        <article
                          key={plugin.pluginId}
                          className={`flex flex-col gap-3.5 rounded-2xl border p-4 sm:p-5 transition-colors ${
                            isHidden
                              ? "border-dashed border-amber-300 bg-amber-50/40"
                              : "border-[var(--tb-border)] bg-[var(--tb-paper)]"
                          }`}
                        >
                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                              <h3 className="text-base font-bold text-[var(--tb-ink)] leading-snug">
                                {plugin.name}
                              </h3>
                              <span
                                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${trustBadgeClassName(trustValue)}`}
                              >
                                {trustValue === "official" ? copy.official : copy.reviewed}
                              </span>
                              {isDirectHosted && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-[var(--tb-soft)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--tb-violet)]">
                                  <Package size={11} />
                                  {dashboardCopy.directHostedBadge}
                                </span>
                              )}
                              {plugin.latestVersion && (
                                <span className="rounded border border-[var(--tb-border)] bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--tb-ink)]">
                                  v{plugin.latestVersion}
                                </span>
                              )}
                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                                  isHidden
                                    ? "border-amber-300 bg-amber-100/80 text-amber-900"
                                    : "border-emerald-300 bg-emerald-50 text-emerald-800"
                                }`}
                              >
                                {isHidden ? <EyeOff size={11} /> : <Eye size={11} />}
                                {isHidden
                                  ? dashboardCopy.visibilityHiddenBadge
                                  : dashboardCopy.visibilityVisibleBadge}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--tb-muted)]">
                              <span className="font-mono break-all">{plugin.pluginId}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {dashboardCopy.releasesCountLabel}: {plugin.releasesCount}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {dashboardCopy.claimedAtLabel}: {plugin.claimedAt.slice(0, 10)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <a
                                href={plugin.repository}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-mono text-xs text-[var(--tb-violet)] hover:underline break-all"
                              >
                                {plugin.repository.startsWith("https://github.com/")
                                  ? extractRepoFullName(plugin.repository)
                                  : plugin.repository}
                                <ArrowUpRight size={13} className="shrink-0" />
                              </a>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <span
                                title={
                                  metricsAvailable
                                    ? dashboardCopy.metricDownloadsLabel
                                    : (statsDegradedMessage ??
                                      dashboardCopy.metricUnavailablePlaceholder)
                                }
                                className="inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--tb-muted)]"
                              >
                                <ArrowDown size={11} aria-hidden="true" />
                                <span
                                  className={metricsAvailable ? undefined : "font-sans font-medium"}
                                >
                                  {metricsAvailable
                                    ? formatMetricCount(pluginDownloads)
                                    : dashboardCopy.metricUnavailablePlaceholder}
                                </span>
                                <span className="sr-only">
                                  {dashboardCopy.metricDownloadsLabel}
                                </span>
                              </span>

                              <span
                                title={
                                  metricsAvailable
                                    ? dashboardCopy.metricLikesLabel
                                    : (statsDegradedMessage ??
                                      dashboardCopy.metricUnavailablePlaceholder)
                                }
                                className="inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--tb-muted)]"
                              >
                                <Heart size={11} aria-hidden="true" className="text-rose-500" />
                                <span
                                  className={metricsAvailable ? undefined : "font-sans font-medium"}
                                >
                                  {metricsAvailable
                                    ? formatMetricCount(pluginLikes)
                                    : dashboardCopy.metricUnavailablePlaceholder}
                                </span>
                                <span className="sr-only">{dashboardCopy.metricLikesLabel}</span>
                              </span>

                              {!isHidden ? (
                                <Link
                                  href={reviewsHref}
                                  title={
                                    metricsAvailable
                                      ? undefined
                                      : (statsDegradedMessage ??
                                        dashboardCopy.metricUnavailablePlaceholder)
                                  }
                                  className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--tb-ink)] hover:border-yellow-400 hover:bg-yellow-50/70 hover:text-[var(--tb-star-gold-text)] transition-colors"
                                >
                                  <Star
                                    size={11}
                                    aria-hidden="true"
                                    className={
                                      metricsAvailable && pluginRatingCount > 0
                                        ? "fill-[var(--tb-star-gold)] text-[var(--tb-star-gold-stroke)]"
                                        : "text-[var(--tb-muted)]"
                                    }
                                  />
                                  {!metricsAvailable ? (
                                    <span className="font-sans font-medium text-[var(--tb-muted)]">
                                      {dashboardCopy.metricUnavailablePlaceholder}
                                    </span>
                                  ) : pluginRatingCount > 0 &&
                                    typeof pluginRatingAverage === "number" ? (
                                    <span>
                                      {formatRatingAverage(pluginRatingAverage)} (
                                      {formatMetricCount(pluginRatingCount)})
                                    </span>
                                  ) : (
                                    <span className="font-sans font-medium text-[var(--tb-muted)]">
                                      {dashboardCopy.metricNoRatingYet}
                                    </span>
                                  )}
                                  <span className="sr-only">
                                    {" — "}
                                    {dashboardCopy.viewReviewsJumpTitle.replace(
                                      "{name}",
                                      plugin.name,
                                    )}
                                  </span>
                                </Link>
                              ) : (
                                <span
                                  title={
                                    metricsAvailable
                                      ? dashboardCopy.metricRatingLabel
                                      : (statsDegradedMessage ??
                                        dashboardCopy.metricUnavailablePlaceholder)
                                  }
                                  className="inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--tb-muted)]"
                                >
                                  <Star
                                    size={11}
                                    aria-hidden="true"
                                    className={
                                      metricsAvailable && pluginRatingCount > 0
                                        ? "fill-[var(--tb-star-gold)] text-[var(--tb-star-gold-stroke)]"
                                        : "text-[var(--tb-muted)]"
                                    }
                                  />
                                  {!metricsAvailable ? (
                                    <span className="font-sans font-medium">
                                      {dashboardCopy.metricUnavailablePlaceholder}
                                    </span>
                                  ) : pluginRatingCount > 0 &&
                                    typeof pluginRatingAverage === "number" ? (
                                    <span>
                                      {formatRatingAverage(pluginRatingAverage)} (
                                      {formatMetricCount(pluginRatingCount)})
                                    </span>
                                  ) : (
                                    <span className="font-sans font-medium">
                                      {dashboardCopy.metricNoRatingYet}
                                    </span>
                                  )}
                                  <span className="sr-only">{dashboardCopy.metricRatingLabel}</span>
                                </span>
                              )}

                              {!isHidden && reviewStatsAvailable && pluginUnrepliedCount > 0 && (
                                <Link
                                  href={unrepliedReviewsHref}
                                  className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 hover:border-amber-400 hover:bg-amber-100 transition-colors"
                                >
                                  <MessageSquare size={11} aria-hidden="true" />
                                  <span>
                                    {dashboardCopy.unrepliedReviewsBadge.replace(
                                      "{count}",
                                      formatMetricCount(pluginUnrepliedCount),
                                    )}
                                  </span>
                                  <ArrowUpRight size={11} aria-hidden="true" />
                                  <span className="sr-only">
                                    {" — "}
                                    {dashboardCopy.unrepliedReviewsJumpTitle
                                      .replace("{name}", plugin.name)
                                      .replace("{count}", formatMetricCount(pluginUnrepliedCount))}
                                  </span>
                                </Link>
                              )}

                              {isHidden && reviewStatsAvailable && pluginUnrepliedCount > 0 && (
                                <span
                                  title={dashboardCopy.hiddenPluginUnrepliedHint}
                                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-amber-300 bg-amber-50/80 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900"
                                >
                                  <MessageSquare size={11} aria-hidden="true" />
                                  <span>
                                    {dashboardCopy.unrepliedReviewsBadge.replace(
                                      "{count}",
                                      formatMetricCount(pluginUnrepliedCount),
                                    )}
                                  </span>
                                </span>
                              )}
                            </div>

                            {isHidden && (
                              <p className="text-xs text-amber-900 bg-amber-100/60 border border-amber-200 rounded-lg px-3 py-1.5">
                                {dashboardCopy.visibilityHiddenHint}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[var(--tb-border)]">
                            <Link
                              href={submitHref}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--tb-violet)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--tb-deep)] transition-colors whitespace-nowrap"
                            >
                              <PlusCircle size={13} />
                              {dashboardCopy.submitNewReleaseButton}
                            </Link>
                            {!isDirectHosted && (
                              <button
                                type="button"
                                onClick={(event) => {
                                  oidcTriggerRef.current = event.currentTarget;
                                  setOidcSetupPlugin(plugin);
                                }}
                                className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-violet)]/40 bg-[var(--tb-soft)] px-3.5 py-1.5 text-xs font-medium text-[var(--tb-violet)] hover:border-[var(--tb-violet)] hover:bg-[var(--tb-violet)] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Workflow size={13} aria-hidden="true" />
                                {dashboardCopy.oidcSetupButton}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(event) => {
                                editTriggerRef.current = event.currentTarget;
                                noticeTriggerRef.current = event.currentTarget;
                                setEditingPlugin(plugin);
                              }}
                              className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Pencil size={13} />
                              {dashboardCopy.editMetadataButton}
                            </button>
                            {!isHidden && (
                              <Link
                                href={publicHref}
                                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors whitespace-nowrap"
                              >
                                {dashboardCopy.viewListingButton}
                              </Link>
                            )}
                            <button
                              type="button"
                              onClick={(event) => {
                                noticeTriggerRef.current = event.currentTarget;
                                if (isHidden) {
                                  void handleToggleVisibility(plugin, false);
                                } else {
                                  hideTriggerRef.current = event.currentTarget;
                                  setConfirmHidePlugin(plugin);
                                }
                              }}
                              disabled={isToggling || togglingPluginId !== null}
                              className={`tb-focus-ring inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap ${
                                isHidden
                                  ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                  : "border-[var(--tb-border)] bg-white text-[var(--tb-muted)] hover:border-amber-400 hover:bg-amber-50 hover:text-amber-900"
                              }`}
                            >
                              {isToggling ? (
                                <Loader2 size={13} className="animate-spin" />
                              ) : isHidden ? (
                                <Eye size={13} />
                              ) : (
                                <EyeOff size={13} />
                              )}
                              {isToggling
                                ? dashboardCopy.visibilityUpdatingLabel
                                : isHidden
                                  ? dashboardCopy.visibilityShowButton
                                  : dashboardCopy.visibilityHideButton}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}

      <Dialog
        open={Boolean(session?.authenticated && confirmHidePlugin)}
        onOpenChange={(open) => {
          if (!open && !isConfirmingHide) {
            setConfirmHidePlugin(null);
          }
        }}
      >
        <DialogContent
          className="max-w-md rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-xl"
          finalFocus={hideTriggerRef}
        >
          <div className="flex items-start justify-between gap-4 mb-4">
            <DialogHeader>
              <DialogTitle className="text-base font-bold text-[var(--tb-ink)]">
                {dashboardCopy.hideConfirmTitle}
              </DialogTitle>
              <DialogDescription className="text-sm text-[var(--tb-muted)] leading-relaxed">
                {dashboardCopy.hideConfirmDescription}
              </DialogDescription>
            </DialogHeader>
            <DialogClose
              aria-label={copy.auth.closeModal}
              disabled={isConfirmingHide}
              className="tb-focus-ring rounded-lg p-1.5 text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)] transition-colors cursor-pointer disabled:opacity-50"
            >
              <X size={16} aria-hidden="true" />
            </DialogClose>
          </div>

          {confirmHidePlugin && (
            <div className="mb-5 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-4 py-3 space-y-1">
              <p className="text-sm font-semibold text-[var(--tb-ink)] break-words">
                {confirmHidePlugin.name}
              </p>
              <p className="text-xs text-[var(--tb-muted)]">
                <span>{sharedCopy.pluginIdLabel}: </span>
                <span className="font-mono break-all text-[var(--tb-ink)]">
                  {confirmHidePlugin.pluginId}
                </span>
              </p>
            </div>
          )}

          <DialogFooter className="pt-4 border-t border-[var(--tb-border)]">
            <DialogClose
              disabled={isConfirmingHide}
              className="tb-focus-ring inline-flex items-center justify-center rounded-full border border-[var(--tb-border)] bg-white px-4 py-2 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-50"
            >
              {dashboardCopy.hideConfirmCancelButton}
            </DialogClose>
            <button
              type="button"
              disabled={isConfirmingHide || !confirmHidePlugin}
              onClick={() => {
                if (confirmHidePlugin) {
                  void handleToggleVisibility(confirmHidePlugin, true);
                }
              }}
              className="tb-focus-ring inline-flex items-center justify-center gap-1.5 rounded-full border border-amber-700 bg-amber-700 px-5 py-2 text-xs font-medium text-white hover:bg-amber-800 transition-colors cursor-pointer disabled:opacity-50"
            >
              {isConfirmingHide ? (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              ) : (
                <EyeOff size={13} aria-hidden="true" />
              )}
              {isConfirmingHide
                ? dashboardCopy.visibilityUpdatingLabel
                : dashboardCopy.hideConfirmConfirmButton}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PluginMetadataEditorModal
        plugin={editingPlugin}
        authorProfile={authorProfile}
        userLogin={userLogin}
        isAuthorProfileModalOpen={isProfileModalOpen}
        onOpenAuthorProfile={openAuthorProfileModal}
        finalFocus={editTriggerRef}
        onClose={() => setEditingPlugin(null)}
        onSaveStart={handleMetadataSaveStart}
        onSaved={handleMetadataSaved}
      />

      <PublisherOidcSetupModal
        plugin={session?.authenticated ? oidcSetupPlugin : null}
        userLogin={activeData?.user?.login ?? userLogin}
        finalFocus={oidcTriggerRef}
        onClose={() => setOidcSetupPlugin(null)}
      />
    </section>
  );
}
