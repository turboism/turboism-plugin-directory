"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Eye,
  EyeOff,
  FolderGit2,
  GitPullRequest,
  Loader2,
  LogIn,
  Package,
  Pencil,
  PlusCircle,
  RefreshCw,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { trustBadgeClassName } from "@/components/directory-browser";
import { useLanguage } from "@/components/language-provider";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusBanner } from "@/components/ui/status-banner";
import { resolvePluginPublicRoutePath } from "@/lib/submissions/slug-namespace.mjs";
import {
  AUTH_CHANGED_EVENT,
  type AuthSessionState,
  type AuthorCatalogedPlugin,
  type AuthorSubmissionPrItem,
  type PluginMetadataUpdateResponse,
  type PluginVisibilityUpdateResponse,
  type PreflightIssue,
  type SubmissionApiErrorPayload,
  type SubmissionsMineResponse,
  buildGitHubLoginHref,
  extractRepoFullName,
  fetchAuthSession,
  resolveSubmissionErrorMessage,
} from "@/lib/auth/client";
import { withBasePath } from "@/lib/base-path.mjs";
import type { PluginTrust } from "@/lib/directory";

const PR_VERSION_PATTERN = /\bv([0-9]+\.[0-9]+\.[0-9]+)\b/;
const DIRECTORY_HOSTED_REPO_LOWER = "turboism/turboism-plugin-directory";
const EDITABLE_PLUGIN_CATEGORIES = [
  "modeling",
  "workflow",
  "appearance",
  "analysis",
  "performance",
  "integration",
  "system",
  "development",
] as const;
const SUMMARY_EDIT_LOCALES = ["zh", "en", "ja", "ko"] as const;
type SummaryEditLocale = (typeof SUMMARY_EDIT_LOCALES)[number];
const TAG_SPLIT_PATTERN = /[,，\s]+/;
const MAX_AUTHOR_LENGTH = 120;
const MAX_SUMMARY_LENGTH = 500;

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

/**
 * Publisher Console (/dashboard) displaying submission PR history on the left
 * and published plugins with marketplace visibility controls on the right.
 */
