"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileText,
  Flag,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Star,
  X,
} from "lucide-react";
import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  DependencyPluginTarget,
  PluginEntry,
  PluginRelationReason,
  PluginRuntime,
  RelatedPluginCardItem,
} from "@/lib/directory";
import {
  type PluginMetricCounts,
  fetchPluginMetrics,
  formatMetricCount,
  formatRatingAverage,
  hasClientLikeIdentity,
  togglePluginLikeRequest,
  trackPluginDownload,
} from "@/lib/metrics/client";
import { AUTH_SESSION_SYNCED_EVENT, getLastKnownAuthenticated } from "@/lib/auth/client";
import {
  SECURITY_ADVISORY_URL,
  buildPluginDetailHref,
  buildPluginReportUrl,
  comparePluginReleases,
  formatFrameworkRequirement,
  formatPluginVersionLabel,
  frameworkFloorOf,
  parseDirectoryReturnContext,
  resolveExternalPluginLink,
  resolveLocalizedPlugin,
} from "@/lib/directory-view.mjs";
import { getPublisherProfileCopy } from "@/lib/i18n/publisher-profile";
import { useLanguage, type Copy as LanguageCopy } from "@/components/language-provider";
import {
  PermissionRiskSummaryStrip,
  PermissionTieredList,
  ReleaseDiffPermissionList,
} from "@/components/permission-list";
import { PluginReviewsSection } from "@/components/plugin-reviews-section";
import {
  classifyReleaseDiffPermissions,
  summarizePermissionRisks,
} from "@/lib/permissions/taxonomy.mjs";
import {
  type FrameworkChannelHeads,
  PluginLikeButton,
  buildTurboismDocsUrl,
  formatCubismRange,
  isZipPluginArchive,
  runtimeBadgeClassName,
  trustBadgeClassName,
} from "@/components/plugin-directory-shared";
import { ScrollRegion } from "@/components/scroll-region";
import { PluginMediaGallery } from "@/components/plugin-media-gallery";
import { LiveRegion } from "@/components/ui/live-region";
import { ResilientMediaImage } from "@/components/ui/resilient-media-image";
import { StatusBanner } from "@/components/ui/status-banner";
import { useVersionedChangelog } from "@/components/use-versioned-changelog";
import { useVersionedReadme } from "@/components/use-versioned-readme";
import {
  deriveGitRefFromReleaseUrl,
  renderSafeReadmeMarkdown,
  selectLocalizedReadme,
} from "@/lib/readme-renderer";
import {
  buildPublisherProfilePath,
  resolvePluginPublisherSlug,
} from "@/lib/submissions/slug-namespace.mjs";
import { BASE_PATH, SITE_ORIGIN } from "@/lib/seo";

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback when clipboard API is blocked.
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function isGitHubRepositoryUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "github.com") {
      return false;
    }
    const parts = parsed.pathname.split("/").filter(Boolean);
    return parts.length >= 2;
  } catch {
    return false;
  }
}

function resolveSafeReleaseUrl(rawUrl?: string): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

const COMPACT_CHANGELOG_PROSE_CLASS =
  "prose prose-sm prose-slate max-w-none text-sm text-[var(--tb-ink)] leading-relaxed " +
  "[&>h2]:text-base [&>h2]:font-bold [&>h2]:text-[var(--tb-ink)] [&>h2]:mt-3 [&>h2]:mb-1.5 " +
  "[&>h3]:text-sm [&>h3]:font-semibold [&>h3]:text-[var(--tb-ink)] [&>h3]:mt-2.5 [&>h3]:mb-1 " +
  "[&>p]:my-2 [&>ul]:my-2 [&>ul]:list-disc [&>ul]:pl-5 [&>ul]:space-y-1 " +
  "[&>ol]:my-2 [&>ol]:list-decimal [&>ol]:pl-5 [&>ol]:space-y-1 " +
  "[&_code]:font-mono [&_code]:text-xs [&_code]:bg-[var(--tb-soft)] [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded";

