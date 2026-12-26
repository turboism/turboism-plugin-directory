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
  Loader2,
  RotateCcw,
  ShieldAlert,
  X,
} from "lucide-react";
import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DependencyPluginTarget, PluginEntry, PluginRuntime } from "@/lib/directory";
import {
  type PluginMetricCounts,
  fetchPluginMetrics,
  formatMetricCount,
  togglePluginLikeRequest,
  trackPluginDownload,
} from "@/lib/metrics/client";
import {
  buildDirectoryReturnHref,
  comparePluginReleases,
  formatFrameworkRequirement,
  formatPluginVersionLabel,
  frameworkFloorOf,
  resolveExternalPluginLink,
  resolveLocalizedPlugin,
} from "@/lib/directory-view.mjs";
import { useLanguage } from "@/components/language-provider";
import {
  PermissionRiskSummaryStrip,
  PermissionTieredList,
  ReleaseDiffPermissionList,
} from "@/components/permission-list";
import {
  classifyReleaseDiffPermissions,
  summarizePermissionRisks,
} from "@/lib/permissions/taxonomy.mjs";
import {
  type FrameworkChannelHeads,
  PluginLikeButton,
  formatCubismRange,
  runtimeBadgeClassName,
  trustBadgeClassName,
} from "@/components/plugin-directory-shared";
import { ScrollRegion } from "@/components/scroll-region";
import { LiveRegion } from "@/components/ui/live-region";
import { StatusBanner } from "@/components/ui/status-banner";
import {
  useReleaseHistoryChangelogs,
  useVersionedChangelog,
} from "@/components/use-versioned-changelog";
import { useVersionedReadme } from "@/components/use-versioned-readme";
import {
  deriveGitRefFromReleaseUrl,
  renderSafeReadmeMarkdown,
  selectLocalizedReadme,
} from "@/lib/readme-renderer";
import { buildTurboismPluginUri } from "@/lib/protocol-uri";

const TURBOISM_DOCS_URL = "https://turboism.dev/docs";
const TURBOISM_HOME_URL = "https://turboism.dev";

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

function resolveSafeReleaseUrl(rawUrl?: string | null): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || !parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function BackToDirectoryLink({ label }: { label: string }) {
  const searchParams = useSearchParams();
  const returnHref = buildDirectoryReturnHref(searchParams.get("from"));
  return (
    <Link
      href={returnHref}
      className="tb-focus-ring inline-flex items-center gap-2 rounded-sm text-[var(--tb-muted)] hover:text-[var(--tb-violet)] transition-colors mb-10 font-medium text-sm group"
    >
      <ArrowLeft size={16} className="group-hover:-translate-x-1 transition-transform" />
      {label}
    </Link>
  );
}