export function PublisherDashboard() {
  const { copy } = useLanguage();
  const router = useRouter();
  const [session, setSession] = useState<AuthSessionState | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [data, setData] = useState<SubmissionsMineResponse | null>(null);
  const [loadingMine, setLoadingMine] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [togglingPluginId, setTogglingPluginId] = useState<string | null>(null);
  const [visibilityNotice, setVisibilityNotice] = useState<VisibilityNoticeState | null>(null);
  const [confirmHidePlugin, setConfirmHidePlugin] = useState<AuthorCatalogedPlugin | null>(null);
  const [editingPlugin, setEditingPlugin] = useState<AuthorCatalogedPlugin | null>(null);
  const [editAuthor, setEditAuthor] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editTagsInput, setEditTagsInput] = useState("");
  const [editHomepageUrl, setEditHomepageUrl] = useState("");
  const [editSupportUrl, setEditSupportUrl] = useState("");
  const [editSummaries, setEditSummaries] = useState<Record<SummaryEditLocale, string>>({
    zh: "",
    en: "",
    ja: "",
    ko: "",
  });
  const [savingMetadata, setSavingMetadata] = useState(false);
  const [editError, setEditError] = useState<{
    message: string;
    issues: PreflightIssue[];
  } | null>(null);
  const hideTriggerRef = useRef<HTMLButtonElement | null>(null);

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
                copy,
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
          setError(copy.submissionErrors.unknown);
        }
      } finally {
        if (!signal?.aborted) {
          setLoadingMine(false);
        }
      }
    },
    [copy],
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
            resolveSubmissionErrorMessage(copy, errPayload.error?.code, errPayload.error?.message),
          );
          return;
        }
        const payload = (await response.json()) as PluginVisibilityUpdateResponse;
        setData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            catalogedPlugins: prev.catalogedPlugins.map((entry) =>
              entry.pluginId === plugin.pluginId ? { ...entry, hidden: payload.hidden } : entry,
            ),
          };
        });
        const baseMessage = payload.hidden
          ? copy.dashboard.visibilityUpdatedHiddenNotice
          : copy.dashboard.visibilityUpdatedVisibleNotice;
        const message = payload.simulated
          ? `${baseMessage} ${copy.dashboard.visibilitySimulatedSuffix}`
          : baseMessage;
        setVisibilityNotice({
          message,
          undoPlugin: payload.hidden ? { ...plugin, hidden: true } : undefined,
        });
        router.refresh();
      } catch {
        setError(copy.submissionErrors.unknown);
      } finally {
        setTogglingPluginId(null);
        setConfirmHidePlugin(null);
      }
    },
    [copy, router],
  );

  const openEditModal = useCallback((plugin: AuthorCatalogedPlugin) => {
    setEditingPlugin(plugin);
    setEditAuthor(plugin.author ?? "");
    setEditCategory(plugin.category ?? "");
    setEditTagsInput((plugin.tags ?? []).join(", "));
    setEditHomepageUrl(plugin.repository ?? "");
    setEditSupportUrl(plugin.support ?? "");
    setEditSummaries({
      zh: plugin.localizations?.["zh-Hans"]?.summary ?? "",
      en: plugin.summary ?? "",
      ja: plugin.localizations?.ja?.summary ?? "",
      ko: plugin.localizations?.ko?.summary ?? "",
    });
    setEditError(null);
  }, []);

  const handleSaveMetadata = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (!editingPlugin) return;
      setSavingMetadata(true);
      setEditError(null);
      setVisibilityNotice(null);

      const parsedTags = editTagsInput
        .split(TAG_SPLIT_PATTERN)
        .map((token) => token.trim().toLowerCase())
        .filter(Boolean);

      try {
        const response = await fetch(withBasePath("/api/submissions/metadata"), {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pluginId: editingPlugin.pluginId,
            author: editAuthor.trim(),
            category: editCategory,
            tags: parsedTags,
            homepageUrl: editHomepageUrl.trim(),
            supportUrl: editSupportUrl.trim(),
            summaryOverrides: {
              en: editSummaries.en,
              zh: editSummaries.zh,
              ja: editSummaries.ja,
              ko: editSummaries.ko,
            },
          }),
        });
        if (!response.ok) {
          const errPayload = (await response.json().catch(() => ({}))) as SubmissionApiErrorPayload;
          setEditError({
            message: resolveSubmissionErrorMessage(
              copy,
              errPayload.error?.code,
              errPayload.error?.message,
            ),
            issues: Array.isArray(errPayload.error?.details?.issues)
              ? errPayload.error.details.issues
              : [],
          });
          return;
        }
        const payload = (await response.json()) as PluginMetadataUpdateResponse;
        setData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            catalogedPlugins: prev.catalogedPlugins.map((entry) =>
              entry.pluginId === editingPlugin.pluginId
                ? {
                    ...entry,
                    author: payload.metadata.author,
                    repository: payload.metadata.repository,
                    support: payload.metadata.support,
                    summary: payload.metadata.summary,
                    category: payload.metadata.category,
                    tags: payload.metadata.tags,
                    localizations: payload.metadata.localizations,
                  }
                : entry,
            ),
          };
        });
        const baseMessage = payload.changed
          ? copy.dashboard.editMetadataSuccessNotice
          : copy.dashboard.editMetadataNoChangeNotice;
        setVisibilityNotice({
          message: payload.simulated
            ? `${baseMessage} ${copy.dashboard.editMetadataSimulatedSuffix}`
            : baseMessage,
        });
        setEditingPlugin(null);
        router.refresh();
      } catch {
        setEditError({ message: copy.submissionErrors.unknown, issues: [] });
      } finally {
        setSavingMetadata(false);
      }
    },
    [
      copy,
      editAuthor,
      editCategory,
      editHomepageUrl,
      editSummaries,
      editSupportUrl,
      editTagsInput,
      editingPlugin,
      router,
    ],
  );

  useEffect(() => {
    const controller = new AbortController();
    const syncSession = (signal?: AbortSignal) => {
      void fetchAuthSession(signal)
        .then((next) => {
          if (!signal?.aborted) {
            setSession(next);
          }
        })
        .catch(() => {
          if (!signal?.aborted) {
            setSession(null);
          }
        })
        .finally(() => {
          if (!signal?.aborted) {
            setSessionLoading(false);
          }
        });
    };

    syncSession(controller.signal);

    const handleRefresh = () => {
      syncSession();
    };
    window.addEventListener(AUTH_CHANGED_EVENT, handleRefresh);
    window.addEventListener("pageshow", handleRefresh);
    return () => {
      controller.abort();
      window.removeEventListener(AUTH_CHANGED_EVENT, handleRefresh);
      window.removeEventListener("pageshow", handleRefresh);
    };
  }, []);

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
  const isConfirmingHide =
    confirmHidePlugin !== null && togglingPluginId === confirmHidePlugin.pluginId;

  const loginHref = buildGitHubLoginHref("/dashboard");
  const devMockHref = buildGitHubLoginHref("/dashboard", { mock: true });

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
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-[var(--tb-ink)] mb-2">
            {copy.dashboard.pageTitle}
          </h1>
          <p className="text-base text-[var(--tb-muted)] max-w-2xl leading-relaxed">
            {copy.dashboard.pageSubtitle}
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
              {copy.dashboard.refreshButton}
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

      {sessionLoading ? (
        <StatusBanner
          tone="loading"
          layout="custom"
          className="rounded-2xl border border-[var(--tb-border)] bg-white p-8 flex items-center gap-3 text-sm text-[var(--tb-muted)]"
        >
          <Loader2 size={18} className="animate-spin text-[var(--tb-violet)]" />
          {copy.auth.loadingSession}
        </StatusBanner>
      ) : !session?.authenticated ? (
        <div className="rounded-2xl border border-[var(--tb-border)] bg-white p-6 md:p-8 shadow-sm space-y-6 max-w-3xl">
          <div>
            <h2 className="text-xl font-bold text-[var(--tb-ink)] mb-2">
              {copy.dashboard.loginRequiredTitle}
            </h2>
            <p className="text-sm text-[var(--tb-muted)] max-w-2xl leading-relaxed">
              {copy.dashboard.loginRequiredBody}
            </p>
          </div>

          {!session?.capabilities.oauthConfigured && !session?.capabilities.devMockEnabled ? (
            <StatusBanner tone="warning">{copy.auth.oauthUnavailable}</StatusBanner>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={loginHref}
                className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-6 py-3 text-sm font-medium text-white shadow-sm hover:bg-[var(--tb-deep)] transition-colors"
              >
                <LogIn size={16} />
                {copy.auth.signInWithGitHub}
              </a>

              {session?.capabilities.devMockEnabled && (
                <a
                  href={devMockHref}
                  className="inline-flex items-center gap-2 rounded-full border border-amber-400 bg-amber-50 px-5 py-3 text-sm font-medium text-amber-950 hover:bg-amber-100 transition-colors"
                >
                  <Sparkles size={16} className="text-amber-700" />
                  <span>{copy.auth.devPreviewSignIn}</span>
                  <span className="rounded bg-amber-200 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase">
                    {copy.auth.devPreviewBadge}
                  </span>
                </a>
              )}
            </div>
          )}
        </div>
      ) : !activeData && !error ? (
        <StatusBanner
          tone="loading"
          layout="custom"
          className="rounded-2xl border border-[var(--tb-border)] bg-white p-8 flex items-center gap-3 text-sm text-[var(--tb-muted)]"
        >
          <Loader2 size={18} className="animate-spin text-[var(--tb-violet)]" />
          {copy.dashboard.loadingDashboard}
        </StatusBanner>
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
              dismissLabel={copy.auth.closeModal}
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
                    onClick={() => void handleToggleVisibility(visibilityNotice.undoPlugin!, false)}
                    disabled={togglingPluginId !== null}
                    className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-emerald-400 bg-white px-3 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                  >
                    {togglingPluginId === visibilityNotice.undoPlugin.pluginId ? (
                      <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Undo2 size={12} aria-hidden="true" />
                    )}
                    {copy.dashboard.visibilityUndoButton}
                  </button>
                )}
              </div>
            </StatusBanner>
          )}

          {activeData && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left column: Submission History */}
              <section className="lg:col-span-5 rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-sm space-y-5">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--tb-border)]">
                  <div className="flex items-center gap-2">
                    <GitPullRequest size={18} className="text-[var(--tb-violet)]" />
                    <h2 className="text-lg font-bold text-[var(--tb-ink)]">
                      {copy.dashboard.prsSectionTitle}
                    </h2>
                  </div>
                  <span className="inline-flex items-center rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-2.5 py-0.5 font-mono text-xs font-semibold text-[var(--tb-muted)]">
                    {submissions.length}
                  </span>
                </div>

                {activeData && !activeData.prIntegrationConfigured && (
                  <StatusBanner tone="warning" className="text-xs leading-relaxed text-amber-950">
                    {copy.dashboard.prIntegrationNotice}
                  </StatusBanner>
                )}

                {activeData && submissions.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[var(--tb-border)] bg-[var(--tb-paper)] px-5 py-8 text-center text-sm text-[var(--tb-muted)]">
                    {copy.dashboard.noPrsYet}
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
                                {copy.dashboard.prStatusLabels[statusKey] ?? item.state}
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
                              {copy.dashboard.openPrOnGitHub}
                              <ArrowUpRight size={13} />
                            </a>
                          </div>

                          <p className="text-sm font-semibold text-[var(--tb-ink)] leading-snug break-words">
                            {item.title}
                          </p>

                          <p className="text-xs text-[var(--tb-muted)] font-mono">
                            {copy.dashboard.prUpdatedLabel}: {item.updatedAt.slice(0, 10)}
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
                      {copy.dashboard.claimedSectionTitle}
                    </h2>
                  </div>
                  <span className="inline-flex items-center rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-2.5 py-0.5 font-mono text-xs font-semibold text-[var(--tb-muted)]">
                    {catalogedPlugins.length}
                  </span>
                </div>

                {activeData && catalogedPlugins.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--tb-border)] bg-[var(--tb-paper)] p-8 text-center space-y-4">
                    <p className="text-sm text-[var(--tb-muted)]">
                      {copy.dashboard.noClaimedPlugins}
                    </p>
                    <Link
                      href="/submit"
                      className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-5 py-2.5 text-sm font-medium text-white hover:bg-[var(--tb-deep)] transition-colors"
                    >
                      <PlusCircle size={15} />
                      {copy.dashboard.submitFirstPluginButton}
                    </Link>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {catalogedPlugins.map((plugin) => {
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

                      return (
                        <article
                          key={plugin.pluginId}
                          className={`flex flex-col md:flex-row md:items-center md:justify-between gap-4 rounded-2xl border p-4 sm:p-5 transition-colors ${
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
                                  {copy.dashboard.directHostedBadge}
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
                                  ? copy.dashboard.visibilityHiddenBadge
                                  : copy.dashboard.visibilityVisibleBadge}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--tb-muted)]">
                              <span className="font-mono break-all">{plugin.pluginId}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {copy.dashboard.releasesCountLabel}: {plugin.releasesCount}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {copy.dashboard.claimedAtLabel}: {plugin.claimedAt.slice(0, 10)}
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

                            {isHidden && (
                              <p className="text-xs text-amber-900 bg-amber-100/60 border border-amber-200 rounded-lg px-3 py-1.5">
                                {copy.dashboard.visibilityHiddenHint}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0 pt-3 md:pt-0 border-t md:border-t-0 border-[var(--tb-border)]">
                            <Link
                              href={submitHref}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--tb-violet)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--tb-deep)] transition-colors whitespace-nowrap"
                            >
                              <PlusCircle size={13} />
                              {copy.dashboard.submitNewReleaseButton}
                            </Link>
                            <button
                              type="button"
                              onClick={() => openEditModal(plugin)}
                              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Pencil size={13} />
                              {copy.dashboard.editMetadataButton}
                            </button>
                            {!isHidden && (
                              <Link
                                href={resolvePluginPublicRoutePath(
                                  { slug: plugin.slug, trust: plugin.trust },
                                  data?.user?.login,
                                )}
                                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors whitespace-nowrap"
                              >
                                {copy.dashboard.viewListingButton}
                              </Link>
                            )}
                            <button
                              type="button"
                              onClick={(event) => {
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
                                ? copy.dashboard.visibilityUpdatingLabel
                                : isHidden
                                  ? copy.dashboard.visibilityShowButton
                                  : copy.dashboard.visibilityHideButton}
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
                {copy.dashboard.hideConfirmTitle}
              </DialogTitle>
              <DialogDescription className="text-sm text-[var(--tb-muted)] leading-relaxed">
                {copy.dashboard.hideConfirmDescription}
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
                <span>{copy.submit.pluginIdLabel}: </span>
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
              {copy.dashboard.hideConfirmCancelButton}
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
                ? copy.dashboard.visibilityUpdatingLabel
                : copy.dashboard.hideConfirmConfirmButton}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editingPlugin !== null}
        onOpenChange={(open) => {
          if (!open && !savingMetadata) {
            setEditingPlugin(null);
            setEditError(null);
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto p-6">
          <div className="flex items-start justify-between gap-4 mb-4">
            <DialogHeader>
              <DialogTitle className="text-lg font-bold text-[var(--tb-ink)]">
                {copy.dashboard.editMetadataTitle}
                {editingPlugin ? ` · ${editingPlugin.name}` : ""}
              </DialogTitle>
              <DialogDescription className="text-xs text-[var(--tb-muted)]">
                {copy.dashboard.editMetadataSubtitle}
              </DialogDescription>
            </DialogHeader>
            <DialogClose
              aria-label={copy.auth.closeModal}
              disabled={savingMetadata}
              className="rounded-lg p-1.5 text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)] transition-colors cursor-pointer disabled:opacity-50"
            >
              <X size={16} />
            </DialogClose>
          </div>

          <form onSubmit={(event) => void handleSaveMetadata(event)} className="space-y-4">
            {editError && (
              <StatusBanner tone="error" className="p-3.5 space-y-1.5 text-xs">
                <p className="font-semibold text-rose-900">{editError.message}</p>
                {editError.issues.length > 0 && (
                  <ul className="ml-4 list-disc space-y-0.5 font-mono text-rose-800">
                    {editError.issues.map((issue, idx) => (
                      <li key={`${issue.path}-${idx}`}>
                        <span className="font-semibold">{issue.path}</span>: {issue.message}
                      </li>
                    ))}
                  </ul>
                )}
              </StatusBanner>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[var(--tb-ink)]">
                  {copy.submit.authorOverrideLabel}
                </span>
                <input
                  type="text"
                  required
                  maxLength={MAX_AUTHOR_LENGTH}
                  value={editAuthor}
                  onChange={(event) => setEditAuthor(event.target.value)}
                  placeholder={copy.submit.authorOverridePlaceholder}
                  className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-2 text-sm text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[var(--tb-ink)]">
                  {copy.submit.categorySelectLabel}
                </span>
                <select
                  required
                  value={editCategory}
                  onChange={(event) => setEditCategory(event.target.value)}
                  className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-2 text-sm text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
                >
                  {EDITABLE_PLUGIN_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {copy.categoryNames[cat] ?? cat} ({cat})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5 md:col-span-2">
                <span className="text-xs font-medium text-[var(--tb-ink)]">
                  {copy.submit.tagsInputLabel}
                </span>
                <input
                  type="text"
                  value={editTagsInput}
                  onChange={(event) => setEditTagsInput(event.target.value)}
                  placeholder={copy.submit.tagsInputPlaceholder}
                  className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-2 text-sm font-mono text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[var(--tb-ink)]">
                  {copy.submit.homepageUrlLabel}
                </span>
                <input
                  type="url"
                  required
                  value={editHomepageUrl}
                  onChange={(event) => setEditHomepageUrl(event.target.value)}
                  placeholder={copy.submit.homepageUrlPlaceholder}
                  className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-2 text-sm font-mono text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-[var(--tb-ink)]">
                  {copy.submit.supportUrlLabel}
                </span>
                <input
                  type="url"
                  required
                  value={editSupportUrl}
                  onChange={(event) => setEditSupportUrl(event.target.value)}
                  placeholder="https://..."
                  className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-2 text-sm font-mono text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
                />
              </label>
            </div>

            <div className="space-y-2.5">
              <span className="block text-xs font-medium text-[var(--tb-ink)]">
                {copy.submit.summaryOverridesLabel}
              </span>
              <div className="space-y-2.5">
                {SUMMARY_EDIT_LOCALES.map((loc) => (
                  <label key={loc} className="flex items-center gap-3">
                    <span className="w-16 shrink-0 text-xs font-medium text-[var(--tb-ink)]">
                      {copy.submit.summaryLocaleLabels[loc]}
                    </span>
                    <input
                      type="text"
                      required={loc === "en"}
                      maxLength={MAX_SUMMARY_LENGTH}
                      value={editSummaries[loc]}
                      onChange={(event) =>
                        setEditSummaries((prev) => ({
                          ...prev,
                          [loc]: event.target.value,
                        }))
                      }
                      placeholder={copy.submit.summaryLocalePlaceholders[loc]}
                      className="tb-focus-ring flex-1 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-2 text-sm text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
                    />
                  </label>
                ))}
              </div>
            </div>

            <DialogFooter className="pt-4 border-t border-[var(--tb-border)]">
              <button
                type="button"
                disabled={savingMetadata}
                onClick={() => {
                  setEditingPlugin(null);
                  setEditError(null);
                }}
                className="inline-flex items-center justify-center rounded-full border border-[var(--tb-border)] bg-white px-4 py-2 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-50"
              >
                {copy.dashboard.editMetadataCancelButton}
              </button>
              <button
                type="submit"
                disabled={savingMetadata}
                className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--tb-violet)] px-5 py-2 text-xs font-medium text-white hover:bg-[var(--tb-deep)] transition-colors cursor-pointer disabled:opacity-50"
              >
                {savingMetadata && <Loader2 size={13} className="animate-spin" />}
                {savingMetadata
                  ? copy.dashboard.editMetadataSavingLabel
                  : copy.dashboard.editMetadataSaveButton}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