function VersionHistoryChangelogRow({
  version,
  recommendedVersion,
  catalogLocale,
  changelogBasePath,
  initialChangelogs,
  repositoryUrl,
  releaseUrl,
  sourceRevision,
  colSpan,
  copy,
}: {
  version: string;
  recommendedVersion: string;
  catalogLocale: string;
  changelogBasePath?: string;
  initialChangelogs: Record<string, string>;
  repositoryUrl?: string;
  releaseUrl?: string;
  sourceRevision?: string;
  colSpan: number;
  copy: LanguageCopy;
}) {
  const { status, changelogs, retry } = useVersionedChangelog({
    selectedVersion: version,
    recommendedVersion,
    catalogLocale,
    changelogBasePath,
    initialChangelogs,
    enabled: true,
  });
  const { content } = selectLocalizedReadme(changelogs, catalogLocale);
  const gitRef = useMemo(
    () => deriveGitRefFromReleaseUrl(repositoryUrl, releaseUrl, sourceRevision),
    [repositoryUrl, releaseUrl, sourceRevision],
  );
  const html = useMemo(
    () =>
      content
        ? renderSafeReadmeMarkdown(content, repositoryUrl, {
            gitRef,
            idPrefix: `history-changelog-${version.replace(/[^A-Za-z0-9_-]/g, "-")}-`,
          })
        : "",
    [content, repositoryUrl, gitRef, version],
  );
  const safeReleaseUrl = resolveSafeReleaseUrl(releaseUrl);

  return (
    <tr
      id={`version-changelog-${version}`}
      className="border-b border-[var(--tb-border)]/60 bg-[var(--tb-paper)]/70"
    >
      <td colSpan={colSpan} className="px-4 py-3.5">
        {status === "loading" ? (
          <div className="flex items-center gap-2 text-xs text-[var(--tb-muted)]" aria-busy="true">
            <Loader2
              size={14}
              className="animate-spin text-[var(--tb-violet)]"
              aria-hidden="true"
            />
            <span>{copy.changelogLoading}</span>
          </div>
        ) : html ? (
          <div className="space-y-2.5">
            <div
              className={COMPACT_CHANGELOG_PROSE_CLASS}
              dangerouslySetInnerHTML={{ __html: html }}
            />
            {safeReleaseUrl && (
              <div>
                <a
                  href={safeReleaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={copy.viewReleaseNotesForVersion.replace("{version}", version)}
                  className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
                >
                  <span>{copy.viewReleaseNotes}</span>
                  <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--tb-muted)]">
            <span>{status === "error" ? copy.changelogLoadFailed : copy.changelogUnavailable}</span>
            <div className="flex flex-wrap items-center gap-3">
              {status === "error" && (
                <button
                  type="button"
                  onClick={retry}
                  className="tb-focus-ring inline-flex items-center gap-1 rounded-md border border-[var(--tb-border)] bg-white px-2.5 py-1 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  <span>{copy.retryAction}</span>
                </button>
              )}
              {safeReleaseUrl && (
                <a
                  href={safeReleaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={copy.viewReleaseNotesForVersion.replace("{version}", version)}
                  className="tb-focus-ring inline-flex items-center gap-1 rounded-sm font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
                >
                  <span>{copy.viewReleaseNotes}</span>
                  <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        )}
      </td>
    </tr>
  );
}

function BackToDirectoryLink({
  directoryLabel,
  publisherLabel,
}: {
  directoryLabel: string;
  publisherLabel: string;
}) {
  const searchParams = useSearchParams();
  const returnContext = parseDirectoryReturnContext(searchParams.get("from"));
  const label = returnContext.kind === "publisher" ? publisherLabel : directoryLabel;
  return (
    <Link
      href={returnContext.href}
      className="tb-focus-ring inline-flex items-center gap-2 rounded-sm text-[var(--tb-muted)] hover:text-[var(--tb-violet)] transition-colors mb-10 font-medium text-sm group"
    >
      <ArrowLeft size={16} className="group-hover:-translate-x-1 transition-transform" />
      {label}
    </Link>
  );
}

function formatRelationReasonLabel(reason: PluginRelationReason, copy: LanguageCopy): string {
  switch (reason) {
    case "same-author":
      return copy.relationReasonSameAuthor;
    case "same-category":
      return copy.relationReasonSameCategory;
    case "shared-tags":
      return copy.relationReasonSharedTags;
    case "same-runtime":
      return copy.relationReasonSameRuntime;
  }
}

function RelatedPluginCard({
  item,
  fromQuery,
  catalogLocale,
  copy,
  primaryReason,
}: {
  item: RelatedPluginCardItem;
  fromQuery: string | null;
  catalogLocale: string;
  copy: LanguageCopy;
  primaryReason?: PluginRelationReason;
}) {
  const localized = resolveLocalizedPlugin(item, catalogLocale);
  const categoryLabel = copy.categoryNames[item.category] ?? item.category;
  const detailHref = buildPluginDetailHref(item.routePath, fromQuery ?? "");
  const sharedTagSet = useMemo(() => new Set(item.sharedTags), [item.sharedTags]);
  const displayReasons = useMemo(() => {
    const ordered: PluginRelationReason[] = [];
    if (primaryReason && item.reasons.includes(primaryReason)) {
      ordered.push(primaryReason);
    }
    for (const reason of item.reasons) {
      if (!ordered.includes(reason)) {
        ordered.push(reason);
      }
    }
    return ordered.slice(0, 2);
  }, [item.reasons, primaryReason]);

  return (
    <article className="group flex flex-col rounded-2xl border border-[var(--tb-border)] bg-white p-5 transition-colors hover:border-[var(--tb-violet)]/60">
      {item.cover && (
        <Link
          href={detailHref}
          tabIndex={-1}
          aria-hidden="true"
          className="mb-3.5 block aspect-video w-full overflow-hidden rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)]"
        >
          <ResilientMediaImage
            src={item.cover.url}
            alt={item.cover.altText || localized.name}
            width={item.cover.width}
            height={item.cover.height}
            loading="lazy"
            decoding="async"
            allowRetry={false}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        </Link>
      )}
      <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
        <span
          className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${trustBadgeClassName(item.trust)}`}
        >
          {item.trust === "official" ? copy.official : copy.reviewed}
        </span>
        <span
          className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${runtimeBadgeClassName(item.runtime)}`}
        >
          {item.runtime === "python" ? copy.runtimePython : copy.runtimeJava}
        </span>
        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--tb-muted)]">
          {categoryLabel}
        </span>
      </div>
      <h3 className="mb-1.5 text-base font-bold leading-snug text-[var(--tb-ink)] transition-colors group-hover:text-[var(--tb-violet)]">
        <Link href={detailHref} className="tb-focus-ring rounded-sm focus-visible:underline">
          {localized.name}
        </Link>
      </h3>
      <p className="mb-3.5 flex-1 text-sm leading-relaxed text-[var(--tb-muted)] line-clamp-2">
        {localized.summary}
      </p>
      <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3 border-t border-[var(--tb-border)]/70">
        {displayReasons.map((reason) => (
          <span
            key={reason}
            className="inline-flex items-center rounded-full border border-[var(--tb-violet)]/30 bg-[var(--tb-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--tb-violet)]"
          >
            {formatRelationReasonLabel(reason, copy)}
          </span>
        ))}
        {item.tags.slice(0, 3).map((tag) => {
          const isShared = sharedTagSet.has(tag);
          return (
            <span
              key={tag}
              className={`rounded px-2 py-0.5 text-[11px] font-medium border ${
                isShared
                  ? "border-[var(--tb-violet)]/50 bg-[var(--tb-soft)]/70 text-[var(--tb-violet)]"
                  : "border-[var(--tb-border)] bg-[var(--tb-paper)] text-[var(--tb-muted)]"
              }`}
            >
              {tag}
            </span>
          );
        })}
      </div>
    </article>
  );
}

function RelatedPluginsContent({
  plugin,
  publisherSlug,
  sameAuthorPlugins,
  relatedPlugins,
  fromQuery,
  catalogLocale,
  copy,
}: {
  plugin: Pick<PluginEntry, "author" | "category">;
  publisherSlug: string | null;
  sameAuthorPlugins: readonly RelatedPluginCardItem[];
  relatedPlugins: readonly RelatedPluginCardItem[];
  fromQuery: string | null;
  catalogLocale: string;
  copy: LanguageCopy;
}) {
  if (sameAuthorPlugins.length === 0 && relatedPlugins.length === 0) {
    return null;
  }

  const categoryLabel = copy.categoryNames[plugin.category] ?? plugin.category;
  const authorFilterHref = publisherSlug
    ? buildPublisherProfilePath(publisherSlug)
    : `/?author=${encodeURIComponent(plugin.author)}`;
  const categoryFilterHref = `/?category=${encodeURIComponent(plugin.category)}`;

  return (
    <div className="mt-14 space-y-12 border-t border-[var(--tb-border)] pt-10">
      {sameAuthorPlugins.length > 0 && (
        <section aria-labelledby="same-author-plugins-heading">
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-3">
            <h2
              id="same-author-plugins-heading"
              className="text-xl font-bold tracking-tight text-[var(--tb-ink)]"
            >
              {copy.sameAuthorPluginsTitle.replace("{author}", plugin.author)}
            </h2>
            <Link
              href={authorFilterHref}
              className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-semibold text-[var(--tb-violet)] transition-colors hover:text-[var(--tb-deep)] hover:underline"
            >
              <span>{copy.browseAuthorPlugins.replace("{author}", plugin.author)}</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {sameAuthorPlugins.map((item) => (
              <RelatedPluginCard
                key={item.id}
                item={item}
                fromQuery={fromQuery}
                catalogLocale={catalogLocale}
                copy={copy}
                primaryReason="same-author"
              />
            ))}
          </div>
        </section>
      )}

      {relatedPlugins.length > 0 && (
        <section aria-labelledby="related-plugins-heading">
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-3">
            <h2
              id="related-plugins-heading"
              className="text-xl font-bold tracking-tight text-[var(--tb-ink)]"
            >
              {copy.relatedPluginsTitle}
            </h2>
            <Link
              href={categoryFilterHref}
              className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-semibold text-[var(--tb-violet)] transition-colors hover:text-[var(--tb-deep)] hover:underline"
            >
              <span>{copy.browseCategoryPlugins.replace("{category}", categoryLabel)}</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {relatedPlugins.map((item) => (
              <RelatedPluginCard
                key={item.id}
                item={item}
                fromQuery={fromQuery}
                catalogLocale={catalogLocale}
                copy={copy}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function RelatedPluginsWithSearchParams({
  plugin,
  publisherSlug,
  sameAuthorPlugins,
  relatedPlugins,
  catalogLocale,
  copy,
}: {
  plugin: Pick<PluginEntry, "author" | "category">;
  publisherSlug: string | null;
  sameAuthorPlugins: readonly RelatedPluginCardItem[];
  relatedPlugins: readonly RelatedPluginCardItem[];
  catalogLocale: string;
  copy: LanguageCopy;
}) {
  const searchParams = useSearchParams();
  return (
    <RelatedPluginsContent
      plugin={plugin}
      publisherSlug={publisherSlug}
      sameAuthorPlugins={sameAuthorPlugins}
      relatedPlugins={relatedPlugins}
      fromQuery={searchParams.get("from")}
      catalogLocale={catalogLocale}
      copy={copy}
    />
  );
}

export function PluginDetailView({
  plugin,
  canonicalPath,
  readmes = {},
  changelogs = {},
  frameworkChannels = {},
  readmeBasePath,
  changelogBasePath,
  dependencyPlugins = {},
  verifiedOwnerLogin = null,
  initialMetric,
  sameAuthorPlugins = [],
  relatedPlugins = [],
}: {
  plugin: PluginEntry;
  canonicalPath?: string;
  readmes?: Record<string, string>;
  changelogs?: Record<string, string>;
  frameworkChannels?: FrameworkChannelHeads;
  readmeBasePath?: string;
  changelogBasePath?: string;
  dependencyPlugins?: Record<string, DependencyPluginTarget>;
  verifiedOwnerLogin?: string | null;
  initialMetric?: PluginMetricCounts;
  sameAuthorPlugins?: RelatedPluginCardItem[];
  relatedPlugins?: RelatedPluginCardItem[];
}) {
  const { copy, language, catalogLocale } = useLanguage();
  const publisherCopy = getPublisherProfileCopy(language);
  const isOfficial = plugin.trust === "official";
  const publisherSlug = resolvePluginPublisherSlug(plugin, verifiedOwnerLogin);
  const authorProfileHref = publisherSlug
    ? buildPublisherProfilePath(publisherSlug)
    : `/?author=${encodeURIComponent(plugin.author)}`;
  const localized = resolveLocalizedPlugin(plugin, catalogLocale);
  const categoryLabel = copy.categoryNames[plugin.category] ?? plugin.category;
  const resolvedRepositoryUrl = resolveExternalPluginLink(plugin.repository, {
    trust: plugin.trust,
    verifiedOwnerLogin,
  });
  const resolvedSupportUrl = resolveExternalPluginLink(plugin.support, {
    trust: plugin.trust,
    verifiedOwnerLogin,
  });
  const isGitHubSource = resolvedRepositoryUrl
    ? isGitHubRepositoryUrl(resolvedRepositoryUrl)
    : false;

  const [selectedVersion, setSelectedVersion] = useState(plugin.recommendedVersion);
  const [compareOpen, setCompareOpen] = useState(false);
  const compareButtonRef = useRef<HTMLButtonElement | null>(null);
  const [permissionsOpenOverride, setPermissionsOpenOverride] = useState<boolean | null>(null);
  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);
  const [expandedChangelogVersions, setExpandedChangelogVersions] = useState<
    Record<string, boolean>
  >({});
  const permissionsToggleRef = useRef<HTMLButtonElement | null>(null);
  const hasInitialMetric = initialMetric !== undefined;
  const defaultMetric = useMemo<PluginMetricCounts>(
    () => initialMetric ?? { downloads: 0, likes: 0 },
    [initialMetric],
  );
  const defaultMetricRef = useRef<PluginMetricCounts>(defaultMetric);
  useEffect(() => {
    defaultMetricRef.current = defaultMetric;
  }, [defaultMetric]);
  const [metricState, setMetricState] = useState<{
    pluginId: string;
    metric: PluginMetricCounts;
    liked: boolean;
  }>(() => ({
    pluginId: plugin.id,
    metric: defaultMetric,
    liked: false,
  }));
  const metric = metricState.pluginId === plugin.id ? metricState.metric : defaultMetric;
  const liked = metricState.pluginId === plugin.id ? metricState.liked : false;
  const setMetric = useCallback(
    (updater: PluginMetricCounts | ((prev: PluginMetricCounts) => PluginMetricCounts)) => {
      setMetricState((prev) => {
        const currentMetric = prev.pluginId === plugin.id ? prev.metric : defaultMetricRef.current;
        const currentLiked = prev.pluginId === plugin.id ? prev.liked : false;
        const nextMetric = typeof updater === "function" ? updater(currentMetric) : updater;
        return { pluginId: plugin.id, metric: nextMetric, liked: currentLiked };
      });
    },
    [plugin.id],
  );
  const setLiked = useCallback(
    (updater: boolean | ((prev: boolean) => boolean)) => {
      setMetricState((prev) => {
        const currentMetric = prev.pluginId === plugin.id ? prev.metric : defaultMetricRef.current;
        const currentLiked = prev.pluginId === plugin.id ? prev.liked : false;
        const nextLiked = typeof updater === "function" ? updater(currentLiked) : updater;
        if (prev.pluginId === plugin.id && prev.liked === nextLiked) {
          return prev;
        }
        return { pluginId: plugin.id, metric: currentMetric, liked: nextLiked };
      });
    },
    [plugin.id],
  );
  const [liking, setLiking] = useState(false);
  const [likeError, setLikeError] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<{
    sha256: string;
    status: "copied" | "failed";
  } | null>(null);
  const [copyAnnouncement, setCopyAnnouncement] = useState("");
  const copyResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let activeController: AbortController | null = null;
    let hasSynced = false;

    const syncMetrics = () => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      hasSynced = true;
      void fetchPluginMetrics(controller.signal, { pluginId: plugin.id })
        .then((payload) => {
          if (controller.signal.aborted) return;
          if (payload.metrics[plugin.id]) {
            setMetric(payload.metrics[plugin.id]);
          }
          setLiked(payload.likedIds.includes(plugin.id));
        })
        .catch(() => {
          // Keep initial SSR metric when client refresh fails.
        });
    };

    if (!hasInitialMetric || hasClientLikeIdentity() || getLastKnownAuthenticated()) {
      syncMetrics();
    }

    const handleAuthSessionSync = (event: Event) => {
      const authenticated = Boolean(
        (event as CustomEvent<{ authenticated?: boolean }>).detail?.authenticated,
      );
      if (authenticated) {
        if (!hasSynced) {
          syncMetrics();
        }
      } else if (!hasClientLikeIdentity()) {
        setLiked(false);
      }
    };

    window.addEventListener(AUTH_SESSION_SYNCED_EVENT, handleAuthSessionSync);
    return () => {
      activeController?.abort();
      window.removeEventListener(AUTH_SESSION_SYNCED_EVENT, handleAuthSessionSync);
    };
  }, [hasInitialMetric, plugin.id, setLiked, setMetric]);

  const handleDetailDownload = useCallback(() => {
    setMetric((prev) => ({ ...prev, downloads: prev.downloads + 1 }));
    void trackPluginDownload(plugin.id).then((updated) => {
      if (updated) {
        setMetric((prev) => ({
          ...prev,
          downloads: updated.downloads,
          likes: updated.likes,
        }));
      }
    });
  }, [plugin.id, setMetric]);
  const likeButtonRef = useRef<HTMLButtonElement | null>(null);

  const handleDetailToggleLike = useCallback(async () => {
    if (liking) return;
    setLiking(true);
    setLikeError(false);
    const previousLiked = liked;
    const previousLikes = metric.likes;
    const nextLiked = !previousLiked;
    setLiked(nextLiked);
    setMetric((prev) => ({
      ...prev,
      likes: Math.max(0, prev.likes + (nextLiked ? 1 : -1)),
    }));
    try {
      const updated = await togglePluginLikeRequest(plugin.id);
      if (updated) {
        setLiked(updated.liked);
        setMetric((prev) => ({
          ...prev,
          downloads: updated.downloads,
          likes: updated.likes,
        }));
      } else {
        setLiked(previousLiked);
        setMetric((prev) => ({ ...prev, likes: previousLikes }));
        setLikeError(true);
      }
    } finally {
      setLiking(false);
    }
  }, [liked, liking, metric.likes, plugin.id, setLiked, setMetric]);

  const activeRelease = useMemo(
    () => plugin.releases.find((release) => release.version === selectedVersion),
    [plugin.releases, selectedVersion],
  );
  const recommendedRelease = useMemo(
    () =>
      plugin.releases.find((release) => release.version === plugin.recommendedVersion) ??
      plugin.releases[0],
    [plugin.releases, plugin.recommendedVersion],
  );
  const activeVersion = activeRelease?.version ?? plugin.recommendedVersion;
  const activeFrameworkFloor = activeRelease
    ? frameworkFloorOf(activeRelease.turboismApi)
    : plugin.frameworkFloor;
  const requirement = formatFrameworkRequirement(activeFrameworkFloor, frameworkChannels);
  const activeHotReload = activeRelease ? Boolean(activeRelease.hotReload) : plugin.hotReload;
  const activeRequiresCubism = activeRelease ? activeRelease.requiresCubism : plugin.requiresCubism;
  const activeCubismVersions = activeRelease ? activeRelease.cubismVersions : plugin.cubismVersions;
  const activeFileName = activeRelease?.fileName ?? plugin.fileName;
  const activeDownloadUrl = activeRelease?.downloadUrl ?? plugin.recommendedDownloadUrl;
  const activeRuntime: PluginRuntime =
    (activeRelease?.runtime ?? plugin.runtime) === "python" ? "python" : "java";
  const activeRequiresPython = activeRelease?.requiresPython ?? plugin.requiresPython;
  const isZipArchive = isZipPluginArchive({
    runtime: activeRuntime,
    fileName: activeFileName,
    downloadUrl: activeDownloadUrl,
  });
  const activeSha256 = activeRelease?.sha256 ?? plugin.sha256;
  const pluginCanonicalUrl = useMemo(() => {
    const trimmed = typeof canonicalPath === "string" ? canonicalPath.trim() : "";
    if (trimmed.startsWith("https://")) return trimmed;
    const path = trimmed
      ? trimmed.startsWith("/")
        ? trimmed
        : `/${trimmed}`
      : `${BASE_PATH}/${plugin.slug}`;
    return `${SITE_ORIGIN}${path}`;
  }, [canonicalPath, plugin.slug]);
  const pluginReportUrl = useMemo(
    () =>
      buildPluginReportUrl({
        pluginId: plugin.id,
        pluginSlug: plugin.slug,
        pluginName: plugin.name,
        pluginUrl: pluginCanonicalUrl,
        version: activeVersion,
        sha256: activeSha256,
      }),
    [plugin.id, plugin.slug, plugin.name, pluginCanonicalUrl, activeVersion, activeSha256],
  );
  const activePermissions = useMemo(
    () => activeRelease?.permissions ?? plugin.permissions,
    [activeRelease?.permissions, plugin.permissions],
  );
  const permissionSummary = useMemo(
    () => summarizePermissionRisks(activePermissions),
    [activePermissions],
  );
  const permissionsOpen = permissionsOpenOverride ?? permissionSummary.hasSystemAccess;
  const activeDependencies = activeRelease?.dependencies ?? plugin.dependencies;
  const isComparingAvailable = Boolean(
    selectedVersion !== plugin.recommendedVersion && activeRelease && recommendedRelease,
  );
  const releaseDiff = useMemo(
    () =>
      isComparingAvailable && activeRelease && recommendedRelease
        ? comparePluginReleases(activeRelease, recommendedRelease, frameworkChannels)
        : null,
    [isComparingAvailable, activeRelease, recommendedRelease, frameworkChannels],
  );
  const classifiedReleaseDiffPermissions = useMemo(
    () => (releaseDiff ? classifyReleaseDiffPermissions(releaseDiff.permissions) : null),
    [releaseDiff],
  );

  function handleJumpToPermissions() {
    setPermissionsOpenOverride(true);
    const section = document.getElementById("plugin-permissions-section");
    if (section) {
      section.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    permissionsToggleRef.current?.focus({ preventScroll: true });
  }

  const {
    status: readmeStatus,
    readmes: activeReadmes,
    retry: retryReadme,
  } = useVersionedReadme({
    selectedVersion,
    recommendedVersion: plugin.recommendedVersion,
    catalogLocale,
    readmeBasePath,
    initialReadmes: readmes,
  });
  const { content: readmeContent } = selectLocalizedReadme(activeReadmes, catalogLocale);
  const readmeGitRef = useMemo(
    () =>
      deriveGitRefFromReleaseUrl(
        plugin.repository,
        activeRelease?.releaseUrl,
        activeRelease?.sourceRevision,
      ),
    [plugin.repository, activeRelease?.releaseUrl, activeRelease?.sourceRevision],
  );
  const readmeHtml = useMemo(
    () =>
      readmeContent
        ? renderSafeReadmeMarkdown(readmeContent, plugin.repository, { gitRef: readmeGitRef })
        : "",
    [readmeContent, plugin.repository, readmeGitRef],
  );
  const {
    status: changelogStatus,
    changelogs: activeChangelogs,
    retry: retryChangelog,
  } = useVersionedChangelog({
    selectedVersion,
    recommendedVersion: plugin.recommendedVersion,
    catalogLocale,
    changelogBasePath,
    initialChangelogs: changelogs,
  });
  const { content: activeChangelogContent } = selectLocalizedReadme(
    activeChangelogs,
    catalogLocale,
  );
  const activeChangelogHtml = useMemo(
    () =>
      activeChangelogContent
        ? renderSafeReadmeMarkdown(activeChangelogContent, plugin.repository, {
            gitRef: readmeGitRef,
            idPrefix: "changelog-",
          })
        : "",
    [activeChangelogContent, plugin.repository, readmeGitRef],
  );
  const { content: recommendedChangelogContent } = selectLocalizedReadme(changelogs, catalogLocale);
  const recommendedGitRef = useMemo(
    () =>
      deriveGitRefFromReleaseUrl(
        plugin.repository,
        recommendedRelease?.releaseUrl,
        recommendedRelease?.sourceRevision,
      ),
    [plugin.repository, recommendedRelease?.releaseUrl, recommendedRelease?.sourceRevision],
  );
  const recommendedChangelogHtml = useMemo(
    () =>
      recommendedChangelogContent
        ? renderSafeReadmeMarkdown(recommendedChangelogContent, plugin.repository, {
            gitRef: recommendedGitRef,
            idPrefix: "changelog-recommended-",
          })
        : "",
    [recommendedChangelogContent, plugin.repository, recommendedGitRef],
  );
  const activeReleaseUrl = resolveSafeReleaseUrl(activeRelease?.releaseUrl);
  const recommendedReleaseUrl = resolveSafeReleaseUrl(recommendedRelease?.releaseUrl);
  const toggleHistoryChangelog = useCallback((version: string) => {
    setExpandedChangelogVersions((prev) => ({ ...prev, [version]: !prev[version] }));
  }, []);
  const formattedDownloads = formatMetricCount(metric.downloads);
  const formattedLikes = formatMetricCount(metric.likes);

  function selectVersion(version: string) {
    if (version === selectedVersion) return;
    setSelectedVersion(version);
    if (version === plugin.recommendedVersion) {
      setCompareOpen(false);
    }
  }

  const effectiveCopyStatus =
    copyFeedback && copyFeedback.sha256 === activeSha256 ? copyFeedback.status : "idle";

  const handleCopySha256 = useCallback(async () => {
    if (!activeSha256) return;
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = null;
    }
    const copied = await copyTextToClipboard(activeSha256);
    if (copied) {
      setCopyFeedback({ sha256: activeSha256, status: "copied" });
      setCopyAnnouncement(copy.sha256CopiedAnnouncement);
    } else {
      setCopyFeedback({ sha256: activeSha256, status: "failed" });
      setCopyAnnouncement(copy.sha256CopyFailed);
    }
    copyResetTimerRef.current = window.setTimeout(() => {
      setCopyFeedback(null);
      setCopyAnnouncement("");
      copyResetTimerRef.current = null;
    }, 2000);
  }, [activeSha256, copy.sha256CopiedAnnouncement, copy.sha256CopyFailed]);

  return (
    <div className="flex flex-col min-h-screen pt-12 pb-16">
      <div className="container mx-auto px-6 max-w-4xl flex-1">
        <Suspense
          fallback={
            <Link
              href="/"
              className="tb-focus-ring inline-flex items-center gap-2 rounded-sm text-[var(--tb-muted)] hover:text-[var(--tb-violet)] transition-colors mb-10 font-medium text-sm group"
            >
              <ArrowLeft size={16} className="group-hover:-translate-x-1 transition-transform" />
              {copy.backToDirectory}
            </Link>
          }
        >
          <BackToDirectoryLink
            directoryLabel={copy.backToDirectory}
            publisherLabel={publisherCopy.backToPublisherProfile}
          />
        </Suspense>

        <div className="flex flex-wrap items-center gap-2 mb-4">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold uppercase tracking-wider ${trustBadgeClassName(plugin.trust)}`}
          >
            {isOfficial ? copy.official : copy.reviewed}
          </span>
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold ${runtimeBadgeClassName(activeRuntime)}`}
          >
            {activeRuntime === "python" ? copy.runtimePython : copy.runtimeJava}
          </span>
          <span className="text-[var(--tb-border)]">·</span>
          <Link
            href={`/?category=${encodeURIComponent(plugin.category)}`}
            className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--tb-muted)] hover:text-[var(--tb-violet)] transition-colors"
          >
            {categoryLabel} ({plugin.category})
          </Link>
          <span className="text-[var(--tb-border)]">·</span>
          {requirement && (
            <span
              className={`font-mono text-xs font-semibold px-2 py-0.5 rounded border ${
                requirement.kind === "stable" || requirement.kind === "unknown"
                  ? "text-slate-700 bg-slate-100 border-slate-200"
                  : "text-violet-700 bg-violet-50 border-violet-200"
              }`}
              title={copy.frameworkRequirementLabel}
            >
              {requirement.label}
            </span>
          )}
          <span className="font-mono text-xs font-semibold text-[var(--tb-ink)] bg-white px-2 py-0.5 rounded border border-[var(--tb-border)]">
            {formatPluginVersionLabel(activeVersion)}
          </span>
        </div>

        <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight text-[var(--tb-ink)] mb-6 leading-tight">
          {localized.name}
        </h1>

        <p className="text-xl md:text-2xl text-[var(--tb-muted)] font-light leading-relaxed mb-6">
          {localized.summary}
        </p>

        <div className="flex flex-wrap gap-2 mb-6">
          {plugin.tags.map((tag) => (
            <Link
              key={tag}
              href={`/?tag=${encodeURIComponent(tag)}`}
              className="px-2.5 py-1 rounded-md text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-ink)] border border-[var(--tb-border)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors"
            >
              {tag}
            </Link>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 mb-8">
          <a
            href={activeRelease?.downloadUrl ?? plugin.recommendedDownloadUrl}
            target="_blank"
            rel="noreferrer"
            onClick={handleDetailDownload}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] text-white px-5 py-2.5 text-sm font-medium shadow-sm hover:bg-[var(--tb-deep)] transition-colors"
          >
            <Download size={15} aria-hidden="true" />
            {isZipArchive ? copy.downloadZip : copy.downloadJar}
          </a>
          {plugin.releases.length > 0 && (
            <div className="relative inline-flex items-center">
              <label htmlFor="plugin-version-selector" className="sr-only">
                {copy.selectVersionLabel}
              </label>
              <select
                id="plugin-version-selector"
                aria-label={copy.selectVersionLabel}
                value={selectedVersion}
                onChange={(event) => selectVersion(event.target.value)}
                className="tb-focus-ring appearance-none h-10 pl-3.5 pr-9 rounded-full border border-[var(--tb-border)] bg-white font-mono text-xs font-semibold text-[var(--tb-ink)] hover:border-[var(--tb-violet)] transition-colors cursor-pointer"
              >
                {plugin.releases.map((release) => (
                  <option key={release.version} value={release.version}>
                    v{release.version}
                    {release.version === plugin.recommendedVersion
                      ? ` (${copy.recommendedLabel})`
                      : ""}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={14}
                aria-hidden="true"
                className="pointer-events-none absolute right-3 text-[var(--tb-muted)]"
              />
            </div>
          )}
          {isComparingAvailable && (
            <button
              ref={compareButtonRef}
              type="button"
              onClick={() => setCompareOpen((open) => !open)}
              aria-expanded={compareOpen}
              aria-controls={compareOpen ? "plugin-release-diff" : undefined}
              className={`tb-focus-ring inline-flex items-center gap-1.5 h-10 rounded-full border px-3.5 text-xs font-medium transition-colors cursor-pointer ${
                compareOpen
                  ? "border-[var(--tb-violet)] bg-[var(--tb-soft)] text-[var(--tb-violet)] font-semibold"
                  : "border-[var(--tb-border)] bg-white text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
              }`}
            >
              <ArrowLeftRight size={14} className="shrink-0" />
              <span>{compareOpen ? copy.hideComparison : copy.compareWithLatest}</span>
            </button>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-2 font-mono text-xs font-semibold text-[var(--tb-muted)]">
            <ArrowDown size={14} className="shrink-0" aria-hidden="true" />
            <span aria-hidden="true">{formattedDownloads}</span>
            <span className="sr-only">
              {copy.downloadsCountLabel.replace("{count}", formattedDownloads)}
            </span>
          </span>
          <PluginLikeButton
            ref={likeButtonRef}
            actionLabel={copy.likePluginLabel.replace("{name}", localized.name)}
            formattedLikes={formattedLikes}
            liked={liked}
            liking={liking}
            variant="detail"
            onClick={() => void handleDetailToggleLike()}
          />
          <a
            href="#plugin-reviews"
            aria-label={
              (metric.ratingCount ?? 0) > 0 && typeof metric.ratingAverage === "number"
                ? `${copy.ratingBadgeLabel
                    .replace("{rating}", formatRatingAverage(metric.ratingAverage))
                    .replace(
                      "{count}",
                      String(metric.ratingCount ?? 0),
                    )} — ${copy.jumpToReviewsLabel}`
                : `${copy.ratingNoReviews} — ${copy.jumpToReviewsLabel}`
            }
            className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-2 font-mono text-xs font-semibold text-[var(--tb-ink)] hover:border-amber-300 hover:bg-amber-50/70 hover:text-amber-900 transition-colors"
          >
            <Star
              size={14}
              aria-hidden="true"
              className={
                (metric.ratingCount ?? 0) > 0
                  ? "shrink-0 fill-amber-400 text-amber-500"
                  : "shrink-0 text-[var(--tb-muted)]"
              }
            />
            {(metric.ratingCount ?? 0) > 0 && typeof metric.ratingAverage === "number" ? (
              <span aria-hidden="true">
                {formatRatingAverage(metric.ratingAverage)} (
                {formatMetricCount(metric.ratingCount ?? 0)})
              </span>
            ) : (
              <span aria-hidden="true" className="text-[var(--tb-muted)]">
                {copy.ratingNoReviews}
              </span>
            )}
          </a>
        </div>
        {likeError && (
          <StatusBanner
            tone="error"
            density="compact"
            onDismiss={() => setLikeError(false)}
            dismissLabel={copy.dismissLikeError}
            returnFocusRef={likeButtonRef}
            className="-mt-4 mb-8 rounded-xl px-4 py-2.5"
            actions={
              <button
                type="button"
                onClick={() => void handleDetailToggleLike()}
                disabled={liking}
                className="tb-focus-ring rounded-sm font-semibold underline underline-offset-2 hover:text-rose-950 cursor-pointer disabled:opacity-60"
              >
                {copy.retryAction}
              </button>
            }
          >
            <span>{copy.likeToggleFailed}</span>
          </StatusBanner>
        )}

        {compareOpen && releaseDiff && activeRelease && recommendedRelease && (
          <section
            id="plugin-release-diff"
            aria-label={copy.releaseDiffTitle}
            className="mb-8 rounded-2xl border border-[var(--tb-violet)]/40 bg-white overflow-hidden shadow-sm"
          >
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 bg-[var(--tb-soft)]/70 border-b border-[var(--tb-border)]">
              <div className="flex flex-wrap items-center gap-2">
                <ArrowLeftRight size={15} className="text-[var(--tb-violet)] shrink-0" />
                <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-ink)]">
                  {copy.releaseDiffTitle}
                </h2>
                <span className="font-mono text-xs text-[var(--tb-muted-on-soft)]">
                  v{activeRelease.version} → v{recommendedRelease.version} ({copy.recommendedLabel})
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCompareOpen(false);
                  compareButtonRef.current?.focus();
                }}
                aria-label={copy.hideComparison}
                className="tb-focus-ring inline-flex items-center justify-center h-7 w-7 rounded-full text-[var(--tb-muted-on-soft)] hover:text-[var(--tb-ink)] hover:bg-white/80 transition-colors cursor-pointer"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <caption className="sr-only">{copy.releaseDiffTitle}</caption>
                <thead>
                  <tr className="border-b border-[var(--tb-border)] text-left font-mono text-[11px] uppercase tracking-wider text-[var(--tb-muted)] bg-[var(--tb-paper)]">
                    <th scope="col" className="px-4 py-2.5 w-44">
                      {copy.releaseDiffFieldLabel}
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      {copy.releaseDiffSelectedLabel} (v{activeRelease.version})
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      {copy.releaseDiffLatestLabel} (v{recommendedRelease.version})
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--tb-border)]/70">
                  <tr className={releaseDiff.frameworkFloor.changed ? "bg-amber-50/50" : ""}>
                    <th
                      scope="row"
                      className="px-4 py-3 text-left font-medium text-[var(--tb-ink)] align-top"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{copy.frameworkRequirementLabel}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            releaseDiff.frameworkFloor.changed
                              ? "bg-amber-100 text-amber-900"
                              : "bg-[var(--tb-paper)] text-[var(--tb-muted)]"
                          }`}
                        >
                          {releaseDiff.frameworkFloor.changed
                            ? copy.releaseDiffChanged
                            : copy.releaseDiffUnchanged}
                        </span>
                      </div>
                    </th>
                    <td className="px-4 py-3 font-mono text-[var(--tb-ink)] align-top">
                      <div>{releaseDiff.frameworkFloor.selected}</div>
                      <div className="text-[11px] text-[var(--tb-muted)] mt-0.5">
                        {releaseDiff.frameworkFloor.selectedApi}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[var(--tb-ink)] align-top">
                      <div>{releaseDiff.frameworkFloor.latest}</div>
                      <div className="text-[11px] text-[var(--tb-muted)] mt-0.5">
                        {releaseDiff.frameworkFloor.latestApi}
                      </div>
                    </td>
                  </tr>

                  <tr className={releaseDiff.cubism.changed ? "bg-amber-50/50" : ""}>
                    <th
                      scope="row"
                      className="px-4 py-3 text-left font-medium text-[var(--tb-ink)] align-top"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{copy.cubismVersionsLabel}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            releaseDiff.cubism.changed
                              ? "bg-amber-100 text-amber-900"
                              : "bg-[var(--tb-paper)] text-[var(--tb-muted)]"
                          }`}
                        >
                          {releaseDiff.cubism.changed
                            ? copy.releaseDiffChanged
                            : copy.releaseDiffUnchanged}
                        </span>
                      </div>
                    </th>
                    <td className="px-4 py-3 font-mono text-[var(--tb-ink)] align-top">
                      {releaseDiff.cubism.selectedRange ? (
                        <>
                          <div>Cubism {releaseDiff.cubism.selectedRange}</div>
                          <div className="text-[11px] text-[var(--tb-muted)] mt-0.5">
                            {releaseDiff.cubism.selectedVersions.join(", ")}
                          </div>
                        </>
                      ) : (
                        copy.cubismIndependent
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[var(--tb-ink)] align-top">
                      {releaseDiff.cubism.latestRange ? (
                        <>
                          <div>Cubism {releaseDiff.cubism.latestRange}</div>
                          <div className="text-[11px] text-[var(--tb-muted)] mt-0.5">
                            {releaseDiff.cubism.latestVersions.join(", ")}
                          </div>
                        </>
                      ) : (
                        copy.cubismIndependent
                      )}
                    </td>
                  </tr>

                  <tr className={releaseDiff.permissions.changed ? "bg-amber-50/50" : ""}>
                    <th
                      scope="row"
                      className="px-4 py-3 text-left font-medium text-[var(--tb-ink)] align-top"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{copy.permissionsLabel}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            releaseDiff.permissions.changed
                              ? "bg-amber-100 text-amber-900"
                              : "bg-[var(--tb-paper)] text-[var(--tb-muted)]"
                          }`}
                        >
                          {releaseDiff.permissions.changed
                            ? copy.releaseDiffChanged
                            : copy.releaseDiffUnchanged}
                        </span>
                      </div>
                    </th>
                    <td className="px-4 py-3 text-[var(--tb-ink)] align-top">
                      <ReleaseDiffPermissionList
                        items={classifiedReleaseDiffPermissions?.selected ?? []}
                        copy={copy}
                      />
                    </td>
                    <td className="px-4 py-3 text-[var(--tb-ink)] align-top">
                      <ReleaseDiffPermissionList
                        items={classifiedReleaseDiffPermissions?.latest ?? []}
                        copy={copy}
                      />
                    </td>
                  </tr>

                  <tr className={releaseDiff.dependencies.changed ? "bg-amber-50/50" : ""}>
                    <th
                      scope="row"
                      className="px-4 py-3 text-left font-medium text-[var(--tb-ink)] align-top"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{copy.dependenciesLabel}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            releaseDiff.dependencies.changed
                              ? "bg-amber-100 text-amber-900"
                              : "bg-[var(--tb-paper)] text-[var(--tb-muted)]"
                          }`}
                        >
                          {releaseDiff.dependencies.changed
                            ? copy.releaseDiffChanged
                            : copy.releaseDiffUnchanged}
                        </span>
                      </div>
                    </th>
                    <td className="px-4 py-3 font-mono text-[var(--tb-ink)] align-top">
                      {releaseDiff.dependencies.selected.length === 0 ? (
                        <span className="text-[var(--tb-muted)]">{copy.noneValue}</span>
                      ) : (
                        <ul className="space-y-1">
                          {releaseDiff.dependencies.selected.map((dep) => (
                            <li key={`${dep.id}-${dep.version}-${dep.type}`}>
                              {dep.id} {dep.version} ({dep.type})
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[var(--tb-ink)] align-top">
                      {releaseDiff.dependencies.latest.length === 0 ? (
                        <span className="text-[var(--tb-muted)]">{copy.noneValue}</span>
                      ) : (
                        <ul className="space-y-1">
                          {releaseDiff.dependencies.latest.map((dep) => (
                            <li key={`${dep.id}-${dep.version}-${dep.type}`}>
                              {dep.id} {dep.version} ({dep.type})
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>

                  <tr className={releaseDiff.sha256.changed ? "bg-amber-50/50" : ""}>
                    <th
                      scope="row"
                      className="px-4 py-3 text-left font-medium text-[var(--tb-ink)] align-top"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{copy.sha256Label}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            releaseDiff.sha256.changed
                              ? "bg-amber-100 text-amber-900"
                              : "bg-[var(--tb-paper)] text-[var(--tb-muted)]"
                          }`}
                        >
                          {releaseDiff.sha256.changed
                            ? copy.releaseDiffChanged
                            : copy.releaseDiffUnchanged}
                        </span>
                      </div>
                    </th>
                    <td className="px-4 py-3 font-mono text-[var(--tb-ink)] align-top">
                      <div className="text-[11px] text-[var(--tb-muted)] mb-1">
                        {releaseDiff.sha256.selectedFileName}
                      </div>
                      <div className="break-all text-[11px]">{releaseDiff.sha256.selected}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[var(--tb-ink)] align-top">
                      <div className="text-[11px] text-[var(--tb-muted)] mb-1">
                        {releaseDiff.sha256.latestFileName}
                      </div>
                      <div className="break-all text-[11px]">{releaseDiff.sha256.latest}</div>
                    </td>
                  </tr>

                  <tr>
                    <th
                      scope="row"
                      className="px-4 py-3 text-left font-medium text-[var(--tb-ink)] align-top"
                    >
                      <span>{copy.changelogColumnLabel}</span>
                    </th>
                    <td className="px-4 py-3 text-[var(--tb-ink)] align-top">
                      {changelogStatus === "loading" ? (
                        <div
                          className="flex items-center gap-1.5 text-xs text-[var(--tb-muted)]"
                          aria-busy="true"
                        >
                          <Loader2
                            size={13}
                            className="animate-spin text-[var(--tb-violet)]"
                            aria-hidden="true"
                          />
                          <span>{copy.changelogLoading}</span>
                        </div>
                      ) : activeChangelogHtml ? (
                        <div
                          className={`${COMPACT_CHANGELOG_PROSE_CLASS} max-h-60 overflow-y-auto pr-1`}
                          dangerouslySetInnerHTML={{ __html: activeChangelogHtml }}
                        />
                      ) : (
                        <p className="text-xs text-[var(--tb-muted)]">
                          {changelogStatus === "error"
                            ? copy.changelogLoadFailed
                            : copy.changelogUnavailable}
                        </p>
                      )}
                      {activeReleaseUrl && (
                        <div className="mt-2">
                          <a
                            href={activeReleaseUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={copy.viewReleaseNotesForVersion.replace(
                              "{version}",
                              activeRelease.version,
                            )}
                            className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
                          >
                            <span>{copy.viewReleaseNotes}</span>
                            <ArrowUpRight size={12} aria-hidden="true" />
                          </a>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[var(--tb-ink)] align-top">
                      {recommendedChangelogHtml ? (
                        <div
                          className={`${COMPACT_CHANGELOG_PROSE_CLASS} max-h-60 overflow-y-auto pr-1`}
                          dangerouslySetInnerHTML={{ __html: recommendedChangelogHtml }}
                        />
                      ) : (
                        <p className="text-xs text-[var(--tb-muted)]">
                          {copy.changelogUnavailable}
                        </p>
                      )}
                      {recommendedReleaseUrl && (
                        <div className="mt-2">
                          <a
                            href={recommendedReleaseUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={copy.viewReleaseNotesForVersion.replace(
                              "{version}",
                              recommendedRelease.version,
                            )}
                            className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
                          >
                            <span>{copy.viewReleaseNotes}</span>
                            <ArrowUpRight size={12} aria-hidden="true" />
                          </a>
                        </div>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        )}

        <PluginMediaGallery media={plugin.media} pluginName={localized.name} />

        <section
          aria-labelledby="plugin-install-guide-heading"
          className="mb-8 rounded-xl border border-[var(--tb-border)] bg-white p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <BookOpen size={16} className="text-[var(--tb-violet)] shrink-0" aria-hidden="true" />
              <h2
                id="plugin-install-guide-heading"
                className="text-xs font-mono font-bold uppercase tracking-widest text-[var(--tb-ink)]"
              >
                {copy.installGuideTitle}
              </h2>
            </div>
            <a
              href={buildTurboismDocsUrl(language)}
              target="_blank"
              rel="noreferrer"
              className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
            >
              {copy.installGuideDocsLink}
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </div>
          <ol className="space-y-2 text-sm text-[var(--tb-muted)] list-decimal pl-5 leading-relaxed">
            <li>
              {isZipArchive ? copy.installGuideZipStepDownload : copy.installGuideStepDownload}
            </li>
            <li>{isZipArchive ? copy.installGuideZipStepPlace : copy.installGuideStepPlace}</li>
            <li className="text-[var(--tb-ink)]">
              <span className="inline-flex items-center gap-2">
                <span
                  className={`inline-block w-2 h-2 rounded-full shrink-0 ${activeHotReload ? "bg-emerald-500" : "bg-amber-500"}`}
                  aria-hidden="true"
                />
                <span>
                  {activeHotReload
                    ? copy.installGuideStepApplyHotReload
                    : isZipArchive
                      ? copy.installGuideZipStepApplyRestart
                      : copy.installGuideStepApplyRestart}
                </span>
              </span>
            </li>
          </ol>
        </section>

        {(changelogStatus === "loading" ||
          changelogStatus === "error" ||
          Boolean(activeChangelogHtml) ||
          Boolean(activeReleaseUrl)) && (
          <section
            id="plugin-changelog-section"
            aria-labelledby="plugin-changelog-heading"
            className="mb-8 rounded-xl border border-[var(--tb-border)] bg-white p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex flex-wrap items-center gap-2">
                <FileText
                  size={16}
                  className="text-[var(--tb-violet)] shrink-0"
                  aria-hidden="true"
                />
                <h2
                  id="plugin-changelog-heading"
                  className="text-xs font-mono font-bold uppercase tracking-widest text-[var(--tb-ink)]"
                >
                  {copy.changelogTitle}
                </h2>
                <span className="rounded-full bg-[var(--tb-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--tb-violet)]">
                  v{activeVersion}
                </span>
              </div>
              {activeReleaseUrl && (activeChangelogHtml || changelogStatus === "loading") && (
                <a
                  href={activeReleaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={copy.viewReleaseNotesForVersion.replace("{version}", activeVersion)}
                  className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
                >
                  <span>{copy.viewReleaseNotes}</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              )}
            </div>
            {changelogStatus === "loading" ? (
              <div className="space-y-2.5" aria-busy="true">
                <StatusBanner tone="loading">
                  <Loader2
                    size={14}
                    className="animate-spin shrink-0 text-[var(--tb-violet)]"
                    aria-hidden="true"
                  />
                  <span>{copy.changelogLoading}</span>
                </StatusBanner>
                <div className="space-y-2" aria-hidden="true">
                  <div className="h-4 w-3/4 rounded bg-[var(--tb-soft)] animate-pulse" />
                  <div className="h-4 w-1/2 rounded bg-[var(--tb-soft)] animate-pulse" />
                </div>
              </div>
            ) : activeChangelogHtml ? (
              <div
                className={COMPACT_CHANGELOG_PROSE_CLASS}
                dangerouslySetInnerHTML={{ __html: activeChangelogHtml }}
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--tb-muted)]">
                <span>
                  {changelogStatus === "error"
                    ? copy.changelogLoadFailed
                    : copy.changelogUnavailable}
                </span>
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  {changelogStatus === "error" && (
                    <button
                      type="button"
                      onClick={retryChangelog}
                      className="tb-focus-ring inline-flex items-center gap-1.5 rounded-lg border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-1.5 text-xs font-semibold text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      <span>{copy.retryAction}</span>
                    </button>
                  )}
                  {activeReleaseUrl && (
                    <a
                      href={activeReleaseUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={copy.viewReleaseNotesForVersion.replace(
                        "{version}",
                        activeVersion,
                      )}
                      className="tb-focus-ring inline-flex items-center gap-1.5 rounded-lg border border-[var(--tb-violet)]/30 bg-[var(--tb-soft)]/70 px-3 py-1.5 text-xs font-semibold text-[var(--tb-violet)] hover:bg-[var(--tb-soft)] transition-colors"
                    >
                      <span>{copy.viewReleaseNotes}</span>
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {!isOfficial && (
          <div
            role="note"
            className="flex gap-4 p-5 rounded-2xl border border-amber-300/80 bg-amber-50/80 mb-8"
          >
            <ShieldAlert size={22} className="text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-2">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-amber-950">
                  {copy.thirdPartyNoticeTitle}
                </h2>
                <p className="text-sm text-amber-900 leading-relaxed">
                  {copy.thirdPartyNoticeBody}
                </p>
              </div>
              {activePermissions.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={handleJumpToPermissions}
                    className="tb-focus-ring inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white/90 px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100/70 transition-colors cursor-pointer"
                  >
                    <span>{copy.permissionJumpToSection}</span>
                    <ChevronDown size={13} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {plugin.warning && (
          <div className="flex gap-4 p-6 rounded-2xl border bg-amber-50/60 border-amber-200/70 mb-10">
            <AlertTriangle size={24} className="text-amber-500 shrink-0" />
            <p className="text-amber-800 text-sm">{plugin.warning}</p>
          </div>
        )}

        <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6 py-10 border-t border-b border-[var(--tb-border)] mb-10">
          <div>
            <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-1.5">
              {copy.maintainerLabel}
            </dt>
            <dd className="flex flex-wrap items-center gap-2">
              <Link
                href={authorProfileHref}
                className="tb-focus-ring rounded-sm text-[var(--tb-violet)] font-medium hover:text-[var(--tb-deep)] hover:underline transition-colors"
              >
                {plugin.author}
              </Link>
              {!isOfficial && verifiedOwnerLogin && (
                <a
                  href={`https://github.com/${encodeURIComponent(verifiedOwnerLogin)}`}
                  target="_blank"
                  rel="noreferrer"
                  title={copy.verifiedGitHubAccountLabel}
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 font-mono text-xs font-medium text-emerald-800 hover:bg-emerald-100 transition-colors"
                >
                  <CheckCircle2 size={12} />@{verifiedOwnerLogin}
                </a>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-1.5">
              {copy.licenseLabel}
            </dt>
            <dd>
              <Link
                href={`/?license=${encodeURIComponent(plugin.license)}`}
                className="text-[var(--tb-violet)] font-medium hover:text-[var(--tb-deep)] hover:underline transition-colors"
              >
                {plugin.license}
              </Link>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-1.5">
              {selectedVersion === plugin.recommendedVersion
                ? copy.latestVersionLabel
                : copy.selectedVersionLabel}
            </dt>
            <dd className="text-[var(--tb-ink)] font-mono text-sm">
              {formatPluginVersionLabel(activeVersion)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-1.5">
              {copy.frameworkRequirementLabel}
            </dt>
            <dd className="text-[var(--tb-ink)] font-mono text-sm">
              {requirement ? requirement.label : "-"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-1.5">
              {copy.categoryLabel}
            </dt>
            <dd>
              <Link
                href={`/?category=${encodeURIComponent(plugin.category)}`}
                className="text-[var(--tb-violet)] font-medium hover:text-[var(--tb-deep)] hover:underline transition-colors"
              >
                {categoryLabel}{" "}
                <span className="font-mono text-xs text-[var(--tb-muted)]">
                  ({plugin.category})
                </span>
              </Link>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-1.5">
              {copy.hotReloadLabel}
            </dt>
            <dd className="text-[var(--tb-ink)] font-medium flex items-center gap-2">
              <span
                className={`inline-block w-2.5 h-2.5 rounded-full ${activeHotReload ? "bg-emerald-500" : "bg-amber-500"}`}
                aria-hidden="true"
              />
              <span>
                {activeHotReload ? copy.hotUpdateSupported : copy.hotUpdateRequiredRestart}
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-1.5">
              {copy.cubismVersionsLabel}
            </dt>
            <dd className="font-mono text-sm text-[var(--tb-ink)] bg-white px-3 py-2 rounded-xl border border-[var(--tb-border)]">
              {activeRequiresCubism && activeCubismVersions.length > 0
                ? activeCubismVersions.join(", ")
                : copy.cubismIndependent}
            </dd>
          </div>
          {activeRequiresPython && (
            <div>
              <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-1.5">
                {copy.requiresPythonLabel}
              </dt>
              <dd className="font-mono text-sm text-[var(--tb-ink)] bg-white px-3 py-2 rounded-xl border border-[var(--tb-border)]">
                Python {activeRequiresPython}
              </dd>
            </div>
          )}
          <div className="col-span-1 md:col-span-2 min-w-0">
            <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-1.5">
              {copy.sha256Label} ({activeFileName})
            </dt>
            <dd className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 font-mono text-sm text-[var(--tb-ink)] bg-white px-3 py-2.5 rounded-xl border border-[var(--tb-border)]">
              <code className="break-all select-all min-w-0">{activeSha256}</code>
              {activeSha256 && (
                <button
                  type="button"
                  onClick={() => void handleCopySha256()}
                  className={`tb-focus-ring inline-flex items-center justify-center gap-1.5 shrink-0 rounded-lg border px-2.5 py-1.5 font-sans text-xs font-medium transition-colors cursor-pointer ${
                    effectiveCopyStatus === "copied"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                      : effectiveCopyStatus === "failed"
                        ? "border-rose-300 bg-rose-50 text-rose-800"
                        : "border-[var(--tb-border)] bg-[var(--tb-soft)]/70 text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
                  }`}
                >
                  {effectiveCopyStatus === "copied" ? (
                    <Check size={14} aria-hidden="true" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                  <span>
                    {effectiveCopyStatus === "copied"
                      ? copy.sha256Copied
                      : effectiveCopyStatus === "failed"
                        ? copy.sha256CopyFailed
                        : copy.copySha256}
                  </span>
                </button>
              )}
              <LiveRegion message={copyAnnouncement} debounceMs={0} />
            </dd>
          </div>
          <div>
            <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-1.5">
              {isGitHubSource ? copy.sourceLabel : copy.projectHomepageLabel}
            </dt>
            <dd>
              {resolvedRepositoryUrl ? (
                <a
                  href={resolvedRepositoryUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-[var(--tb-violet)] font-medium hover:text-[var(--tb-deep)] transition-colors"
                >
                  {isGitHubSource ? copy.openRepository : copy.openProjectHomepage}{" "}
                  <ArrowUpRight size={16} />
                </a>
              ) : (
                <span className="text-[var(--tb-ink)] font-medium">{copy.noneValue}</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-1.5">
              {copy.supportLabel}
            </dt>
            <dd>
              {resolvedSupportUrl ? (
                <a
                  href={resolvedSupportUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-[var(--tb-violet)] font-medium hover:text-[var(--tb-deep)] transition-colors"
                >
                  {copy.supportChannel} <ArrowUpRight size={16} />
                </a>
              ) : (
                <span className="text-[var(--tb-ink)] font-medium">{copy.noneValue}</span>
              )}
            </dd>
          </div>
          <div className="col-span-1 md:col-span-2 pt-4 border-t border-[var(--tb-border)]/70">
            <dt className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-2">
              {copy.reportAndSecurityLabel}
            </dt>
            <dd className="space-y-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <a
                  href={pluginReportUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-lg border border-[var(--tb-border)] bg-white px-3 py-1.5 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
                >
                  <Flag size={15} aria-hidden="true" />
                  <span>{copy.reportThisPlugin}</span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
                <a
                  href={SECURITY_ADVISORY_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-lg border border-amber-300/90 bg-amber-50/70 px-3 py-1.5 text-sm font-medium text-amber-950 transition-colors hover:border-amber-500 hover:bg-amber-100/80"
                >
                  <ShieldAlert size={15} aria-hidden="true" />
                  <span>{copy.reportSecurityPrivately}</span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              </div>
              <p className="text-xs text-[var(--tb-muted)] leading-relaxed">
                {copy.reportTriageHint}
              </p>
            </dd>
          </div>
        </dl>

        {activePermissions.length > 0 && (
          <section
            id="plugin-permissions-section"
            className="mb-10 scroll-mt-24"
            aria-labelledby="plugin-permissions-heading"
          >
            <h2 id="plugin-permissions-heading" className="m-0">
              <button
                ref={permissionsToggleRef}
                type="button"
                aria-expanded={permissionsOpen}
                aria-controls="plugin-declared-permissions"
                onClick={() => setPermissionsOpenOverride(!permissionsOpen)}
                className={`tb-focus-ring w-full flex items-start sm:items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3 text-left transition-colors cursor-pointer ${
                  permissionSummary.hasSystemAccess
                    ? "border-amber-300/90 hover:border-amber-400"
                    : "border-[var(--tb-border)] hover:border-[var(--tb-violet)]/60"
                }`}
              >
                <span className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest">
                    {copy.permissionsLabel}
                  </span>
                  <span className="rounded-full bg-[var(--tb-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--tb-violet)]">
                    {activePermissions.length}
                  </span>
                  <PermissionRiskSummaryStrip summary={permissionSummary} copy={copy} />
                </span>
                <ChevronDown
                  size={16}
                  aria-hidden="true"
                  className={`shrink-0 mt-0.5 sm:mt-0 transition-transform ${
                    permissionsOpen ? "rotate-180" : ""
                  }`}
                />
              </button>
            </h2>
            {permissionsOpen && (
              <PermissionTieredList
                id="plugin-declared-permissions"
                permissions={activePermissions}
                copy={copy}
              />
            )}
          </section>
        )}

        {plugin.releases.length > 0 && (
          <section className="mb-10" aria-label={copy.versionHistoryLabel}>
            <button
              type="button"
              aria-expanded={versionHistoryOpen}
              aria-controls="plugin-version-history"
              onClick={() => setVersionHistoryOpen((open) => !open)}
              className="tb-focus-ring w-full flex items-center justify-between gap-3 rounded-xl border border-[var(--tb-border)] bg-white px-4 py-3 text-left hover:border-[var(--tb-violet)]/60 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest">
                  {copy.versionHistoryLabel}
                </span>
                <span className="rounded-full bg-[var(--tb-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--tb-violet)]">
                  {plugin.releases.length}
                </span>
              </span>
              <span className="flex items-center gap-2 font-mono text-xs text-[var(--tb-muted)]">
                <span>v{selectedVersion}</span>
                <ChevronDown
                  size={16}
                  className={`transition-transform ${versionHistoryOpen ? "rotate-180" : ""}`}
                />
              </span>
            </button>
            {versionHistoryOpen && (
              <ScrollRegion
                id="plugin-version-history"
                aria-label={copy.versionHistoryLabel}
                className="mt-3 rounded-xl border border-[var(--tb-border)] bg-white"
              >
                <table className="w-full text-sm">
                  <caption className="sr-only">{copy.versionHistoryLabel}</caption>
                  <thead>
                    <tr className="border-b border-[var(--tb-border)] text-left text-[11px] font-mono font-bold uppercase tracking-widest text-[var(--tb-muted)]">
                      <th scope="col" className="px-4 py-2.5">
                        {copy.versionColumnLabel}
                      </th>
                      <th scope="col" className="px-4 py-2.5">
                        {copy.channelLabel}
                      </th>
                      <th scope="col" className="px-4 py-2.5">
                        {copy.frameworkRequirementLabel}
                      </th>
                      <th scope="col" className="px-4 py-2.5">
                        {copy.cubismVersionsLabel}
                      </th>
                      <th scope="col" className="px-4 py-2.5">
                        {copy.publishedColumnLabel}
                      </th>
                      <th scope="col" className="px-4 py-2.5">
                        {copy.changelogColumnLabel}
                      </th>
                      <th scope="col" className="px-4 py-2.5">
                        <span className="sr-only">{copy.downloadColumnLabel}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {plugin.releases.map((release) => {
                      const releaseRequirement = formatFrameworkRequirement(
                        frameworkFloorOf(release.turboismApi),
                        frameworkChannels,
                      );
                      const isRecommended = release.version === plugin.recommendedVersion;
                      const isSelected = release.version === selectedVersion;
                      const releaseIsZip = isZipPluginArchive({
                        runtime: release.runtime ?? plugin.runtime,
                        fileName: release.fileName,
                        downloadUrl: release.downloadUrl,
                      });
                      const isChangelogExpanded = Boolean(
                        expandedChangelogVersions[release.version],
                      );
                      const safeRowReleaseUrl = resolveSafeReleaseUrl(release.releaseUrl);
                      return (
                        <Fragment key={release.version}>
                          <tr
                            className={`border-b border-[var(--tb-border)]/60 last:border-0 ${isSelected ? "bg-[var(--tb-soft)]/70" : ""}`}
                          >
                            <th
                              scope="row"
                              className="px-4 py-2.5 text-left font-normal font-mono whitespace-nowrap text-[var(--tb-ink)]"
                            >
                              <button
                                type="button"
                                onClick={() => selectVersion(release.version)}
                                aria-pressed={isSelected}
                                className="tb-focus-ring inline-flex items-center gap-1.5 rounded-sm hover:text-[var(--tb-violet)] focus-visible:underline cursor-pointer"
                              >
                                v{release.version}
                                {isRecommended && (
                                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--tb-violet)]">
                                    {copy.recommendedLabel}
                                  </span>
                                )}
                              </button>
                            </th>
                            <td className="px-4 py-2.5 font-mono text-xs text-[var(--tb-muted)] whitespace-nowrap">
                              {release.channel}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap text-[var(--tb-ink)]">
                              {releaseRequirement ? releaseRequirement.label : "-"}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-xs text-[var(--tb-muted)] whitespace-nowrap">
                              {release.requiresCubism && release.cubismVersions.length > 0
                                ? formatCubismRange(release)
                                : copy.cubismIndependent}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-xs text-[var(--tb-muted)] whitespace-nowrap">
                              {release.publishedAt.slice(0, 10)}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <div className="inline-flex items-center gap-2.5">
                                <button
                                  type="button"
                                  onClick={() => toggleHistoryChangelog(release.version)}
                                  aria-expanded={isChangelogExpanded}
                                  aria-controls={`version-changelog-${release.version}`}
                                  className="tb-focus-ring inline-flex items-center gap-1 rounded-md border border-[var(--tb-border)] bg-[var(--tb-paper)] px-2 py-1 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
                                >
                                  <span>
                                    {isChangelogExpanded ? copy.hideChangelog : copy.showChangelog}
                                  </span>
                                  <ChevronDown
                                    size={12}
                                    aria-hidden="true"
                                    className={`transition-transform ${isChangelogExpanded ? "rotate-180" : ""}`}
                                  />
                                </button>
                                {safeRowReleaseUrl && (
                                  <a
                                    href={safeRowReleaseUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    aria-label={copy.viewReleaseNotesForVersion.replace(
                                      "{version}",
                                      release.version,
                                    )}
                                    className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
                                  >
                                    <span>{copy.viewReleaseNotes}</span>
                                    <ArrowUpRight size={12} aria-hidden="true" />
                                  </a>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <a
                                href={release.downloadUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={handleDetailDownload}
                                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] transition-colors"
                              >
                                <Download size={12} />
                                {releaseIsZip ? copy.downloadZip : copy.downloadJar}
                              </a>
                            </td>
                          </tr>
                          {isChangelogExpanded && (
                            <VersionHistoryChangelogRow
                              version={release.version}
                              recommendedVersion={plugin.recommendedVersion}
                              catalogLocale={catalogLocale}
                              changelogBasePath={changelogBasePath}
                              initialChangelogs={changelogs}
                              repositoryUrl={plugin.repository}
                              releaseUrl={release.releaseUrl}
                              sourceRevision={release.sourceRevision}
                              colSpan={7}
                              copy={copy}
                            />
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </ScrollRegion>
            )}
          </section>
        )}

        {activeDependencies.length > 0 && (
          <div className="mb-10">
            <h2 className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest mb-3">
              {copy.dependenciesLabel}
            </h2>
            <ul className="space-y-2">
              {activeDependencies.map((dep) => {
                const depTarget = dependencyPlugins[dep.id];
                const depName = depTarget
                  ? resolveLocalizedPlugin(
                      { name: depTarget.name, summary: "", localizations: depTarget.localizations },
                      catalogLocale,
                    ).name
                  : null;
                return (
                  <li
                    key={dep.id}
                    className="text-sm bg-white rounded-xl border border-[var(--tb-border)] px-4 py-2.5 flex flex-col md:flex-row md:items-center md:justify-between gap-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {depTarget && depName ? (
                        <Link
                          href={`/${depTarget.slug}`}
                          className="font-semibold text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
                        >
                          {depName}
                        </Link>
                      ) : null}
                      <code className="font-mono text-xs text-[var(--tb-muted)]">
                        {dep.id} {dep.version} ({dep.type})
                      </code>
                    </div>
                    {dep.reason && (
                      <span className="text-[var(--tb-muted)] text-xs">{dep.reason}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {readmeStatus === "loading" && (
          <section
            className="mt-14 pt-10 border-t border-[var(--tb-border)]"
            aria-label={copy.readmeLoading}
            aria-busy="true"
          >
            <StatusBanner tone="loading" className="mb-6">
              <Loader2
                size={15}
                className="animate-spin shrink-0 text-[var(--tb-violet)]"
                aria-hidden="true"
              />
              <span>{copy.readmeLoading}</span>
            </StatusBanner>
            <div className="space-y-3" aria-hidden="true">
              <div className="h-6 w-2/5 rounded-lg bg-[var(--tb-soft)] animate-pulse" />
              <div className="h-4 w-full rounded-lg bg-[var(--tb-soft)] animate-pulse" />
              <div className="h-4 w-11/12 rounded-lg bg-[var(--tb-soft)] animate-pulse" />
              <div className="h-4 w-3/4 rounded-lg bg-[var(--tb-soft)] animate-pulse" />
            </div>
          </section>
        )}

        {readmeStatus === "error" && (
          <StatusBanner
            tone="warning"
            className="mt-8 border-amber-200/70 bg-amber-50/60 text-amber-900"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{copy.readmeUnavailable}</span>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={retryReadme}
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100/70 transition-colors cursor-pointer"
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>{copy.retryAction}</span>
                </button>
                {resolvedRepositoryUrl && (
                  <a
                    href={resolvedRepositoryUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-semibold text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
                  >
                    <span>{isGitHubSource ? copy.openRepository : copy.openProjectHomepage}</span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          </StatusBanner>
        )}

        {readmeStatus !== "loading" && readmeHtml ? (
          <section
            className="mt-14 pt-10 border-t border-[var(--tb-border)]"
            aria-label={copy.pluginDocumentationLabel}
          >
            <div
              className="prose prose-slate max-w-none text-[var(--tb-ink)] leading-relaxed
                [&>h2]:text-2xl [&>h2]:font-bold [&>h2]:text-[var(--tb-ink)] [&>h2]:mt-8 [&>h2]:mb-3 [&>h2]:pb-2 [&>h2]:border-b [&>h2]:border-[var(--tb-border)] [&>h2]:scroll-mt-24
                [&>h3]:text-xl [&>h3]:font-semibold [&>h3]:text-[var(--tb-ink)] [&>h3]:mt-7 [&>h3]:mb-2.5 [&>h3]:scroll-mt-24
                [&>h4]:text-base [&>h4]:font-semibold [&>h4]:text-[var(--tb-ink)] [&>h4]:mt-5 [&>h4]:mb-2 [&>h4]:scroll-mt-24
                [&>h5]:text-sm [&>h5]:font-semibold [&>h5]:text-[var(--tb-ink)] [&>h5]:mt-4 [&>h5]:mb-1.5 [&>h5]:scroll-mt-24
                [&>h6]:text-xs [&>h6]:font-semibold [&>h6]:uppercase [&>h6]:tracking-wider [&>h6]:text-[var(--tb-muted)] [&>h6]:mt-4 [&>h6]:mb-1.5 [&>h6]:scroll-mt-24
                [&>p]:my-4 [&>p]:leading-relaxed
                [&>ul]:my-4 [&>ul]:list-disc [&>ul]:pl-6 [&>ul]:space-y-1.5
                [&>ol]:my-4 [&>ol]:list-decimal [&>ol]:pl-6 [&>ol]:space-y-1.5
                [&>blockquote]:my-4 [&>blockquote]:pl-4 [&>blockquote]:border-l-4 [&>blockquote]:border-[var(--tb-violet)] [&>blockquote]:italic [&>blockquote]:text-[var(--tb-muted-on-soft)] [&>blockquote]:bg-[var(--tb-soft)]/50 [&>blockquote]:py-2 [&>blockquote]:rounded-r
                [&_table]:w-full [&_table]:my-0 [&_table]:border-collapse [&_table]:text-sm
                [&_th]:border-b [&_th]:border-r [&_th:last-child]:border-r-0 [&_th]:border-[var(--tb-border)] [&_th]:bg-[var(--tb-soft)] [&_th]:px-4 [&_th]:py-3 [&_th]:text-left [&_th]:font-semibold [&_th]:text-[var(--tb-ink)]
                [&_td]:border-b [&_td]:border-r [&_td:last-child]:border-r-0 [&_td]:border-[var(--tb-border)] [&_td]:px-4 [&_td]:py-3 [&_td]:text-[var(--tb-ink)] [&_tbody_tr:last-child_td]:border-b-0
                [&_tbody_tr:nth-child(even)]:bg-[var(--tb-paper)]
                [&_code]:font-mono [&_code]:text-xs [&_code]:bg-[var(--tb-soft)] [&_code]:text-[var(--tb-ink)] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:border [&_code]:border-[var(--tb-border)]
                [&_pre]:bg-slate-900 [&_pre]:text-slate-100 [&_pre]:p-4 [&_pre]:rounded-xl [&_pre]:overflow-x-auto [&_pre]:my-4 [&_pre]:focus-visible:outline-none [&_pre]:focus-visible:ring-2 [&_pre]:focus-visible:ring-[var(--tb-violet)] [&_pre]:focus-visible:ring-offset-2 [&_pre]:focus-visible:ring-offset-[var(--tb-paper)] [&_pre_code]:bg-transparent [&_pre_code]:border-0 [&_pre_code]:text-slate-100"
              dangerouslySetInnerHTML={{ __html: readmeHtml }}
            />
          </section>
        ) : null}

        <PluginReviewsSection
          plugin={plugin}
          selectedVersion={selectedVersion}
          initialRatingCount={metric.ratingCount ?? 0}
          initialRatingAverage={metric.ratingAverage ?? null}
          onMetricsChange={(nextMetrics) =>
            setMetric((prev) => ({
              ...prev,
              ...nextMetrics,
            }))
          }
        />

        {(sameAuthorPlugins.length > 0 || relatedPlugins.length > 0) && (
          <Suspense
            fallback={
              <RelatedPluginsContent
                plugin={plugin}
                publisherSlug={publisherSlug}
                sameAuthorPlugins={sameAuthorPlugins}
                relatedPlugins={relatedPlugins}
                fromQuery={null}
                catalogLocale={catalogLocale}
                copy={copy}
              />
            }
          >
            <RelatedPluginsWithSearchParams
              plugin={plugin}
              publisherSlug={publisherSlug}
              sameAuthorPlugins={sameAuthorPlugins}
              relatedPlugins={relatedPlugins}
              catalogLocale={catalogLocale}
              copy={copy}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