export function PluginDetailView({
  plugin,
  readmes = {},
  changelogs = {},
  frameworkChannels = {},
  readmeBasePath,
  changelogBasePath,
  dependencyPlugins = {},
  verifiedOwnerLogin = null,
  initialMetric = { downloads: 0, likes: 0 },
}: {
  plugin: PluginEntry;
  readmes?: Record<string, string>;
  changelogs?: Record<string, string>;
  frameworkChannels?: FrameworkChannelHeads;
  readmeBasePath?: string;
  changelogBasePath?: string;
  dependencyPlugins?: Record<string, DependencyPluginTarget>;
  verifiedOwnerLogin?: string | null;
  initialMetric?: PluginMetricCounts;
}) {
  const { copy, catalogLocale } = useLanguage();
  const isOfficial = plugin.trust === "official";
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
  const [expandedChangelogVersions, setExpandedChangelogVersions] = useState<Set<string>>(
    () => new Set(),
  );
  const permissionsToggleRef = useRef<HTMLButtonElement | null>(null);
  const [metric, setMetric] = useState<PluginMetricCounts>(initialMetric);
  const [liked, setLiked] = useState(false);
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
    const controller = new AbortController();
    void fetchPluginMetrics(controller.signal)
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
    return () => controller.abort();
  }, [plugin.id]);

  const handleDetailDownload = useCallback(() => {
    setMetric((prev) => ({ ...prev, downloads: prev.downloads + 1 }));
    void trackPluginDownload(plugin.id).then((updated) => {
      if (updated) setMetric(updated);
    });
  }, [plugin.id]);
  const [protocolHintVisible, setProtocolHintVisible] = useState(false);
  const protocolUri = useMemo(() => buildTurboismPluginUri(plugin.id), [plugin.id]);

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
        setMetric({ downloads: updated.downloads, likes: updated.likes });
      } else {
        setLiked(previousLiked);
        setMetric((prev) => ({ ...prev, likes: previousLikes }));
        setLikeError(true);
      }
    } finally {
      setLiking(false);
    }
  }, [liked, liking, metric.likes, plugin.id]);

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
  const activeRuntime: PluginRuntime =
    (activeRelease?.runtime ?? plugin.runtime) === "python" ? "python" : "java";
  const activeRequiresPython = activeRelease?.requiresPython ?? plugin.requiresPython;
  const isZipArchive = activeRuntime === "python" || /\.zip$/i.test(activeFileName ?? "");
  const activeSha256 = activeRelease?.sha256 ?? plugin.sha256;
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
  const activeReleaseUrl = useMemo(
    () => resolveSafeReleaseUrl(activeRelease?.releaseUrl ?? plugin.releaseUrl),
    [activeRelease?.releaseUrl, plugin.releaseUrl],
  );
  const recommendedReleaseUrl = useMemo(
    () => resolveSafeReleaseUrl(recommendedRelease?.releaseUrl ?? plugin.releaseUrl),
    [recommendedRelease?.releaseUrl, plugin.releaseUrl],
  );
  const recommendedGitRef = useMemo(
    () =>
      deriveGitRefFromReleaseUrl(
        plugin.repository,
        recommendedRelease?.releaseUrl,
        recommendedRelease?.sourceRevision,
      ),
    [plugin.repository, recommendedRelease?.releaseUrl, recommendedRelease?.sourceRevision],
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
  const recommendedChangelogHtml = useMemo(
    () =>
      recommendedChangelogContent
        ? renderSafeReadmeMarkdown(recommendedChangelogContent, plugin.repository, {
            gitRef: recommendedGitRef,
            idPrefix: "changelog-latest-",
          })
        : "",
    [recommendedChangelogContent, plugin.repository, recommendedGitRef],
  );
  const historyChangelogs = useReleaseHistoryChangelogs({
    recommendedVersion: plugin.recommendedVersion,
    catalogLocale,
    changelogBasePath,
    initialChangelogs: changelogs,
  });
  const loadHistoryChangelog = historyChangelogs.loadVersion;

  useEffect(() => {
    for (const version of expandedChangelogVersions) {
      loadHistoryChangelog(version);
    }
  }, [expandedChangelogVersions, loadHistoryChangelog]);

  function toggleHistoryRowChangelog(version: string) {
    setExpandedChangelogVersions((prev) => {
      const next = new Set(prev);
      if (next.has(version)) {
        next.delete(version);
      } else {
        next.add(version);
      }
      return next;
    });
  }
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
          <BackToDirectoryLink label={copy.backToDirectory} />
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

        <div className="flex flex-wrap items-center gap-3 mb-4">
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
          {protocolUri && (
            <a
              href={protocolUri}
              onClick={() => setProtocolHintVisible(true)}
              className="inline-flex items-center gap-2 rounded-full border border-[var(--tb-border)] bg-white text-[var(--tb-ink)] px-5 py-2.5 text-sm font-medium hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors"
            >
              <ArrowUpRight size={15} aria-hidden="true" />
              {copy.openInTurboism}
            </a>
          )}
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
                className="appearance-none h-10 pl-3.5 pr-9 rounded-full border border-[var(--tb-border)] bg-white font-mono text-xs font-semibold text-[var(--tb-ink)] hover:border-[var(--tb-violet)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/50 transition-colors cursor-pointer"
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
              className={`inline-flex items-center gap-1.5 h-10 rounded-full border px-3.5 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/50 ${
                compareOpen
                  ? "border-[var(--tb-violet)] bg-[var(--tb-soft)] text-[var(--tb-violet)] font-semibold"
                  : "border-[var(--tb-border)] bg-white text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
              }`}
            >
              <ArrowLeftRight size={14} className="shrink-0" />
              <span>{compareOpen ? copy.hideComparison : copy.compareWithLatest}</span>
            </button>
          )}
          {activeReleaseUrl && (
            <a
              href={activeReleaseUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={copy.releaseNotesLinkAriaLabel.replace("{version}", activeVersion)}
              className="tb-focus-ring inline-flex items-center gap-1.5 h-10 rounded-full border border-[var(--tb-border)] bg-white px-3.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors"
            >
              <span>{copy.releaseNotesLink}</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-2 font-mono text-xs font-semibold text-[var(--tb-muted)]">
            <ArrowDown size={14} className="shrink-0" aria-hidden="true" />
            <span aria-hidden="true">{formattedDownloads}</span>
            <span className="sr-only">
              {copy.downloadsCountLabel.replace("{count}", formattedDownloads)}
            </span>
          </span>
          <PluginLikeButton
            actionLabel={copy.likePluginLabel.replace("{name}", localized.name)}
            formattedLikes={formattedLikes}
            liked={liked}
            liking={liking}
            variant="detail"
            onClick={() => void handleDetailToggleLike()}
          />
        </div>
        {protocolUri && protocolHintVisible && (
          <div
            role="status"
            aria-live="polite"
            className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-soft)]/70 px-4 py-2.5 text-xs text-[var(--tb-ink)]"
          >
            <span>{copy.openInTurboismHint}</span>
            <div className="flex items-center gap-3 shrink-0">
              <a
                href={TURBOISM_HOME_URL}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-[var(--tb-violet)] underline underline-offset-2 hover:text-[var(--tb-deep)]"
              >
                {copy.installTurboismLink}
              </a>
              <button
                type="button"
                onClick={() => setProtocolHintVisible(false)}
                aria-label={copy.dismissHint}
                className="rounded p-0.5 text-[var(--tb-muted)] hover:bg-white hover:text-[var(--tb-ink)] cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}
        {!protocolHintVisible && <div className="mb-4" aria-hidden="true" />}
        {likeError && (
          <div
            role="status"
            aria-live="polite"
            className="-mt-4 mb-8 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800"
          >
            <span>{copy.likeToggleFailed}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleDetailToggleLike()}
                disabled={liking}
                className="font-semibold underline underline-offset-2 hover:text-rose-950 cursor-pointer disabled:opacity-60"
              >
                {copy.retryAction}
              </button>
              <button
                type="button"
                onClick={() => setLikeError(false)}
                aria-label={copy.auth.closeModal}
                className="rounded p-0.5 text-rose-700 hover:bg-rose-100 hover:text-rose-950 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          </div>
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
                      <span>{copy.releaseDiffChangelogLabel}</span>
                    </th>
                    <td className="px-4 py-3 text-[var(--tb-ink)] align-top max-w-sm">
                      {changelogStatus === "loading" ? (
                        <span className="inline-flex items-center gap-1.5 text-[var(--tb-muted)]">
                          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                          <span>{copy.changelogLoading}</span>
                        </span>
                      ) : changelogStatus === "error" ? (
                        <div className="space-y-2">
                          <p className="text-amber-900">{copy.changelogUnavailable}</p>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={retryChangelog}
                              className="tb-focus-ring inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-50 cursor-pointer"
                            >
                              <RotateCcw size={12} aria-hidden="true" />
                              <span>{copy.retryAction}</span>
                            </button>
                            {activeReleaseUrl && (
                              <a
                                href={activeReleaseUrl}
                                target="_blank"
                                rel="noreferrer"
                                aria-label={copy.releaseNotesLinkAriaLabel.replace(
                                  "{version}",
                                  activeRelease.version,
                                )}
                                className="tb-focus-ring inline-flex items-center gap-1 font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline"
                              >
                                <span>{copy.releaseNotesLink}</span>
                                <ArrowUpRight size={12} aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        </div>
                      ) : activeChangelogHtml ? (
                        <div className="space-y-2">
                          <div
                            className="max-h-56 overflow-y-auto pr-1 text-xs leading-relaxed text-[var(--tb-ink)] [&_h2]:text-xs [&_h2]:font-bold [&_h2]:mt-2 [&_h2]:mb-1 [&_h3]:text-xs [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:mb-1.5 [&_code]:font-mono [&_code]:text-[11px] [&_code]:bg-[var(--tb-soft)] [&_code]:px-1 [&_code]:rounded"
                            dangerouslySetInnerHTML={{ __html: activeChangelogHtml }}
                          />
                          {activeReleaseUrl && (
                            <a
                              href={activeReleaseUrl}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={copy.releaseNotesLinkAriaLabel.replace(
                                "{version}",
                                activeRelease.version,
                              )}
                              className="tb-focus-ring inline-flex items-center gap-1 font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline"
                            >
                              <span>{copy.releaseNotesLink}</span>
                              <ArrowUpRight size={12} aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <p className="text-[var(--tb-muted)]">{copy.changelogEmpty}</p>
                          {activeReleaseUrl && (
                            <a
                              href={activeReleaseUrl}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={copy.releaseNotesLinkAriaLabel.replace(
                                "{version}",
                                activeRelease.version,
                              )}
                              className="tb-focus-ring inline-flex items-center gap-1 font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline"
                            >
                              <span>{copy.releaseNotesLink}</span>
                              <ArrowUpRight size={12} aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[var(--tb-ink)] align-top max-w-sm">
                      {recommendedChangelogHtml ? (
                        <div className="space-y-2">
                          <div
                            className="max-h-56 overflow-y-auto pr-1 text-xs leading-relaxed text-[var(--tb-ink)] [&_h2]:text-xs [&_h2]:font-bold [&_h2]:mt-2 [&_h2]:mb-1 [&_h3]:text-xs [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:mb-1.5 [&_code]:font-mono [&_code]:text-[11px] [&_code]:bg-[var(--tb-soft)] [&_code]:px-1 [&_code]:rounded"
                            dangerouslySetInnerHTML={{ __html: recommendedChangelogHtml }}
                          />
                          {recommendedReleaseUrl && (
                            <a
                              href={recommendedReleaseUrl}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={copy.releaseNotesLinkAriaLabel.replace(
                                "{version}",
                                recommendedRelease.version,
                              )}
                              className="tb-focus-ring inline-flex items-center gap-1 font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline"
                            >
                              <span>{copy.releaseNotesLink}</span>
                              <ArrowUpRight size={12} aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <p className="text-[var(--tb-muted)]">{copy.changelogEmpty}</p>
                          {recommendedReleaseUrl && (
                            <a
                              href={recommendedReleaseUrl}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={copy.releaseNotesLinkAriaLabel.replace(
                                "{version}",
                                recommendedRelease.version,
                              )}
                              className="tb-focus-ring inline-flex items-center gap-1 font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline"
                            >
                              <span>{copy.releaseNotesLink}</span>
                              <ArrowUpRight size={12} aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        )}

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
              href={TURBOISM_DOCS_URL}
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

        <section
          id="plugin-version-changelog"
          aria-labelledby="plugin-changelog-heading"
          className="mb-8 rounded-xl border border-[var(--tb-border)] bg-white p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <FileText size={16} className="text-[var(--tb-violet)] shrink-0" aria-hidden="true" />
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
            {activeReleaseUrl && activeChangelogHtml && (
              <a
                href={activeReleaseUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={copy.releaseNotesLinkAriaLabel.replace("{version}", activeVersion)}
                className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
              >
                <span>{copy.releaseNotesLink}</span>
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
          </div>

          {changelogStatus === "loading" && (
            <div aria-busy="true" className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs text-[var(--tb-muted)]">
                <Loader2
                  size={14}
                  className="animate-spin shrink-0 text-[var(--tb-violet)]"
                  aria-hidden="true"
                />
                <span>{copy.changelogLoading}</span>
              </div>
              <div className="h-3.5 w-3/4 rounded bg-[var(--tb-soft)] animate-pulse" />
              <div className="h-3.5 w-1/2 rounded bg-[var(--tb-soft)] animate-pulse" />
            </div>
          )}

          {changelogStatus === "error" && (
            <StatusBanner
              tone="warning"
              className="border-amber-200/70 bg-amber-50/60 text-amber-900"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{copy.changelogUnavailable}</span>
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={retryChangelog}
                    className="tb-focus-ring inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100/70 transition-colors cursor-pointer"
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                    <span>{copy.retryAction}</span>
                  </button>
                  {activeReleaseUrl && (
                    <a
                      href={activeReleaseUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={copy.releaseNotesLinkAriaLabel.replace(
                        "{version}",
                        activeVersion,
                      )}
                      className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-semibold text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
                    >
                      <span>{copy.releaseNotesLink}</span>
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
            </StatusBanner>
          )}

          {changelogStatus !== "loading" && changelogStatus !== "error" && activeChangelogHtml && (
            <div
              className="prose prose-slate max-w-none text-sm text-[var(--tb-ink)] leading-relaxed [&_h2]:text-base [&_h2]:font-bold [&_h2]:mt-4 [&_h2]:mb-2 [&_h2:first-child]:mt-0 [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1.5 [&_p]:mb-3 [&_p:last-child]:mb-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-3 [&_li]:mb-1 [&_code]:font-mono [&_code]:text-xs [&_code]:bg-[var(--tb-soft)] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_pre]:bg-[#1f1b2e] [&_pre]:text-[#f8f7fc] [&_pre]:p-3 [&_pre]:rounded-xl [&_pre]:overflow-x-auto [&_pre]:my-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_blockquote]:border-l-4 [&_blockquote]:border-[var(--tb-violet)] [&_blockquote]:pl-3 [&_blockquote]:italic [&_blockquote]:text-[var(--tb-muted)]"
              dangerouslySetInnerHTML={{ __html: activeChangelogHtml }}
            />
          )}

          {changelogStatus !== "loading" && changelogStatus !== "error" && !activeChangelogHtml && (
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--tb-muted)]">
              <span>{copy.changelogEmpty}</span>
              {activeReleaseUrl && (
                <a
                  href={activeReleaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={copy.releaseNotesLinkAriaLabel.replace("{version}", activeVersion)}
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3.5 py-1.5 text-xs font-semibold text-[var(--tb-violet)] hover:border-[var(--tb-violet)] hover:bg-[var(--tb-soft)] transition-colors"
                >
                  <span>{copy.releaseNotesLink}</span>
                  <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              )}
            </div>
          )}
        </section>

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
                href={`/?author=${encodeURIComponent(plugin.author)}`}
                className="text-[var(--tb-violet)] font-medium hover:text-[var(--tb-deep)] hover:underline transition-colors"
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
        </dl>

        {activePermissions.length > 0 && (
          <section
            id="plugin-permissions-section"
            className="mb-10 scroll-mt-24"
            aria-label={copy.permissionsLabel}
          >
            <button
              ref={permissionsToggleRef}
              type="button"
              aria-expanded={permissionsOpen}
              aria-controls="plugin-declared-permissions"
              onClick={() => setPermissionsOpenOverride(!permissionsOpen)}
              className={`w-full flex items-start sm:items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/40 cursor-pointer ${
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
              className="w-full flex items-center justify-between gap-3 rounded-xl border border-[var(--tb-border)] bg-white px-4 py-3 text-left hover:border-[var(--tb-violet)]/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/40 cursor-pointer"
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
                      const rowReleaseUrl = resolveSafeReleaseUrl(release.releaseUrl);
                      const isChangelogExpanded = expandedChangelogVersions.has(release.version);
                      const rowPanelId = `plugin-history-changelog-${release.version.replace(/[^A-Za-z0-9_-]/g, "-")}`;
                      const rowChangelogState = isChangelogExpanded
                        ? historyChangelogs.getEntry(release.version)
                        : null;
                      const rowChangelogContent = rowChangelogState
                        ? selectLocalizedReadme(rowChangelogState.changelogs, catalogLocale).content
                        : "";
                      const rowGitRef = deriveGitRefFromReleaseUrl(
                        plugin.repository,
                        release.releaseUrl,
                        release.sourceRevision,
                      );
                      const rowChangelogHtml = rowChangelogContent
                        ? renderSafeReadmeMarkdown(rowChangelogContent, plugin.repository, {
                            gitRef: rowGitRef,
                            idPrefix: `changelog-row-${release.version.replace(/[^A-Za-z0-9_-]/g, "-")}-`,
                          })
                        : "";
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
                                  onClick={() => toggleHistoryRowChangelog(release.version)}
                                  aria-expanded={isChangelogExpanded}
                                  aria-controls={isChangelogExpanded ? rowPanelId : undefined}
                                  className="tb-focus-ring inline-flex items-center gap-1 rounded-md border border-[var(--tb-border)] bg-white px-2 py-1 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
                                >
                                  <FileText size={12} aria-hidden="true" />
                                  <span>
                                    {isChangelogExpanded ? copy.hideChangelog : copy.showChangelog}
                                  </span>
                                </button>
                                {rowReleaseUrl && (
                                  <a
                                    href={rowReleaseUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    aria-label={copy.releaseNotesLinkAriaLabel.replace(
                                      "{version}",
                                      release.version,
                                    )}
                                    className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline transition-colors"
                                  >
                                    <span>{copy.releaseNotesLink}</span>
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
                                {release.runtime === "python" || /\.zip$/i.test(release.fileName)
                                  ? copy.downloadZip
                                  : copy.downloadJar}
                              </a>
                            </td>
                          </tr>
                          {isChangelogExpanded && (
                            <tr
                              id={rowPanelId}
                              className="border-b border-[var(--tb-border)]/60 bg-[var(--tb-paper)]/70"
                            >
                              <td colSpan={7} className="px-5 py-3.5 text-xs text-[var(--tb-ink)]">
                                {rowChangelogState?.status === "loading" ||
                                rowChangelogState?.status === "idle" ? (
                                  <span className="inline-flex items-center gap-1.5 text-[var(--tb-muted)]">
                                    <Loader2
                                      size={13}
                                      className="animate-spin text-[var(--tb-violet)]"
                                      aria-hidden="true"
                                    />
                                    <span>{copy.changelogLoading}</span>
                                  </span>
                                ) : rowChangelogState?.status === "error" ? (
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-amber-900">
                                    <span>{copy.changelogUnavailable}</span>
                                    <div className="flex items-center gap-2.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          historyChangelogs.retryVersion(release.version)
                                        }
                                        className="tb-focus-ring inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-950 hover:bg-amber-50 cursor-pointer"
                                      >
                                        <RotateCcw size={12} aria-hidden="true" />
                                        <span>{copy.retryAction}</span>
                                      </button>
                                      {rowReleaseUrl && (
                                        <a
                                          href={rowReleaseUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          aria-label={copy.releaseNotesLinkAriaLabel.replace(
                                            "{version}",
                                            release.version,
                                          )}
                                          className="tb-focus-ring inline-flex items-center gap-1 font-semibold text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline"
                                        >
                                          <span>{copy.releaseNotesLink}</span>
                                          <ArrowUpRight size={12} aria-hidden="true" />
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                ) : rowChangelogHtml ? (
                                  <div
                                    className="max-w-none leading-relaxed text-[var(--tb-ink)] [&_h2]:text-sm [&_h2]:font-bold [&_h2]:mt-2 [&_h2]:mb-1 [&_h3]:text-xs [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:mb-1.5 [&_p:last-child]:mb-0 [&_code]:font-mono [&_code]:text-[11px] [&_code]:bg-[var(--tb-soft)] [&_code]:px-1 [&_code]:rounded"
                                    dangerouslySetInnerHTML={{ __html: rowChangelogHtml }}
                                  />
                                ) : (
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--tb-muted)]">
                                    <span>{copy.changelogEmpty}</span>
                                    {rowReleaseUrl && (
                                      <a
                                        href={rowReleaseUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        aria-label={copy.releaseNotesLinkAriaLabel.replace(
                                          "{version}",
                                          release.version,
                                        )}
                                        className="tb-focus-ring inline-flex items-center gap-1 font-semibold text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline"
                                      >
                                        <span>{copy.releaseNotesLink}</span>
                                        <ArrowUpRight size={12} aria-hidden="true" />
                                      </a>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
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
      </div>
    </div>
  );
}
