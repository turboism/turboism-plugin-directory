"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpDown,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  Heart,
  Loader2,
  PlusCircle,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  DependencyPluginTarget,
  DirectoryListingEntry,
  DirectorySortOption,
  PluginEntry,
  PluginRuntime,
  PluginTrust,
} from "@/lib/directory";
import {
  type PluginMetricCounts,
  fetchPluginMetrics,
  formatMetricCount,
  togglePluginLikeRequest,
  trackPluginDownload,
} from "@/lib/metrics/client";
import {
  DIRECTORY_SORT_OPTIONS,
  collectAvailableCubismVersions,
  collectCategoryCounts,
  collectTagCounts,
  comparePluginReleases,
  filterPlugins,
  formatFrameworkRequirement,
  formatPluginVersionLabel,
  frameworkFloorOf,
  resolveExternalPluginLink,
  resolveLocalizedPlugin,
  sortPlugins,
} from "@/lib/directory-view.mjs";
import { useLanguage } from "@/components/language-provider";
import { ScrollRegion } from "@/components/scroll-region";
import { IconButton } from "@/components/ui/icon-button";
import { LiveRegion } from "@/components/ui/live-region";
import { StatusBanner } from "@/components/ui/status-banner";
import { useVersionedReadme } from "@/components/use-versioned-readme";
import {
  deriveGitRefFromReleaseUrl,
  renderSafeReadmeMarkdown,
  selectLocalizedReadme,
} from "@/lib/readme-renderer";
import { PLUGIN_CARD_MAX_TILT_DEG, applyTiltVariables, resetTiltVariables } from "@/lib/tilt-3d";

const REPORT_URL =
  "https://github.com/turboism/turboism-plugin-directory/issues/new?template=directory-report.md";
const TURBOISM_DOCS_URL = "https://turboism.dev/docs";
const BUILD_PLUGIN_DOCS_PATH = "build-a-plugin/overview";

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

function normalizeTrustParam(rawTrust: string | null): PluginTrust | null {
  if (rawTrust === "official" || rawTrust === "reviewed-third-party") {
    return rawTrust;
  }
  return null;
}

const RE_HOST_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const RE_STRICT_SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

function normalizeRuntimeParam(rawRuntime: string | null): PluginRuntime | null {
  if (rawRuntime === "java" || rawRuntime === "python") {
    return rawRuntime;
  }
  return null;
}

function normalizeSortParam(rawSort: string | null): DirectorySortOption {
  if (rawSort && (DIRECTORY_SORT_OPTIONS as readonly string[]).includes(rawSort)) {
    return rawSort as DirectorySortOption;
  }
  return "published-desc";
}

function normalizeCubismVersionParam(rawVersion: string | null): string | null {
  if (!rawVersion) return null;
  const trimmed = rawVersion.trim();
  return RE_HOST_VERSION.test(trimmed) ? trimmed : null;
}

function normalizeTurboismApiParam(rawVersion: string | null): string | null {
  if (!rawVersion) return null;
  const trimmed = rawVersion.trim();
  return RE_STRICT_SEMVER.test(trimmed) ? trimmed : null;
}

export function runtimeBadgeClassName(runtime: PluginRuntime): string {
  if (runtime === "python") {
    return "border-sky-300 bg-sky-50 text-sky-900";
  }
  return "border-slate-200 bg-slate-50 text-slate-700";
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

export function trustBadgeClassName(trust: PluginTrust): string {
  if (trust === "official") {
    return "border-[var(--tb-border)] bg-[var(--tb-soft)] text-[var(--tb-violet)]";
  }
  return "border-amber-300 bg-amber-50 text-amber-900";
}

export type FrameworkChannelHeads = Record<string, string>;

export function DirectoryBrowser({
  plugins = [],
  frameworkChannels = {},
  initialMetrics = {},
}: {
  plugins?: DirectoryListingEntry[];
  frameworkChannels?: FrameworkChannelHeads;
  initialMetrics?: Record<string, PluginMetricCounts>;
}) {
  const { copy, catalogLocale, language } = useLanguage();
  const searchParams = useSearchParams();
  const [metricsById, setMetricsById] =
    useState<Record<string, PluginMetricCounts>>(initialMetrics);
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [togglingLikeId, setTogglingLikeId] = useState<string | null>(null);
  const [likeErrorById, setLikeErrorById] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const controller = new AbortController();
    void fetchPluginMetrics(controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        setMetricsById((prev) => ({ ...prev, ...payload.metrics }));
        setLikedIds(new Set(payload.likedIds));
      })
      .catch(() => {
        // Keep SSR metrics when client refresh fails.
      });
    return () => controller.abort();
  }, []);

  const handleTrackDownload = useCallback((pluginId: string) => {
    setMetricsById((prev) => {
      const current = prev[pluginId] ?? { downloads: 0, likes: 0 };
      return {
        ...prev,
        [pluginId]: { ...current, downloads: current.downloads + 1 },
      };
    });
    void trackPluginDownload(pluginId).then((updated) => {
      if (!updated) return;
      setMetricsById((prev) => ({ ...prev, [pluginId]: updated }));
    });
  }, []);

  const handleDismissLikeError = useCallback((pluginId: string) => {
    setLikeErrorById((prev) => {
      if (!prev[pluginId]) return prev;
      const next = { ...prev };
      delete next[pluginId];
      return next;
    });
  }, []);

  const handleToggleLike = useCallback(
    async (pluginId: string) => {
      if (togglingLikeId === pluginId) return;
      setTogglingLikeId(pluginId);
      setLikeErrorById((prev) => {
        if (!prev[pluginId]) return prev;
        const next = { ...prev };
        delete next[pluginId];
        return next;
      });
      const wasLiked = likedIds.has(pluginId);
      const previousMetric = metricsById[pluginId] ?? { downloads: 0, likes: 0 };
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (wasLiked) next.delete(pluginId);
        else next.add(pluginId);
        return next;
      });
      setMetricsById((prev) => {
        const current = prev[pluginId] ?? previousMetric;
        return {
          ...prev,
          [pluginId]: {
            ...current,
            likes: Math.max(0, current.likes + (wasLiked ? -1 : 1)),
          },
        };
      });
      try {
        const updated = await togglePluginLikeRequest(pluginId);
        if (updated) {
          setLikedIds((prev) => {
            const next = new Set(prev);
            if (updated.liked) next.add(pluginId);
            else next.delete(pluginId);
            return next;
          });
          setMetricsById((prev) => ({
            ...prev,
            [pluginId]: { downloads: updated.downloads, likes: updated.likes },
          }));
        } else {
          setLikedIds((prev) => {
            const next = new Set(prev);
            if (wasLiked) next.add(pluginId);
            else next.delete(pluginId);
            return next;
          });
          setMetricsById((prev) => {
            const current = prev[pluginId] ?? previousMetric;
            return {
              ...prev,
              [pluginId]: {
                ...current,
                likes: previousMetric.likes,
              },
            };
          });
          setLikeErrorById((prev) => ({ ...prev, [pluginId]: true }));
        }
      } finally {
        setTogglingLikeId(null);
      }
    },
    [likedIds, metricsById, togglingLikeId],
  );

  const authorParam = searchParams.get("author") || null;
  const licenseParam = searchParams.get("license") || null;
  const categoryParam = searchParams.get("category") || null;
  const tagParam = searchParams.get("tag") || null;
  const trustParam = normalizeTrustParam(searchParams.get("trust"));
  const runtimeParam = normalizeRuntimeParam(searchParams.get("runtime"));
  const cubismVersionParam = normalizeCubismVersionParam(searchParams.get("cubismVersion"));
  const turboismApiParam = normalizeTurboismApiParam(searchParams.get("turboismApi"));
  const sortParam = normalizeSortParam(searchParams.get("sort"));
  const qParam = searchParams.get("q") || "";

  const [query, setQuery] = useState(qParam);
  const [turboismApiInput, setTurboismApiInput] = useState(turboismApiParam ?? "");
  const [filterOpen, setFilterOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState("");
  const filterAnchorRef = useRef<HTMLDivElement | null>(null);
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null);
  const prevQParamRef = useRef(qParam);
  const prevTurboismApiParamRef = useRef(turboismApiParam ?? "");
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (qParam !== prevQParamRef.current) {
      prevQParamRef.current = qParam;
      setQuery(qParam);
    }
  }, [qParam]);

  useEffect(() => {
    const nextApi = turboismApiParam ?? "";
    if (nextApi !== prevTurboismApiParamRef.current) {
      prevTurboismApiParamRef.current = nextApi;
      setTurboismApiInput(nextApi);
    }
  }, [turboismApiParam]);

  const replaceQueryInUrl = useCallback((nextTrimmed: string) => {
    const params = new URLSearchParams(window.location.search);
    const current = (params.get("q") || "").trim();
    if (current === nextTrimmed) return;
    if (nextTrimmed) {
      params.set("q", nextTrimmed);
    } else {
      params.delete("q");
    }
    prevQParamRef.current = nextTrimmed;
    const qs = params.toString();
    const pathname = window.location.pathname;
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      replaceQueryInUrl(trimmed);
    }, 200);
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [query, replaceQueryInUrl]);

  useEffect(() => {
    if (!filterOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setFilterOpen(false);
        filterTriggerRef.current?.focus();
      }
    };
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (filterAnchorRef.current && !filterAnchorRef.current.contains(target)) {
        setFilterOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [filterOpen]);

  const pushQueryParams = (params: URLSearchParams) => {
    const qs = params.toString();
    const pathname = window.location.pathname;
    window.history.pushState(null, "", qs ? `${pathname}?${qs}` : pathname);
  };

  const updateParam = (key: string, value: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    const trimmed = query.trim();
    if (trimmed) {
      params.set("q", trimmed);
    } else {
      params.delete("q");
    }
    if (value) {
      params.set(key, value);
    } else {
      params.delete(key);
    }
    prevQParamRef.current = params.get("q") || "";
    pushQueryParams(params);
  };

  const clearSearchQuery = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setQuery("");
    replaceQueryInUrl("");
  }, [replaceQueryInUrl]);

  const clearAllFilters = () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    prevQParamRef.current = "";
    prevTurboismApiParamRef.current = "";
    setQuery("");
    setTurboismApiInput("");
    setTagSearch("");
    const nextParams = new URLSearchParams();
    if (sortParam !== "published-desc") {
      nextParams.set("sort", sortParam);
    }
    pushQueryParams(nextParams);
  };

  const selectedCategory = categoryParam;
  const selectedTag = tagParam;
  const selectedAuthor = authorParam;
  const selectedLicense = licenseParam;
  const selectedTrust = trustParam;
  const selectedRuntime = runtimeParam;
  const selectedCubismVersion = cubismVersionParam;
  const selectedTurboismApi = turboismApiParam;
  const selectedSort = sortParam;
  const trimmedQuery = query.trim();

  const stableFrameworkApi = normalizeTurboismApiParam(frameworkChannels.stable ?? null);
  const availableCubismVersions = useMemo(() => collectAvailableCubismVersions(plugins), [plugins]);
  const cubismVersionOptions = useMemo(() => {
    if (!selectedCubismVersion || availableCubismVersions.includes(selectedCubismVersion)) {
      return availableCubismVersions;
    }
    return [selectedCubismVersion, ...availableCubismVersions];
  }, [availableCubismVersions, selectedCubismVersion]);

  const categoryCounts = useMemo(() => collectCategoryCounts(plugins), [plugins]);
  const tagCounts = useMemo(() => collectTagCounts(plugins), [plugins]);
  const visibleTagCounts = useMemo(() => {
    const needle = tagSearch.normalize("NFKC").trim().toLowerCase();
    if (!needle) return tagCounts;
    return tagCounts.filter((item) => item.tag.toLowerCase().includes(needle));
  }, [tagCounts, tagSearch]);

  const handleTurboismApiInputChange = (rawValue: string) => {
    setTurboismApiInput(rawValue);
    const trimmed = rawValue.trim();
    if (!trimmed) {
      prevTurboismApiParamRef.current = "";
      if (selectedTurboismApi !== null) {
        updateParam("turboismApi", null);
      }
      return;
    }
    const valid = normalizeTurboismApiParam(trimmed);
    if (valid && valid !== selectedTurboismApi) {
      prevTurboismApiParamRef.current = valid;
      updateParam("turboismApi", valid);
    }
  };

  const filteredPlugins = useMemo(
    () =>
      filterPlugins(
        plugins,
        query,
        selectedTag,
        selectedCategory,
        catalogLocale,
        selectedAuthor,
        selectedLicense,
        selectedTrust,
        selectedRuntime,
        {
          cubismVersion: selectedCubismVersion,
          turboismApi: selectedTurboismApi,
        },
      ),
    [
      plugins,
      query,
      selectedTag,
      selectedCategory,
      catalogLocale,
      selectedAuthor,
      selectedLicense,
      selectedTrust,
      selectedRuntime,
      selectedCubismVersion,
      selectedTurboismApi,
    ],
  );

  const sortedPlugins = useMemo(
    () =>
      sortPlugins(filteredPlugins, selectedSort, {
        metricsById,
        locale: catalogLocale,
      }),
    [filteredPlugins, selectedSort, metricsById, catalogLocale],
  );

  const activeFacetCount = [
    selectedTrust,
    selectedRuntime,
    selectedCubismVersion,
    selectedTurboismApi,
    selectedCategory,
    selectedTag,
    selectedAuthor,
    selectedLicense,
  ].filter(Boolean).length;

  const hasActiveFilters = Boolean(
    trimmedQuery ||
    selectedAuthor ||
    selectedLicense ||
    selectedCategory ||
    selectedTag ||
    selectedTrust ||
    selectedRuntime ||
    selectedCubismVersion ||
    selectedTurboismApi,
  );
  const hasAnyFilter = Boolean(query || hasActiveFilters);
  const liveStatusMessage =
    filteredPlugins.length === 0
      ? hasAnyFilter
        ? copy.noMatchTitle
        : copy.emptyTitle
      : copy.filteredResultsCount.replace("{count}", String(filteredPlugins.length));

  return (
    <section
      className="container mx-auto px-4 md:px-8 max-w-[1540px] pt-24"
      aria-labelledby="directory-heading"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 mb-6">
        <h1
          id="directory-heading"
          className="text-3xl md:text-4xl font-extrabold tracking-tight text-[var(--tb-ink)]"
        >
          {copy.directoryLabel}
        </h1>
        <a
          href={`${TURBOISM_DOCS_URL}/${language}/${BUILD_PLUGIN_DOCS_PATH}`}
          target="_blank"
          rel="noreferrer"
          className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs md:text-sm font-medium text-[var(--tb-muted)] hover:text-[var(--tb-violet)] hover:underline transition-colors"
        >
          {copy.writePluginDocsLink}
          <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      </div>
      <div className="relative z-30 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-4">
        <label className="flex items-center gap-3 w-full flex-1 h-11 px-4 rounded-full border border-[var(--tb-border)] bg-white shadow-sm focus-within:border-[var(--tb-violet)] focus-within:ring-4 focus-within:ring-[var(--tb-violet)]/10 transition-all">
          <Search size={18} className="text-[var(--tb-muted)] shrink-0" />
          <span className="sr-only">{copy.search}</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={copy.search}
            className="flex-1 min-w-0 bg-transparent border-0 outline-none text-sm text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] font-medium"
          />
          {query && (
            <button
              type="button"
              onClick={clearSearchQuery}
              aria-label={copy.clearSearch}
              className="inline-flex items-center justify-center h-8 w-8 text-[var(--tb-muted)] hover:text-[var(--tb-ink)] hover:bg-[var(--tb-soft)]/70 transition-colors rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/50 cursor-pointer shrink-0"
            >
              <X size={16} />
            </button>
          )}
        </label>

        <div className="flex flex-wrap sm:flex-nowrap items-center justify-end gap-2.5 shrink-0">
          <div className="relative inline-flex items-center">
            <ArrowUpDown
              size={15}
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 text-[var(--tb-muted)]"
            />
            <label htmlFor="directory-sort-select" className="sr-only">
              {copy.sortByLabel}
            </label>
            <select
              id="directory-sort-select"
              value={selectedSort}
              aria-label={copy.sortByLabel}
              onChange={(event) => {
                const nextSort = normalizeSortParam(event.target.value);
                updateParam("sort", nextSort === "published-desc" ? null : nextSort);
              }}
              className="appearance-none h-11 pl-9 pr-8 rounded-full border border-[var(--tb-border)] bg-white text-sm font-medium text-[var(--tb-ink)] transition-colors hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/60 focus-visible:ring-offset-2 cursor-pointer"
            >
              <option value="published-desc">{copy.sortPublishedDesc}</option>
              <option value="downloads-desc">{copy.sortDownloadsDesc}</option>
              <option value="likes-desc">{copy.sortLikesDesc}</option>
              <option value="name-asc">{copy.sortNameAsc}</option>
              <option value="name-desc">{copy.sortNameDesc}</option>
            </select>
            <ChevronDown
              size={15}
              aria-hidden="true"
              className="pointer-events-none absolute right-3 text-[var(--tb-muted)]"
            />
          </div>

          <div ref={filterAnchorRef} className="relative">
            <button
              ref={filterTriggerRef}
              type="button"
              onClick={() => setFilterOpen((open) => !open)}
              aria-expanded={filterOpen}
              aria-haspopup="dialog"
              aria-controls="directory-filter-popover"
              className={`inline-flex items-center gap-2 h-11 px-4 rounded-full bg-white text-sm font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/60 focus-visible:ring-offset-2 ${
                activeFacetCount > 0 || filterOpen
                  ? "border-2 border-[var(--tb-violet)] text-[var(--tb-violet)] shadow-sm"
                  : "border border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
              }`}
            >
              <SlidersHorizontal size={16} className="shrink-0" />
              <span>{copy.filter}</span>
              {activeFacetCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-5 px-1.5 py-0.5 rounded-full bg-[var(--tb-soft)] text-[var(--tb-violet)] font-mono text-xs font-semibold">
                  {activeFacetCount}
                </span>
              )}
            </button>

            {filterOpen && (
              <>
                <div
                  className="fixed inset-0 z-40 bg-[var(--tb-ink)]/25 md:hidden"
                  aria-hidden="true"
                  onClick={() => setFilterOpen(false)}
                />
                <div
                  id="directory-filter-popover"
                  role="dialog"
                  aria-label={copy.filter}
                  className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto rounded-t-2xl border-t border-[var(--tb-border)] bg-white p-5 shadow-2xl md:absolute md:inset-x-auto md:bottom-auto md:right-0 md:top-full md:mt-2 md:w-[380px] md:max-h-[min(78dvh,640px)] md:overflow-y-auto md:rounded-2xl md:border md:shadow-[0_12px_28px_rgba(48,41,75,0.12)]"
                >
                  <div className="mb-5">
                    <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--tb-muted)] mb-2.5">
                      {copy.sourceFilterLabel}
                    </div>
                    <div
                      role="group"
                      aria-label={copy.sourceFilterLabel}
                      className="grid grid-cols-3 gap-1 p-1 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)]"
                    >
                      {(
                        [
                          { value: null, label: copy.allSources },
                          { value: "official", label: copy.official },
                          { value: "reviewed-third-party", label: copy.reviewed },
                        ] as const
                      ).map((option) => {
                        const active = selectedTrust === option.value;
                        return (
                          <button
                            key={option.value ?? "all"}
                            type="button"
                            aria-pressed={active}
                            onClick={() => updateParam("trust", option.value)}
                            className={`py-1.5 px-2 rounded-lg text-xs font-medium text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/50 cursor-pointer ${
                              active
                                ? "bg-[var(--tb-soft)] text-[var(--tb-violet)] font-semibold shadow-xs"
                                : "text-[var(--tb-muted)] hover:text-[var(--tb-ink)]"
                            }`}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mb-5">
                    <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--tb-muted)] mb-2.5">
                      {copy.runtimeFilterLabel}
                    </div>
                    <div
                      role="group"
                      aria-label={copy.runtimeFilterLabel}
                      className="grid grid-cols-3 gap-1 p-1 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)]"
                    >
                      {(
                        [
                          { value: null, label: copy.allRuntimes },
                          { value: "java", label: copy.runtimeJava },
                          { value: "python", label: copy.runtimePython },
                        ] as const
                      ).map((option) => {
                        const active = selectedRuntime === option.value;
                        return (
                          <button
                            key={option.value ?? "all"}
                            type="button"
                            aria-pressed={active}
                            onClick={() => updateParam("runtime", option.value)}
                            className={`py-1.5 px-2 rounded-lg text-xs font-medium text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/50 cursor-pointer ${
                              active
                                ? "bg-[var(--tb-soft)] text-[var(--tb-violet)] font-semibold shadow-xs"
                                : "text-[var(--tb-muted)] hover:text-[var(--tb-ink)]"
                            }`}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mb-5 grid grid-cols-1 gap-4">
                    <div>
                      <label
                        htmlFor="directory-cubism-version-select"
                        className="block font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--tb-muted)] mb-2"
                      >
                        {copy.cubismVersionFilterLabel}
                      </label>
                      <div className="relative">
                        <select
                          id="directory-cubism-version-select"
                          value={selectedCubismVersion ?? ""}
                          onChange={(event) =>
                            updateParam("cubismVersion", event.target.value || null)
                          }
                          className="appearance-none w-full h-9 pl-3.5 pr-8 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] text-xs font-medium text-[var(--tb-ink)] focus:outline-none focus:border-[var(--tb-violet)] focus:ring-2 focus:ring-[var(--tb-violet)]/20 cursor-pointer"
                        >
                          <option value="">{copy.allCubismVersions}</option>
                          {cubismVersionOptions.map((version) => (
                            <option key={version} value={version}>
                              {version}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          size={14}
                          aria-hidden="true"
                          className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--tb-muted)]"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <label
                          htmlFor="directory-turboism-api-input"
                          className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--tb-muted)]"
                        >
                          {copy.turboismApiFilterLabel}
                        </label>
                        {stableFrameworkApi && selectedTurboismApi !== stableFrameworkApi && (
                          <button
                            type="button"
                            onClick={() => handleTurboismApiInputChange(stableFrameworkApi)}
                            className="font-mono text-[11px] font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline cursor-pointer"
                          >
                            {copy.turboismApiUseStableLabel.replace(
                              "{version}",
                              stableFrameworkApi,
                            )}
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          id="directory-turboism-api-input"
                          type="text"
                          inputMode="decimal"
                          value={turboismApiInput}
                          onChange={(event) => handleTurboismApiInputChange(event.target.value)}
                          placeholder={copy.turboismApiFilterPlaceholder}
                          aria-label={copy.turboismApiFilterLabel}
                          className="w-full h-9 pl-3.5 pr-8 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] font-mono text-xs text-[var(--tb-ink)] placeholder:font-sans placeholder:text-[var(--tb-muted)] focus:outline-none focus:border-[var(--tb-violet)] focus:ring-2 focus:ring-[var(--tb-violet)]/20"
                        />
                        {turboismApiInput && (
                          <button
                            type="button"
                            onClick={() => handleTurboismApiInputChange("")}
                            aria-label={copy.clearSearch}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--tb-muted)] hover:text-[var(--tb-ink)] p-0.5 rounded-full cursor-pointer"
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {categoryCounts.length > 0 && (
                    <div className="mb-5">
                      <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--tb-muted)] mb-2.5">
                        {copy.categoryLabel}
                      </div>
                      <div
                        role="group"
                        aria-label={copy.categoriesLabel}
                        className="grid grid-cols-2 gap-2"
                      >
                        {categoryCounts.map(({ category, count }) => {
                          const active = selectedCategory === category;
                          return (
                            <button
                              key={category}
                              type="button"
                              aria-pressed={active}
                              onClick={() => updateParam("category", active ? null : category)}
                              className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-full text-xs border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/50 cursor-pointer ${
                                active
                                  ? "bg-[var(--tb-soft)] border-[var(--tb-violet)] text-[var(--tb-violet)] font-semibold"
                                  : "bg-white border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-[var(--tb-violet)]/60"
                              }`}
                            >
                              <span className="truncate">
                                {copy.categoryNames[category] ?? category}
                              </span>
                              <span className="font-mono text-[11px] text-[var(--tb-muted)] shrink-0">
                                {count}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="mb-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--tb-muted)]">
                        {copy.tagsSectionLabel} ({tagCounts.length})
                      </span>
                    </div>
                    <div className="relative mb-2.5">
                      <input
                        type="text"
                        value={tagSearch}
                        onChange={(event) => setTagSearch(event.target.value)}
                        placeholder={copy.filterTagsPlaceholder}
                        aria-label={copy.filterTagsPlaceholder}
                        className="w-full h-9 pl-3.5 pr-8 rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] text-xs text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] focus:outline-none focus:border-[var(--tb-violet)] focus:ring-2 focus:ring-[var(--tb-violet)]/20"
                      />
                      {tagSearch && (
                        <button
                          type="button"
                          onClick={() => setTagSearch("")}
                          aria-label={copy.clearSearch}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--tb-muted)] hover:text-[var(--tb-ink)] p-0.5 rounded-full cursor-pointer"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                    <div
                      id="plugin-tag-list"
                      role="group"
                      aria-label={copy.tagsLabel}
                      className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-1"
                    >
                      {visibleTagCounts.length === 0 ? (
                        <p className="text-xs text-[var(--tb-muted)] py-2">{copy.noMatchingTags}</p>
                      ) : (
                        visibleTagCounts.map(({ tag, count }) => {
                          const active = selectedTag === tag;
                          return (
                            <button
                              key={tag}
                              type="button"
                              aria-pressed={active}
                              onClick={() => updateParam("tag", active ? null : tag)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-mono text-[11px] border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/50 cursor-pointer ${
                                active
                                  ? "bg-[var(--tb-soft)] border-[var(--tb-violet)] text-[var(--tb-violet)] font-semibold"
                                  : "bg-white border-[var(--tb-border)] text-[var(--tb-muted)] hover:border-[var(--tb-violet)]/60 hover:text-[var(--tb-ink)]"
                              }`}
                            >
                              <span>{tag}</span>
                              <span className="opacity-75">{count}</span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-[var(--tb-border)]">
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="text-xs font-medium text-[var(--tb-muted)] hover:text-[var(--tb-violet)] underline underline-offset-2 transition-colors cursor-pointer"
                    >
                      {copy.clearAllFilters}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFilterOpen(false);
                        filterTriggerRef.current?.focus();
                      }}
                      className="px-4 py-1.5 rounded-full bg-[var(--tb-violet)] text-white text-xs font-medium hover:bg-[var(--tb-deep)] transition-colors shadow-sm cursor-pointer"
                    >
                      {copy.doneLabel}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          <a
            href={REPORT_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 h-11 rounded-full border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/60 focus-visible:ring-offset-2 whitespace-nowrap"
          >
            {copy.report}
            <ArrowUpRight size={16} />
          </a>
        </div>
      </div>

      {hasActiveFilters && (
        <div
          role="group"
          aria-labelledby="active-filters-label"
          className="flex flex-wrap items-center justify-between gap-2 mb-5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span
              id="active-filters-label"
              className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-wider"
            >
              {copy.activeFiltersLabel}
            </span>
            {trimmedQuery && (
              <span className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40">
                <span>
                  {copy.searchFilterLabel}: {trimmedQuery}
                </span>
                <IconButton
                  onClick={clearSearchQuery}
                  aria-label={copy.removeFilterLabel.replace("{filter}", copy.searchFilterLabel)}
                  className="text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:bg-white/60"
                >
                  <X size={12} aria-hidden="true" />
                </IconButton>
              </span>
            )}
            {selectedTrust && (
              <span className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40">
                <span>
                  {copy.sourceFilterLabel}:{" "}
                  {selectedTrust === "official" ? copy.official : copy.reviewed}
                </span>
                <IconButton
                  onClick={() => updateParam("trust", null)}
                  aria-label={copy.removeFilterLabel.replace("{filter}", copy.sourceFilterLabel)}
                  className="text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:bg-white/60"
                >
                  <X size={12} aria-hidden="true" />
                </IconButton>
              </span>
            )}
            {selectedRuntime && (
              <span className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40">
                <span>
                  {copy.runtimeFilterLabel}:{" "}
                  {selectedRuntime === "python" ? copy.runtimePython : copy.runtimeJava}
                </span>
                <IconButton
                  onClick={() => updateParam("runtime", null)}
                  aria-label={copy.removeFilterLabel.replace("{filter}", copy.runtimeFilterLabel)}
                  className="text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:bg-white/60"
                >
                  <X size={12} aria-hidden="true" />
                </IconButton>
              </span>
            )}
            {selectedCubismVersion && (
              <span className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40">
                <span>
                  {copy.cubismVersionFilterLabel}: {selectedCubismVersion}
                </span>
                <IconButton
                  onClick={() => updateParam("cubismVersion", null)}
                  aria-label={copy.removeFilterLabel.replace(
                    "{filter}",
                    copy.cubismVersionFilterLabel,
                  )}
                  className="text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:bg-white/60"
                >
                  <X size={12} aria-hidden="true" />
                </IconButton>
              </span>
            )}
            {selectedTurboismApi && (
              <span className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40">
                <span>
                  {copy.turboismApiFilterLabel}: {selectedTurboismApi}
                </span>
                <IconButton
                  onClick={() => handleTurboismApiInputChange("")}
                  aria-label={copy.removeFilterLabel.replace(
                    "{filter}",
                    copy.turboismApiFilterLabel,
                  )}
                  className="text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:bg-white/60"
                >
                  <X size={12} aria-hidden="true" />
                </IconButton>
              </span>
            )}
            {selectedAuthor && (
              <span className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40">
                <span>
                  {copy.authorFilterLabel}: {selectedAuthor}
                </span>
                <IconButton
                  onClick={() => updateParam("author", null)}
                  aria-label={copy.removeFilterLabel.replace("{filter}", copy.authorFilterLabel)}
                  className="text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:bg-white/60"
                >
                  <X size={12} aria-hidden="true" />
                </IconButton>
              </span>
            )}
            {selectedLicense && (
              <span className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40">
                <span>
                  {copy.licenseFilterLabel}: {selectedLicense}
                </span>
                <IconButton
                  onClick={() => updateParam("license", null)}
                  aria-label={copy.removeFilterLabel.replace("{filter}", copy.licenseFilterLabel)}
                  className="text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:bg-white/60"
                >
                  <X size={12} aria-hidden="true" />
                </IconButton>
              </span>
            )}
            {selectedCategory && (
              <span className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40">
                <span>
                  {copy.categoryLabel}: {copy.categoryNames[selectedCategory] ?? selectedCategory}
                </span>
                <IconButton
                  onClick={() => updateParam("category", null)}
                  aria-label={copy.removeFilterLabel.replace("{filter}", copy.categoryLabel)}
                  className="text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:bg-white/60"
                >
                  <X size={12} aria-hidden="true" />
                </IconButton>
              </span>
            )}
            {selectedTag && (
              <span className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40">
                <span>
                  {copy.tagFilterLabel}: {selectedTag}
                </span>
                <IconButton
                  onClick={() => updateParam("tag", null)}
                  aria-label={copy.removeFilterLabel.replace("{filter}", copy.tagFilterLabel)}
                  className="text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:bg-white/60"
                >
                  <X size={12} aria-hidden="true" />
                </IconButton>
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={clearAllFilters}
            className="text-xs font-medium text-[var(--tb-muted)] hover:text-[var(--tb-violet)] underline underline-offset-2 transition-colors cursor-pointer"
          >
            {copy.clearAllFilters}
          </button>
        </div>
      )}

      <LiveRegion message={liveStatusMessage} />
      <div className="min-h-[calc(100vh-20rem)]">
        {sortedPlugins.length === 0 ? (
          <EmptyDirectory
            query={query}
            selectedTag={selectedTag}
            selectedCategory={selectedCategory}
            selectedTrust={selectedTrust}
            selectedRuntime={selectedRuntime}
            selectedCubismVersion={selectedCubismVersion}
            selectedTurboismApi={selectedTurboismApi}
            selectedAuthor={selectedAuthor}
            selectedLicense={selectedLicense}
            onReset={clearAllFilters}
          />
        ) : (
          <div className="tb-plugin-grid-3d grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {sortedPlugins.map((plugin) => (
              <PluginCard
                key={plugin.id}
                plugin={plugin}
                frameworkChannels={frameworkChannels}
                metric={metricsById[plugin.id] ?? { downloads: 0, likes: 0 }}
                liked={likedIds.has(plugin.id)}
                liking={togglingLikeId === plugin.id}
                likeError={Boolean(likeErrorById[plugin.id])}
                onDownload={handleTrackDownload}
                onToggleLike={handleToggleLike}
                onDismissLikeError={handleDismissLikeError}
              />
            ))}
          </div>
        )}
      </div>

      <footer className="mt-12 mb-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--tb-border)] bg-white px-6 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/submit"
            className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[var(--tb-deep)]"
          >
            <PlusCircle size={16} />
            {copy.nominateQualifying}
          </Link>
        </div>
        <a
          href={REPORT_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--tb-muted)] hover:text-[var(--tb-violet)] transition-colors"
        >
          {copy.report}
          <ArrowUpRight size={15} />
        </a>
      </footer>
    </section>
  );
}

function EmptyDirectory({
  query,
  selectedTag,
  selectedCategory,
  selectedTrust,
  selectedRuntime,
  selectedCubismVersion,
  selectedTurboismApi,
  selectedAuthor,
  selectedLicense,
  onReset,
}: {
  query: string;
  selectedTag: string | null;
  selectedCategory: string | null;
  selectedTrust: PluginTrust | null;
  selectedRuntime: PluginRuntime | null;
  selectedCubismVersion: string | null;
  selectedTurboismApi: string | null;
  selectedAuthor: string | null;
  selectedLicense: string | null;
  onReset?: () => void;
}) {
  const { copy } = useLanguage();
  const hasFilter = Boolean(
    query.trim() ||
    selectedTag ||
    selectedCategory ||
    selectedTrust ||
    selectedRuntime ||
    selectedCubismVersion ||
    selectedTurboismApi ||
    selectedAuthor ||
    selectedLicense,
  );

  return (
    <StatusBanner
      tone="info"
      layout="custom"
      className="flex flex-col items-center justify-center p-12 text-center rounded-3xl border border-dashed border-[var(--tb-border)] bg-white max-w-xl mx-auto my-12"
    >
      <div className="w-12 h-12 rounded-full bg-[var(--tb-soft)] flex items-center justify-center text-[var(--tb-violet)] mb-4">
        <Search size={20} />
      </div>
      <h2 className="text-xl font-bold text-[var(--tb-ink)] mb-2">
        {hasFilter ? copy.noMatchTitle : copy.emptyTitle}
      </h2>
      <p className="text-[var(--tb-muted)] text-sm max-w-md mb-6 leading-relaxed">
        {hasFilter ? copy.noMatchGuidance : copy.emptyExplanation}
      </p>
      {hasFilter && onReset ? (
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] text-white px-5 py-2.5 text-sm font-medium hover:bg-[var(--tb-deep)] transition-colors shadow-sm cursor-pointer"
        >
          {copy.clearAllFilters}
        </button>
      ) : (
        <Link
          href="/submit"
          className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] text-white px-5 py-2.5 text-sm font-medium hover:bg-[var(--tb-deep)] transition-colors shadow-sm"
        >
          <PlusCircle size={16} />
          {copy.nominateQualifying}
        </Link>
      )}
    </StatusBanner>
  );
}

// "5.0.00" .. "5.3.04" -> "5.0–5.3"; a single major.minor stays as-is.
function formatCubismRange(entry: { cubismVersions: string[] }): string | null {
  if (entry.cubismVersions.length === 0) return null;
  const minors = [...new Set(entry.cubismVersions.map((v) => v.split(".").slice(0, 2).join(".")))];
  return minors.length === 1 ? minors[0] : `${minors[0]}–${minors[minors.length - 1]}`;
}

function PluginLikeButton({
  actionLabel,
  formattedLikes,
  liked,
  liking,
  variant,
  onClick,
}: {
  actionLabel: string;
  formattedLikes: string;
  liked: boolean;
  liking: boolean;
  variant: "card" | "detail";
  onClick: () => void;
}) {
  const isCard = variant === "card";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={liking}
      aria-pressed={liked}
      className={
        isCard
          ? `inline-flex min-h-6 min-w-6 items-center justify-center gap-1 rounded-full px-1.5 py-0.5 transition-colors cursor-pointer disabled:opacity-60 tb-focus-ring ${
              liked
                ? "text-rose-600 bg-rose-50 hover:bg-rose-100"
                : "text-[var(--tb-muted)] hover:text-rose-600 hover:bg-rose-50/70"
            }`
          : `inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 font-mono text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 tb-focus-ring ${
              liked
                ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                : "border-[var(--tb-border)] bg-white text-[var(--tb-muted)] hover:border-rose-300 hover:bg-rose-50/70 hover:text-rose-700"
            }`
      }
    >
      <Heart
        size={isCard ? 13 : 14}
        aria-hidden="true"
        className={`shrink-0 ${liked ? "fill-rose-500 text-rose-500" : ""}`}
      />
      <span className="sr-only">{actionLabel} </span>
      <span>{formattedLikes}</span>
    </button>
  );
}

function PluginCard({
  plugin,
  frameworkChannels,
  metric = { downloads: 0, likes: 0 },
  liked = false,
  liking = false,
  likeError = false,
  onDownload,
  onToggleLike,
  onDismissLikeError,
}: {
  plugin: DirectoryListingEntry;
  frameworkChannels: FrameworkChannelHeads;
  metric?: PluginMetricCounts;
  liked?: boolean;
  liking?: boolean;
  likeError?: boolean;
  onDownload?: (pluginId: string) => void;
  onToggleLike?: (pluginId: string) => void;
  onDismissLikeError?: (pluginId: string) => void;
}) {
  const { copy, catalogLocale } = useLanguage();
  const isOfficial = plugin.trust === "official";
  const pluginRuntime: PluginRuntime = plugin.runtime === "python" ? "python" : "java";
  const isZipDownload =
    pluginRuntime === "python" || plugin.downloadUrl.toLowerCase().endsWith(".zip");
  const localized = resolveLocalizedPlugin(plugin, catalogLocale);
  const categoryLabel = copy.categoryNames[plugin.category] ?? plugin.category;
  const cubismRange = formatCubismRange(plugin);
  const requirement = formatFrameworkRequirement(plugin.frameworkFloor, frameworkChannels);
  const requirementClass =
    requirement?.kind === "stable" || requirement?.kind === "unknown"
      ? "text-slate-700 bg-slate-100 border-slate-200"
      : "text-violet-700 bg-violet-50 border-violet-200";
  const formattedDownloads = formatMetricCount(metric.downloads);
  const formattedLikes = formatMetricCount(metric.likes);

  return (
    <article
      className="tb-plugin-card-3d group flex flex-col p-6 rounded-2xl border border-[var(--tb-border)] bg-white"
      onPointerMove={(event) =>
        applyTiltVariables(event.currentTarget, event, PLUGIN_CARD_MAX_TILT_DEG)
      }
      onPointerLeave={(event) => resetTiltVariables(event.currentTarget)}
    >
      <span className="tb-plugin-card-sheen" aria-hidden="true" />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 mb-2">
        {requirement && (
          <span
            className={`font-mono text-[11px] font-semibold whitespace-nowrap px-2 py-0.5 rounded border ${requirementClass}`}
            title={copy.frameworkRequirementLabel}
          >
            {requirement.label}
          </span>
        )}
        {cubismRange ? (
          <span
            className="font-mono text-[11px] font-semibold whitespace-nowrap text-orange-700 bg-orange-50 px-2 py-0.5 rounded border border-orange-200"
            title={copy.cubismVersionsLabel}
          >
            Cubism {cubismRange}
          </span>
        ) : (
          <span
            className="font-mono text-[11px] font-semibold whitespace-nowrap text-[var(--tb-muted)] bg-[var(--tb-paper)] px-2 py-0.5 rounded border border-[var(--tb-border)]"
            title={copy.cubismVersionsLabel}
          >
            {copy.cubismAnyVersion}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <span
          className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${trustBadgeClassName(plugin.trust)}`}
        >
          {isOfficial ? copy.official : copy.reviewed}
        </span>
        <span
          className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${runtimeBadgeClassName(pluginRuntime)}`}
        >
          {pluginRuntime === "python" ? copy.runtimePython : copy.runtimeJava}
        </span>
        <span className="whitespace-nowrap font-mono text-xs font-semibold uppercase tracking-wider text-[var(--tb-muted)]">
          {categoryLabel}
        </span>
      </div>

      <h2 className="text-xl font-bold text-[var(--tb-ink)] group-hover:text-[var(--tb-violet)] transition-colors mb-1.5 leading-snug">
        <Link
          href={plugin.routePath ?? `/${plugin.slug}`}
          className="tb-focus-ring rounded-sm focus-visible:underline"
        >
          {localized.name}
        </Link>
      </h2>

      {!isOfficial && plugin.author && (
        <p className="text-xs font-medium text-[var(--tb-muted)] mb-2 truncate">
          {copy.authorFilterLabel}: <span className="text-[var(--tb-ink)]">{plugin.author}</span>
        </p>
      )}

      <p className="text-[var(--tb-muted)] text-sm leading-relaxed mb-6 flex-1 line-clamp-3">
        {localized.summary}
      </p>

      <div className="flex flex-wrap gap-1.5 mb-6">
        {plugin.tags.slice(0, 3).map((tag) => (
          <span
            className="px-2 py-0.5 rounded text-[11px] font-medium bg-[var(--tb-soft)] text-[var(--tb-ink)] border border-[var(--tb-border)]"
            key={tag}
          >
            {tag}
          </span>
        ))}
      </div>

      <div className="pt-4 border-t border-[var(--tb-border)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-mono text-[var(--tb-muted)]">
          <span className="inline-flex items-center gap-1">
            <ArrowDown size={13} className="shrink-0" aria-hidden="true" />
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
            variant="card"
            onClick={() => onToggleLike?.(plugin.id)}
          />
        </div>
        <a
          href={plugin.recommendedDownloadUrl}
          target="_blank"
          rel="noreferrer"
          onClick={() => onDownload?.(plugin.id)}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--tb-violet)] text-white px-3.5 py-1.5 text-xs font-medium shadow-sm hover:bg-[var(--tb-deep)] transition-colors whitespace-nowrap shrink-0"
        >
          <Download size={13} />
          {isZipDownload ? copy.downloadZip : copy.downloadJar}
        </a>
      </div>
      {likeError && (
        <div
          role="status"
          aria-live="polite"
          className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
        >
          <span>{copy.likeToggleFailed}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onToggleLike?.(plugin.id)}
              disabled={liking}
              className="font-semibold underline underline-offset-2 hover:text-rose-950 cursor-pointer disabled:opacity-60"
            >
              {copy.retryAction}
            </button>
            <button
              type="button"
              onClick={() => onDismissLikeError?.(plugin.id)}
              aria-label={copy.auth.closeModal}
              className="rounded p-0.5 text-rose-700 hover:bg-rose-100 hover:text-rose-950 cursor-pointer"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

export function PluginDetailView({
  plugin,
  readmes = {},
  frameworkChannels = {},
  readmeBasePath,
  dependencyPlugins = {},
  verifiedOwnerLogin = null,
  initialMetric = { downloads: 0, likes: 0 },
}: {
  plugin: PluginEntry;
  readmes?: Record<string, string>;
  frameworkChannels?: FrameworkChannelHeads;
  readmeBasePath?: string;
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
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);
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
  const isZipArchive = activeRuntime === "python" || /\.zip$/i.test(activeFileName ?? "");
  const activeSha256 = activeRelease?.sha256 ?? plugin.sha256;
  const activePermissions = activeRelease?.permissions ?? plugin.permissions;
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
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-[var(--tb-muted)] hover:text-[var(--tb-violet)] transition-colors mb-10 font-medium text-sm group"
        >
          <ArrowLeft size={16} className="group-hover:-translate-x-1 transition-transform" />
          {copy.backToDirectory}
        </Link>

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
            <Download size={15} />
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
              type="button"
              onClick={() => setCompareOpen((open) => !open)}
              aria-expanded={compareOpen}
              aria-controls="plugin-release-diff"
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
                <span className="font-mono text-xs text-[var(--tb-muted)]">
                  v{activeRelease.version} → v{recommendedRelease.version} ({copy.recommendedLabel})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setCompareOpen(false)}
                aria-label={copy.hideComparison}
                className="inline-flex items-center justify-center h-7 w-7 rounded-full text-[var(--tb-muted)] hover:text-[var(--tb-ink)] hover:bg-white/80 transition-colors cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[var(--tb-border)] text-left font-mono text-[11px] uppercase tracking-wider text-[var(--tb-muted)] bg-[var(--tb-paper)]">
                    <th className="px-4 py-2.5 w-44">{copy.releaseDiffFieldLabel}</th>
                    <th className="px-4 py-2.5">
                      {copy.releaseDiffSelectedLabel} (v{activeRelease.version})
                    </th>
                    <th className="px-4 py-2.5">
                      {copy.releaseDiffLatestLabel} (v{recommendedRelease.version})
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--tb-border)]/70">
                  <tr className={releaseDiff.frameworkFloor.changed ? "bg-amber-50/50" : ""}>
                    <td className="px-4 py-3 font-medium text-[var(--tb-ink)] align-top">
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
                    </td>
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
                    <td className="px-4 py-3 font-medium text-[var(--tb-ink)] align-top">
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
                    </td>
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
                    <td className="px-4 py-3 font-medium text-[var(--tb-ink)] align-top">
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
                    </td>
                    <td className="px-4 py-3 font-mono text-[var(--tb-ink)] align-top">
                      {releaseDiff.permissions.selected.length === 0 ? (
                        <span className="text-[var(--tb-muted)]">{copy.noneValue}</span>
                      ) : (
                        <ul className="space-y-1">
                          {releaseDiff.permissions.selected.map((perm) => (
                            <li key={`${perm.id}-${perm.scope}`}>
                              {perm.id} ({copy.permissionScopeLabels[perm.scope] ?? perm.scope})
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[var(--tb-ink)] align-top">
                      {releaseDiff.permissions.latest.length === 0 ? (
                        <span className="text-[var(--tb-muted)]">{copy.noneValue}</span>
                      ) : (
                        <ul className="space-y-1">
                          {releaseDiff.permissions.latest.map((perm) => (
                            <li key={`${perm.id}-${perm.scope}`}>
                              {perm.id} ({copy.permissionScopeLabels[perm.scope] ?? perm.scope})
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>

                  <tr className={releaseDiff.dependencies.changed ? "bg-amber-50/50" : ""}>
                    <td className="px-4 py-3 font-medium text-[var(--tb-ink)] align-top">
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
                    </td>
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
                    <td className="px-4 py-3 font-medium text-[var(--tb-ink)] align-top">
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
                    </td>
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

        {!isOfficial && (
          <div
            role="note"
            className="flex gap-4 p-5 rounded-2xl border border-amber-300/80 bg-amber-50/80 mb-8"
          >
            <ShieldAlert size={22} className="text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-amber-950">{copy.thirdPartyNoticeTitle}</h2>
              <p className="text-sm text-amber-900 leading-relaxed">{copy.thirdPartyNoticeBody}</p>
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
          <section className="mb-10" aria-label={copy.permissionsLabel}>
            <button
              type="button"
              aria-expanded={permissionsOpen}
              aria-controls="plugin-declared-permissions"
              onClick={() => setPermissionsOpen((open) => !open)}
              className="w-full flex items-center justify-between gap-3 rounded-xl border border-[var(--tb-border)] bg-white px-4 py-3 text-left hover:border-[var(--tb-violet)]/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/40 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold text-[var(--tb-muted)] uppercase tracking-widest">
                  {copy.permissionsLabel}
                </span>
                <span className="rounded-full bg-[var(--tb-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--tb-violet)]">
                  {activePermissions.length}
                </span>
              </span>
              <ChevronDown
                size={16}
                className={`transition-transform ${permissionsOpen ? "rotate-180" : ""}`}
              />
            </button>
            {permissionsOpen && (
              <ul id="plugin-declared-permissions" className="mt-3 space-y-2">
                {activePermissions.map((perm) => (
                  <li
                    key={perm.id}
                    className="text-sm bg-white rounded-xl border border-[var(--tb-border)] px-4 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-mono text-xs font-semibold text-[var(--tb-ink)]">
                        {perm.id}
                      </code>
                      <span className="rounded-full border border-[var(--tb-border)] bg-[var(--tb-soft)] px-2 py-0.5 font-mono text-[11px] text-[var(--tb-violet)]">
                        {copy.permissionScopeLabels[perm.scope] ?? perm.scope}
                      </span>
                    </div>
                    <span className="text-[var(--tb-muted)] text-xs">{perm.reason}</span>
                  </li>
                ))}
              </ul>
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
                      return (
                        <tr
                          key={release.version}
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
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <a
                              href={release.downloadUrl}
                              target="_blank"
                              rel="noreferrer"
                              onClick={handleDetailDownload}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] transition-colors"
                            >
                              <Download size={12} />
                              {copy.downloadJar}
                            </a>
                          </td>
                        </tr>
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
                [&>blockquote]:my-4 [&>blockquote]:pl-4 [&>blockquote]:border-l-4 [&>blockquote]:border-[var(--tb-violet)] [&>blockquote]:italic [&>blockquote]:text-[var(--tb-muted)] [&>blockquote]:bg-[var(--tb-soft)]/50 [&>blockquote]:py-2 [&>blockquote]:rounded-r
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
