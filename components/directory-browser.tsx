"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowDown,
  ArrowUpDown,
  ArrowUpRight,
  Check,
  ChevronDown,
  Download,
  PlusCircle,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from "lucide-react";
import { Popover } from "@base-ui/react/popover";
import {
  type CSSProperties,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  DirectoryListingEntry,
  DirectorySortOption,
  PluginRuntime,
  PluginTrust,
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
import { OFFICIAL_CATEGORIES } from "@/lib/catalog-v2/categories.mjs";
import {
  DIRECTORY_PAGE_SIZE,
  DIRECTORY_REPORT_URL,
  buildPluginDetailHref,
  collectAvailableCubismVersions,
  collectCategoryCounts,
  collectCubismMinorCounts,
  collectTagCounts,
  filterPlugins,
  formatFrameworkRequirement,
  normalizeDirectoryPage,
  normalizeDirectorySort,
  paginateDirectoryItems,
  resolveLocalizedPlugin,
  sortPlugins,
} from "@/lib/directory-view.mjs";
import { useLanguage } from "@/components/language-provider";
import {
  type FrameworkChannelHeads,
  PluginLikeButton,
  buildTurboismDocsUrl,
  buildTurboismHomeUrl,
  formatCubismRange,
  isZipPluginArchive,
  runtimeBadgeClassName,
  trustBadgeClassName,
} from "@/components/plugin-directory-shared";
import { IconButton } from "@/components/ui/icon-button";
import { LiveRegion } from "@/components/ui/live-region";
import { Pagination } from "@/components/ui/pagination";
import { ResilientMediaImage } from "@/components/ui/resilient-media-image";
import { StatusBanner } from "@/components/ui/status-banner";
import { buildTurboismPluginUri } from "@/lib/protocol-uri";
import { PLUGIN_CARD_MAX_TILT_DEG, applyTiltVariables, resetTiltVariables } from "@/lib/tilt-3d";

const BUILD_PLUGIN_DOCS_PATH = "build-a-plugin/overview";
const FIRST_PAGE = 1;
const PAGE_QUERY_KEY = "page";
const QUERY_DEBOUNCE_MS = 200;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const HEADER_SCROLL_OFFSET_PX = 96;
const CARD_STAGGER_INDEX_VAR = "--tb-card-index";

function normalizeTrustParam(rawTrust: string | null): PluginTrust | null {
  if (rawTrust === "official" || rawTrust === "reviewed-third-party") {
    return rawTrust;
  }
  return null;
}

const RE_HOST_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const RE_CUBISM_MINOR = /^[0-9]+\.[0-9]+$/;
const RE_STRICT_SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

function normalizeRuntimeParam(rawRuntime: string | null): PluginRuntime | null {
  if (rawRuntime === "java" || rawRuntime === "python") {
    return rawRuntime;
  }
  return null;
}

const SORT_FIELD_BY_OPTION: Record<
  DirectorySortOption,
  "published" | "downloads" | "likes" | "rating" | "name"
> = {
  "published-desc": "published",
  "published-asc": "published",
  "downloads-desc": "downloads",
  "downloads-asc": "downloads",
  "likes-desc": "likes",
  "likes-asc": "likes",
  "rating-desc": "rating",
  "rating-asc": "rating",
  "name-asc": "name",
  "name-desc": "name",
};

const SORT_DIRECTION_BY_OPTION: Record<DirectorySortOption, "asc" | "desc"> = {
  "published-desc": "desc",
  "published-asc": "asc",
  "downloads-desc": "desc",
  "downloads-asc": "asc",
  "likes-desc": "desc",
  "likes-asc": "asc",
  "rating-desc": "desc",
  "rating-asc": "asc",
  "name-asc": "asc",
  "name-desc": "desc",
};

function normalizeSortParam(rawSort: string | null): DirectorySortOption {
  return normalizeDirectorySort(rawSort);
}

function normalizeCubismMinorParam(rawCubism: string | null): string | null {
  if (!rawCubism) return null;
  const trimmed = rawCubism.trim();
  return RE_CUBISM_MINOR.test(trimmed) ? trimmed : null;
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

function normalizeTagParams(rawTags: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of rawTags) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized;
}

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
  const [sortMetricsSnapshot, setSortMetricsSnapshot] =
    useState<Record<string, PluginMetricCounts>>(initialMetrics);
  const metricsByIdRef = useRef<Record<string, PluginMetricCounts>>(metricsById);
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [togglingLikeId, setTogglingLikeId] = useState<string | null>(null);
  const [likeErrorById, setLikeErrorById] = useState<Record<string, boolean>>({});

  useEffect(() => {
    metricsByIdRef.current = metricsById;
  }, [metricsById]);

  const hasInitialMetrics = Object.keys(initialMetrics).length > 0;

  useEffect(() => {
    let activeController: AbortController | null = null;
    let hasSynced = false;

    const syncMetrics = () => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      hasSynced = true;
      void fetchPluginMetrics(controller.signal)
        .then((payload) => {
          if (controller.signal.aborted) return;
          setMetricsById((prev) => ({ ...prev, ...payload.metrics }));
          if (!hasInitialMetrics) {
            setSortMetricsSnapshot((prev) => ({ ...prev, ...payload.metrics }));
          }
          setLikedIds(new Set(payload.likedIds));
        })
        .catch(() => {
          // Keep SSR metrics when client refresh fails.
        });
    };

    if (!hasInitialMetrics || hasClientLikeIdentity() || getLastKnownAuthenticated()) {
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
        setLikedIds((prev) => (prev.size === 0 ? prev : new Set()));
      }
    };

    window.addEventListener(AUTH_SESSION_SYNCED_EVENT, handleAuthSessionSync);
    return () => {
      activeController?.abort();
      window.removeEventListener(AUTH_SESSION_SYNCED_EVENT, handleAuthSessionSync);
    };
  }, [hasInitialMetrics]);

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
      setMetricsById((prev) => ({
        ...prev,
        [pluginId]: {
          ...prev[pluginId],
          downloads: updated.downloads,
          likes: updated.likes,
        },
      }));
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
            [pluginId]: {
              ...prev[pluginId],
              downloads: updated.downloads,
              likes: updated.likes,
            },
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
  const tagParams = useMemo(() => normalizeTagParams(searchParams.getAll("tag")), [searchParams]);
  const trustParam = normalizeTrustParam(searchParams.get("trust"));
  const runtimeParam = normalizeRuntimeParam(searchParams.get("runtime"));
  const cubismParam = normalizeCubismMinorParam(searchParams.get("cubism"));
  const cubismVersionParam = normalizeCubismVersionParam(searchParams.get("cubismVersion"));
  const turboismApiParam = normalizeTurboismApiParam(searchParams.get("turboismApi"));
  const sortParam = normalizeSortParam(searchParams.get("sort"));
  const rawPageParam = searchParams.get(PAGE_QUERY_KEY);
  const pageParam = normalizeDirectoryPage(rawPageParam);
  const qParam = searchParams.get("q") || "";

  const [query, setQuery] = useState(qParam);
  const deferredQuery = useDeferredValue(query);
  const [pendingSearchResetFromQ, setPendingSearchResetFromQ] = useState<string | null>(null);
  const [turboismApiInput, setTurboismApiInput] = useState(turboismApiParam ?? "");
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState("");
  const prevQParamRef = useRef(qParam);
  const prevTurboismApiParamRef = useRef(turboismApiParam ?? "");
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resultsTopRef = useRef<HTMLDivElement | null>(null);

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
    params.delete(PAGE_QUERY_KEY);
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
    }, QUERY_DEBOUNCE_MS);
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [query, replaceQueryInUrl]);

  const pushQueryParams = (params: URLSearchParams) => {
    const qs = params.toString();
    const pathname = window.location.pathname;
    window.history.pushState(null, "", qs ? `${pathname}?${qs}` : pathname);
  };

  const updateParams = (updates: Record<string, string | readonly string[] | null>) => {
    const params = new URLSearchParams(searchParams.toString());
    const trimmed = query.trim();
    if (trimmed) {
      params.set("q", trimmed);
    } else {
      params.delete("q");
    }
    if (!Object.hasOwn(updates, PAGE_QUERY_KEY)) {
      params.delete(PAGE_QUERY_KEY);
    }
    for (const [key, value] of Object.entries(updates)) {
      if (Array.isArray(value)) {
        params.delete(key);
        const seen = new Set<string>();
        for (const item of value) {
          const trimmedItem = item.trim();
          if (!trimmedItem || seen.has(trimmedItem)) continue;
          seen.add(trimmedItem);
          params.append(key, trimmedItem);
        }
      } else if (typeof value === "string" && value) {
        params.set(key, value);
      } else {
        params.delete(key);
      }
    }
    prevQParamRef.current = params.get("q") || "";
    setPendingSearchResetFromQ(null);
    setSortMetricsSnapshot(metricsByIdRef.current);
    pushQueryParams(params);
  };

  const updateParam = (key: string, value: string | readonly string[] | null) => {
    updateParams({ [key]: value });
  };

  const clearSearchQuery = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setQuery("");
    setPendingSearchResetFromQ(null);
    setSortMetricsSnapshot(metricsByIdRef.current);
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
    setPendingSearchResetFromQ(null);
    setTurboismApiInput("");
    setTagSearch("");
    setSortMetricsSnapshot(metricsByIdRef.current);
    const nextParams = new URLSearchParams();
    if (sortParam !== "published-desc") {
      nextParams.set("sort", sortParam);
    }
    pushQueryParams(nextParams);
  };

  const selectedCategory = categoryParam;
  const selectedTags = tagParams;
  const selectedTagSet = useMemo(() => new Set(selectedTags), [selectedTags]);
  const selectedAuthor = authorParam;
  const selectedLicense = licenseParam;
  const selectedTrust = trustParam;
  const selectedRuntime = runtimeParam;
  const selectedCubism = cubismParam;
  const selectedCubismVersion = cubismVersionParam;
  const selectedTurboismApi = turboismApiParam;
  const selectedSort = sortParam;
  const selectedSortField = SORT_FIELD_BY_OPTION[selectedSort];
  const selectedSortDirection = SORT_DIRECTION_BY_OPTION[selectedSort];
  const sortFieldOptions = [
    { value: "published", label: copy.sortFieldPublished },
    { value: "downloads", label: copy.sortFieldDownloads },
    { value: "likes", label: copy.sortFieldLikes },
    { value: "rating", label: copy.sortFieldRating },
    { value: "name", label: copy.sortFieldName },
  ] as const;
  const applySort = (field: string, direction: "asc" | "desc") => {
    const nextSort = normalizeSortParam(`${field}-${direction}`);
    updateParam("sort", nextSort === "published-desc" ? null : nextSort);
  };
  const trimmedQuery = query.trim();

  const stableFrameworkApi = normalizeTurboismApiParam(frameworkChannels.stable ?? null);
  const cubismMinorCounts = useMemo(() => collectCubismMinorCounts(plugins), [plugins]);
  const availableCubismVersions = useMemo(() => collectAvailableCubismVersions(plugins), [plugins]);
  const cubismVersionOptions = useMemo(() => {
    if (!selectedCubismVersion || availableCubismVersions.includes(selectedCubismVersion)) {
      return availableCubismVersions;
    }
    return [selectedCubismVersion, ...availableCubismVersions];
  }, [availableCubismVersions, selectedCubismVersion]);

  const categoryCounts = useMemo(() => collectCategoryCounts(plugins), [plugins]);
  const categoryBarItems = useMemo(() => {
    const countByCategory = new Map(categoryCounts.map(({ category, count }) => [category, count]));
    const items: Array<{ category: string; count: number }> = OFFICIAL_CATEGORIES.map(
      (category) => ({
        category,
        count: countByCategory.get(category) ?? 0,
      }),
    );
    const officialSet = new Set<string>(OFFICIAL_CATEGORIES);
    for (const entry of categoryCounts) {
      if (!officialSet.has(entry.category)) {
        items.push(entry);
      }
    }
    return items;
  }, [categoryCounts]);
  const tagCounts = useMemo(() => collectTagCounts(plugins), [plugins]);
  const visibleTagCounts = useMemo(() => {
    const needle = tagSearch.normalize("NFKC").trim().toLowerCase();
    if (!needle) return tagCounts;
    return tagCounts.filter((item) => item.tag.toLowerCase().includes(needle));
  }, [tagCounts, tagSearch]);

  const toggleCategory = (category: string) => {
    updateParam("category", selectedCategory === category ? null : category);
  };

  const toggleTag = (tag: string) => {
    const trimmed = tag.trim();
    if (!trimmed) return;
    const nextTags = selectedTagSet.has(trimmed)
      ? selectedTags.filter((item) => item !== trimmed)
      : [...selectedTags, trimmed];
    updateParam("tag", nextTags.length > 0 ? nextTags : null);
  };

  const removeTag = (tag: string) => {
    const nextTags = selectedTags.filter((item) => item !== tag);
    updateParam("tag", nextTags.length > 0 ? nextTags : null);
  };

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

  const filterSortKey = useMemo(
    () =>
      JSON.stringify([
        selectedSort,
        trimmedQuery,
        selectedTags,
        selectedCategory,
        selectedAuthor,
        selectedLicense,
        selectedTrust,
        selectedRuntime,
        selectedCubism,
        selectedCubismVersion,
        selectedTurboismApi,
      ]),
    [
      selectedSort,
      trimmedQuery,
      selectedTags,
      selectedCategory,
      selectedAuthor,
      selectedLicense,
      selectedTrust,
      selectedRuntime,
      selectedCubism,
      selectedCubismVersion,
      selectedTurboismApi,
    ],
  );
  const prevFilterSortKeyRef = useRef(filterSortKey);

  useEffect(() => {
    if (filterSortKey !== prevFilterSortKeyRef.current) {
      prevFilterSortKeyRef.current = filterSortKey;
      setSortMetricsSnapshot(metricsByIdRef.current);
    }
  }, [filterSortKey]);

  const filteredPlugins = useMemo(
    () =>
      filterPlugins(
        plugins,
        deferredQuery,
        selectedTags,
        selectedCategory,
        catalogLocale,
        selectedAuthor,
        selectedLicense,
        selectedTrust,
        selectedRuntime,
        {
          cubismVersion: selectedCubismVersion,
          selectedCubism,
          turboismApi: selectedTurboismApi,
        },
      ),
    [
      plugins,
      deferredQuery,
      selectedTags,
      selectedCategory,
      catalogLocale,
      selectedAuthor,
      selectedLicense,
      selectedTrust,
      selectedRuntime,
      selectedCubism,
      selectedCubismVersion,
      selectedTurboismApi,
    ],
  );

  const sortedPlugins = useMemo(
    () =>
      sortPlugins(filteredPlugins, selectedSort, {
        metricsById: sortMetricsSnapshot,
        locale: catalogLocale,
      }),
    [filteredPlugins, selectedSort, sortMetricsSnapshot, catalogLocale],
  );

  const committedQuery = qParam.trim();
  const isPendingSearchReset =
    pendingSearchResetFromQ !== null &&
    pendingSearchResetFromQ === committedQuery &&
    trimmedQuery !== committedQuery;
  const requestedPage = isPendingSearchReset ? FIRST_PAGE : pageParam;

  const paginated = useMemo(
    () => paginateDirectoryItems(sortedPlugins, requestedPage, DIRECTORY_PAGE_SIZE),
    [sortedPlugins, requestedPage],
  );

  // Normalizes invalid or out-of-range page query params in place without adding history entries.
  useEffect(() => {
    if (isPendingSearchReset || rawPageParam === null) return;
    const canonicalPageParam = paginated.page > FIRST_PAGE ? String(paginated.page) : null;
    if (rawPageParam === canonicalPageParam) return;
    const params = new URLSearchParams(window.location.search);
    if (canonicalPageParam) {
      params.set(PAGE_QUERY_KEY, canonicalPageParam);
    } else {
      params.delete(PAGE_QUERY_KEY);
    }
    const qs = params.toString();
    const pathname = window.location.pathname;
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  }, [isPendingSearchReset, paginated.page, rawPageParam]);

  const handlePageChange = useCallback(
    (nextPage: number) => {
      const clamped = Math.min(Math.max(FIRST_PAGE, nextPage), paginated.totalPages);
      if (clamped === paginated.page) return;
      const params = new URLSearchParams(searchParams.toString());
      if (trimmedQuery) {
        params.set("q", trimmedQuery);
      } else {
        params.delete("q");
      }
      if (clamped > FIRST_PAGE) {
        params.set(PAGE_QUERY_KEY, String(clamped));
      } else {
        params.delete(PAGE_QUERY_KEY);
      }
      prevQParamRef.current = params.get("q") || "";
      setPendingSearchResetFromQ(null);
      pushQueryParams(params);

      const target = resultsTopRef.current;
      if (target) {
        if (target.getBoundingClientRect().top < HEADER_SCROLL_OFFSET_PX) {
          const prefersReducedMotion = window.matchMedia(REDUCED_MOTION_QUERY).matches;
          target.scrollIntoView({
            behavior: prefersReducedMotion ? "auto" : "smooth",
            block: "start",
          });
        }
        if (
          (clamped === FIRST_PAGE || clamped === paginated.totalPages) &&
          document.activeElement instanceof HTMLElement &&
          document.activeElement.matches(":focus-visible")
        ) {
          target.focus({ preventScroll: true });
        }
      }
    },
    [paginated.page, paginated.totalPages, searchParams, trimmedQuery],
  );

  const paginationLabels = useMemo(
    () => ({
      navLabel: copy.paginationNavLabel,
      previousPage: copy.paginationPrevious,
      nextPage: copy.paginationNext,
      pageLabel: copy.paginationPageLabel,
      pageStatus: copy.paginationPageStatus,
      rangeSummary: copy.paginationRangeSummary,
    }),
    [
      copy.paginationNavLabel,
      copy.paginationPrevious,
      copy.paginationNext,
      copy.paginationPageLabel,
      copy.paginationPageStatus,
      copy.paginationRangeSummary,
    ],
  );

  // Re-triggers the staggered card entrance when pages or discrete facets change, without flickering during search typing.
  const gridAnimationKey = `${paginated.page}:${selectedSort}:${selectedCategory ?? ""}:${selectedTrust ?? ""}:${selectedRuntime ?? ""}:${selectedCubism ?? ""}:${selectedCubismVersion ?? ""}:${selectedTurboismApi ?? ""}:${selectedAuthor ?? ""}:${selectedLicense ?? ""}:${selectedTags.join(",")}`;

  const currentDirectoryQuery = useMemo(() => {
    const params = new URLSearchParams(searchParams.toString());
    if (trimmedQuery) {
      params.set("q", trimmedQuery);
    } else {
      params.delete("q");
    }
    if (paginated.page > FIRST_PAGE) {
      params.set(PAGE_QUERY_KEY, String(paginated.page));
    } else {
      params.delete(PAGE_QUERY_KEY);
    }
    return params.toString();
  }, [searchParams, trimmedQuery, paginated.page]);

  const activeFacetCount =
    [
      selectedTrust,
      selectedRuntime,
      selectedCubism,
      selectedCubismVersion,
      selectedTurboismApi,
      selectedCategory,
      selectedAuthor,
      selectedLicense,
    ].filter(Boolean).length + selectedTags.length;

  const hasActiveFilters = Boolean(
    trimmedQuery ||
    selectedAuthor ||
    selectedLicense ||
    selectedCategory ||
    selectedTags.length > 0 ||
    selectedTrust ||
    selectedRuntime ||
    selectedCubism ||
    selectedCubismVersion ||
    selectedTurboismApi,
  );
  const hasAnyFilter = Boolean(query || hasActiveFilters);
  const liveStatusMessage =
    filteredPlugins.length === 0
      ? hasAnyFilter
        ? copy.noMatchTitle
        : copy.emptyTitle
      : paginated.totalPages > FIRST_PAGE
        ? `${copy.paginationRangeSummary
            .replace("{start}", String(paginated.startItem))
            .replace("{end}", String(paginated.endItem))
            .replace("{total}", String(paginated.totalItems))} · ${copy.paginationPageStatus
            .replace("{page}", String(paginated.page))
            .replace("{total}", String(paginated.totalPages))}`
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
          href={buildTurboismDocsUrl(language, BUILD_PLUGIN_DOCS_PATH)}
          target="_blank"
          rel="noreferrer"
          className="tb-focus-ring inline-flex items-center gap-1 rounded-sm text-xs md:text-sm font-medium text-[var(--tb-muted)] hover:text-[var(--tb-violet)] hover:underline transition-colors"
        >
          {copy.writePluginDocsLink}
          <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      </div>
      <div className="relative z-30 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-4">
        <label className="tb-search-field flex items-center gap-3 w-full flex-1 h-11 px-4 rounded-full border border-[var(--tb-border)] bg-white shadow-sm focus-within:border-[var(--tb-violet)] transition-all">
          <Search size={18} className="text-[var(--tb-muted)] shrink-0" />
          <span className="sr-only">{copy.search}</span>
          <input
            value={query}
            onChange={(event) => {
              const nextValue = event.target.value;
              setQuery(nextValue);
              setPendingSearchResetFromQ(
                nextValue.trim() !== committedQuery ? committedQuery : null,
              );
            }}
            placeholder={copy.search}
            className="flex-1 min-w-0 bg-transparent border-0 text-sm text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] font-medium"
          />
          {query && (
            <button
              type="button"
              onClick={clearSearchQuery}
              aria-label={copy.clearSearch}
              className="tb-focus-ring inline-flex items-center justify-center h-8 w-8 text-[var(--tb-muted)] hover:text-[var(--tb-ink)] hover:bg-[var(--tb-soft)]/70 transition-colors rounded-full cursor-pointer shrink-0"
            >
              <X size={16} />
            </button>
          )}
        </label>

        <div className="flex flex-wrap sm:flex-nowrap items-center justify-end gap-2.5 shrink-0">
          <Popover.Root open={sortOpen} onOpenChange={setSortOpen} modal="trap-focus">
            <Popover.Trigger
              className={`inline-flex items-center gap-2 h-11 px-4 rounded-full bg-white text-sm font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/60 focus-visible:ring-offset-2 ${
                selectedSort !== "published-desc" || sortOpen
                  ? "border-2 border-[var(--tb-violet)] text-[var(--tb-violet)] shadow-sm"
                  : "border border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
              }`}
            >
              <ArrowUpDown size={16} className="shrink-0" />
              <span>{copy.sortByLabel}</span>
            </Popover.Trigger>

            <Popover.Portal>
              <Popover.Backdrop className="fixed inset-0 z-40 bg-[var(--tb-ink)]/25 md:hidden" />
              <Popover.Positioner
                side="bottom"
                align="end"
                sideOffset={8}
                collisionAvoidance={{ side: "none", align: "shift" }}
                className="z-50 max-md:fixed! max-md:inset-x-0! max-md:bottom-0! max-md:top-auto! max-md:left-0! max-md:transform-none!"
              >
                <Popover.Popup
                  id="directory-sort-popover"
                  aria-label={copy.sortByLabel}
                  className="w-full max-h-[85dvh] overflow-y-auto rounded-t-2xl border-t border-[var(--tb-border)] bg-white p-5 shadow-2xl md:w-[360px] md:max-h-none md:rounded-2xl md:border md:shadow-[0_12px_28px_rgba(48,41,75,0.12)]"
                >
                  <div className="mb-5">
                    <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--tb-muted)] mb-2.5">
                      {copy.sortDirectionLabel}
                    </div>
                    <div
                      role="group"
                      aria-label={copy.sortDirectionLabel}
                      className="grid grid-cols-2 gap-1 p-1 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)]"
                    >
                      {(
                        [
                          { value: "asc", label: copy.sortAscending },
                          { value: "desc", label: copy.sortDescending },
                        ] as const
                      ).map((option) => {
                        const active = selectedSortDirection === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => applySort(selectedSortField, option.value)}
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

                  <div className="mb-4">
                    <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--tb-muted)] mb-2.5">
                      {copy.sortFieldLabel}
                    </div>
                    <div
                      role="group"
                      aria-label={copy.sortFieldLabel}
                      className="grid grid-cols-2 gap-2"
                    >
                      {sortFieldOptions.map((option) => {
                        const active = selectedSortField === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => applySort(option.value, selectedSortDirection)}
                            className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-full text-xs border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/50 cursor-pointer ${
                              active
                                ? "bg-[var(--tb-soft)] border-[var(--tb-violet)] text-[var(--tb-violet)] font-semibold"
                                : "bg-white border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-[var(--tb-violet)]/60"
                            }`}
                          >
                            <span className="truncate">{option.label}</span>
                            {active && <Check size={13} className="shrink-0" aria-hidden="true" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-end pt-3 border-t border-[var(--tb-border)]">
                    <Popover.Close className="tb-focus-ring px-4 py-1.5 rounded-full bg-[var(--tb-violet)] text-white text-xs font-medium hover:bg-[var(--tb-deep)] transition-colors shadow-sm cursor-pointer">
                      {copy.doneLabel}
                    </Popover.Close>
                  </div>
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>

          <Popover.Root open={filterOpen} onOpenChange={setFilterOpen} modal="trap-focus">
            <Popover.Trigger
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
            </Popover.Trigger>

            <Popover.Portal>
              <Popover.Backdrop className="fixed inset-0 z-40 bg-[var(--tb-ink)]/25 md:hidden" />
              <Popover.Positioner
                side="bottom"
                align="end"
                sideOffset={8}
                collisionAvoidance={{ side: "none", align: "shift" }}
                className="z-50 max-md:fixed! max-md:inset-x-0! max-md:bottom-0! max-md:top-auto! max-md:left-0! max-md:transform-none!"
              >
                <Popover.Popup
                  id="directory-filter-popover"
                  aria-label={copy.filter}
                  className="w-full max-h-[85dvh] overflow-y-auto rounded-t-2xl border-t border-[var(--tb-border)] bg-white p-5 shadow-2xl md:w-[380px] md:max-h-[min(78dvh,640px)] md:overflow-y-auto md:rounded-2xl md:border md:shadow-[0_12px_28px_rgba(48,41,75,0.12)]"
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
                      <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--tb-muted)] mb-2">
                        {copy.cubismVersionFilterLabel}
                      </div>
                      {cubismMinorCounts.length > 0 && (
                        <div
                          role="group"
                          aria-label={copy.cubismVersionFilterLabel}
                          className="grid grid-cols-2 gap-2 mb-2.5"
                        >
                          {cubismMinorCounts.map(({ version, count }) => {
                            const active = selectedCubism === version;
                            return (
                              <button
                                key={version}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  updateParams({
                                    cubism: active ? null : version,
                                    cubismVersion: null,
                                  })
                                }
                                className={`tb-focus-ring flex items-center justify-between gap-2 px-3 py-1.5 rounded-full text-xs border transition-colors cursor-pointer ${
                                  active
                                    ? "bg-[var(--tb-soft)] border-[var(--tb-violet)] text-[var(--tb-violet)] font-semibold"
                                    : "bg-white border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-[var(--tb-violet)]/60"
                                }`}
                              >
                                <span className="font-mono">Cubism {version}</span>
                                <span className="font-mono text-[11px] text-[var(--tb-muted)] shrink-0">
                                  {count}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="relative">
                        <label htmlFor="directory-cubism-version-select" className="sr-only">
                          {copy.cubismVersionFilterLabel}
                        </label>
                        <select
                          id="directory-cubism-version-select"
                          value={selectedCubismVersion ?? ""}
                          aria-label={copy.cubismVersionFilterLabel}
                          onChange={(event) =>
                            updateParams({
                              cubismVersion: event.target.value || null,
                              cubism: event.target.value ? null : selectedCubism,
                            })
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
                        className="w-full h-9 pl-3.5 pr-9 rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] text-xs text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] focus:outline-none focus:border-[var(--tb-violet)] focus:ring-2 focus:ring-[var(--tb-violet)]/20"
                      />
                      {tagSearch && (
                        <IconButton
                          onClick={() => setTagSearch("")}
                          aria-label={copy.clearSearch}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--tb-muted)] hover:text-[var(--tb-ink)] hover:bg-[var(--tb-soft)]/70"
                        >
                          <X size={13} aria-hidden="true" />
                        </IconButton>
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
                          const active = selectedTagSet.has(tag);
                          return (
                            <button
                              key={tag}
                              type="button"
                              aria-pressed={active}
                              onClick={() => toggleTag(tag)}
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
                      className="min-h-6 inline-flex items-center tb-focus-ring rounded-sm text-xs font-medium text-[var(--tb-muted)] hover:text-[var(--tb-violet)] underline underline-offset-2 transition-colors cursor-pointer"
                    >
                      {copy.clearAllFilters}
                    </button>
                    <Popover.Close className="tb-focus-ring px-4 py-1.5 rounded-full bg-[var(--tb-violet)] text-white text-xs font-medium hover:bg-[var(--tb-deep)] transition-colors shadow-sm cursor-pointer">
                      {copy.doneLabel}
                    </Popover.Close>
                  </div>
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>

          <a
            href={DIRECTORY_REPORT_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 h-11 rounded-full border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)]/60 focus-visible:ring-offset-2 whitespace-nowrap"
          >
            {copy.report}
            <ArrowUpRight size={16} />
          </a>
        </div>
      </div>

      <div className="mb-5 flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
        <div className="-mx-1 px-1 overflow-x-auto min-w-0 flex-1">
          <div
            role="group"
            aria-label={copy.categoriesLabel}
            className="flex items-center gap-2 flex-nowrap md:flex-wrap py-1"
          >
            <button
              type="button"
              aria-pressed={selectedCategory === null}
              onClick={() => updateParam("category", null)}
              className={`tb-focus-ring inline-flex items-center gap-1.5 min-h-8 px-3.5 py-1 rounded-full text-xs border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                selectedCategory === null
                  ? "bg-[var(--tb-soft)] border-[var(--tb-violet)] text-[var(--tb-violet)] font-semibold shadow-xs"
                  : "bg-white border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-[var(--tb-violet)]/60 hover:text-[var(--tb-violet)]"
              }`}
            >
              <span>{copy.allCategories}</span>
              <span
                className={`font-mono text-[11px] ${
                  selectedCategory === null
                    ? "text-[var(--tb-muted-on-soft)]"
                    : "text-[var(--tb-muted)]"
                }`}
              >
                {plugins.length}
              </span>
            </button>
            {categoryBarItems.map(({ category, count }) => {
              const active = selectedCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleCategory(category)}
                  className={`tb-focus-ring inline-flex items-center gap-1.5 min-h-8 px-3.5 py-1 rounded-full text-xs border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? "bg-[var(--tb-soft)] border-[var(--tb-violet)] text-[var(--tb-violet)] font-semibold shadow-xs"
                      : "bg-white border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-[var(--tb-violet)]/60 hover:text-[var(--tb-violet)]"
                  }`}
                >
                  <span>{copy.categoryNames[category] ?? category}</span>
                  <span
                    className={`font-mono text-[11px] ${
                      active ? "text-[var(--tb-muted-on-soft)]" : "text-[var(--tb-muted)]"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        {paginated.totalPages > FIRST_PAGE && (
          <Pagination
            variant="compact"
            currentPage={paginated.page}
            totalPages={paginated.totalPages}
            totalItems={paginated.totalItems}
            startItem={paginated.startItem}
            endItem={paginated.endItem}
            onPageChange={handlePageChange}
            labels={paginationLabels}
            className="self-end lg:self-auto"
          />
        )}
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
            {(selectedCubism || selectedCubismVersion) && (
              <span className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40">
                <span>
                  {copy.cubismVersionFilterLabel}:{" "}
                  {selectedCubism ? `Cubism ${selectedCubism}` : selectedCubismVersion}
                </span>
                <IconButton
                  onClick={() => updateParams({ cubism: null, cubismVersion: null })}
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
            {selectedTags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40"
              >
                <span>
                  {copy.tagFilterLabel}: {tag}
                </span>
                <IconButton
                  onClick={() => removeTag(tag)}
                  aria-label={copy.removeFilterLabel.replace(
                    "{filter}",
                    `${copy.tagFilterLabel}: ${tag}`,
                  )}
                  className="text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:bg-white/60"
                >
                  <X size={12} aria-hidden="true" />
                </IconButton>
              </span>
            ))}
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
      <div
        ref={resultsTopRef}
        tabIndex={-1}
        className="tb-focus-ring scroll-mt-24 rounded-2xl min-h-[calc(100vh-20rem)]"
      >
        {sortedPlugins.length === 0 ? (
          <EmptyDirectory
            query={query}
            selectedTags={selectedTags}
            selectedCategory={selectedCategory}
            selectedTrust={selectedTrust}
            selectedRuntime={selectedRuntime}
            selectedCubism={selectedCubism}
            selectedCubismVersion={selectedCubismVersion}
            selectedTurboismApi={selectedTurboismApi}
            selectedAuthor={selectedAuthor}
            selectedLicense={selectedLicense}
            onReset={clearAllFilters}
          />
        ) : (
          <>
            <div
              key={gridAnimationKey}
              className="tb-plugin-grid-3d grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
            >
              {paginated.items.map((plugin, index) => (
                <PluginCard
                  key={plugin.id}
                  plugin={plugin}
                  cardIndex={index}
                  detailHref={buildPluginDetailHref(
                    plugin.routePath ?? `/${plugin.slug}`,
                    currentDirectoryQuery,
                  )}
                  frameworkChannels={frameworkChannels}
                  metric={metricsById[plugin.id] ?? { downloads: 0, likes: 0 }}
                  liked={likedIds.has(plugin.id)}
                  liking={togglingLikeId === plugin.id}
                  likeError={Boolean(likeErrorById[plugin.id])}
                  selectedCategory={selectedCategory}
                  selectedTagSet={selectedTagSet}
                  onSelectCategory={toggleCategory}
                  onToggleTag={toggleTag}
                  onDownload={handleTrackDownload}
                  onToggleLike={handleToggleLike}
                  onDismissLikeError={handleDismissLikeError}
                />
              ))}
            </div>
            <Pagination
              currentPage={paginated.page}
              totalPages={paginated.totalPages}
              totalItems={paginated.totalItems}
              startItem={paginated.startItem}
              endItem={paginated.endItem}
              onPageChange={handlePageChange}
              labels={paginationLabels}
            />
          </>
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
          href={DIRECTORY_REPORT_URL}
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
  selectedTags,
  selectedCategory,
  selectedTrust,
  selectedRuntime,
  selectedCubism,
  selectedCubismVersion,
  selectedTurboismApi,
  selectedAuthor,
  selectedLicense,
  onReset,
}: {
  query: string;
  selectedTags: readonly string[];
  selectedCategory: string | null;
  selectedTrust: PluginTrust | null;
  selectedRuntime: PluginRuntime | null;
  selectedCubism: string | null;
  selectedCubismVersion: string | null;
  selectedTurboismApi: string | null;
  selectedAuthor: string | null;
  selectedLicense: string | null;
  onReset?: () => void;
}) {
  const { copy } = useLanguage();
  const hasFilter = Boolean(
    query.trim() ||
    selectedTags.length > 0 ||
    selectedCategory ||
    selectedTrust ||
    selectedRuntime ||
    selectedCubism ||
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

function PluginCard({
  plugin,
  cardIndex = 0,
  detailHref,
  frameworkChannels,
  metric = { downloads: 0, likes: 0 },
  liked = false,
  liking = false,
  likeError = false,
  selectedCategory = null,
  selectedTagSet,
  onSelectCategory,
  onToggleTag,
  onDownload,
  onToggleLike,
  onDismissLikeError,
}: {
  plugin: DirectoryListingEntry;
  cardIndex?: number;
  detailHref: string;
  frameworkChannels: FrameworkChannelHeads;
  metric?: PluginMetricCounts;
  liked?: boolean;
  liking?: boolean;
  likeError?: boolean;
  selectedCategory?: string | null;
  selectedTagSet?: ReadonlySet<string>;
  onSelectCategory?: (category: string) => void;
  onToggleTag?: (tag: string) => void;
  onDownload?: (pluginId: string) => void;
  onToggleLike?: (pluginId: string) => void;
  onDismissLikeError?: (pluginId: string) => void;
}) {
  const { copy, language, catalogLocale } = useLanguage();
  const isOfficial = plugin.trust === "official";
  const pluginRuntime: PluginRuntime = plugin.runtime === "python" ? "python" : "java";
  const isZipDownload = isZipPluginArchive({
    runtime: pluginRuntime,
    downloadUrl: plugin.recommendedDownloadUrl || plugin.downloadUrl,
  });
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
  const protocolUri = buildTurboismPluginUri(plugin.id);
  const [protocolHintVisible, setProtocolHintVisible] = useState(false);
  const protocolLinkRef = useRef<HTMLAnchorElement | null>(null);
  const likeButtonRef = useRef<HTMLButtonElement | null>(null);

  const cardEntranceStyle = {
    [CARD_STAGGER_INDEX_VAR]: cardIndex,
  } as CSSProperties;

  return (
    <article
      className="tb-plugin-card-enter tb-plugin-card-3d group flex flex-col p-6 rounded-2xl border border-[var(--tb-border)] bg-white"
      style={cardEntranceStyle}
      onPointerMove={(event) =>
        applyTiltVariables(event.currentTarget, event, PLUGIN_CARD_MAX_TILT_DEG)
      }
      onPointerLeave={(event) => resetTiltVariables(event.currentTarget)}
    >
      <span className="tb-plugin-card-sheen" aria-hidden="true" />
      {plugin.cover && (
        <Link
          href={detailHref}
          tabIndex={-1}
          aria-hidden="true"
          className="mb-4 block aspect-video w-full overflow-hidden rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)]"
        >
          <ResilientMediaImage
            src={plugin.cover.url}
            alt={plugin.cover.altText || localized.name}
            width={plugin.cover.width}
            height={plugin.cover.height}
            loading="lazy"
            decoding="async"
            allowRetry={false}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        </Link>
      )}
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
        <button
          type="button"
          aria-pressed={selectedCategory === plugin.category}
          onClick={() => onSelectCategory?.(plugin.category)}
          className={`tb-focus-ring whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-xs font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
            selectedCategory === plugin.category
              ? "bg-[var(--tb-soft)] text-[var(--tb-violet)]"
              : "text-[var(--tb-muted)] hover:bg-[var(--tb-soft)]/70 hover:text-[var(--tb-violet)]"
          }`}
        >
          {categoryLabel}
        </button>
      </div>

      <h2 className="text-xl font-bold text-[var(--tb-ink)] group-hover:text-[var(--tb-violet)] transition-colors mb-1.5 leading-snug">
        <Link href={detailHref} className="tb-focus-ring rounded-sm focus-visible:underline">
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
        {plugin.tags.slice(0, 3).map((tag) => {
          const active = selectedTagSet?.has(tag) ?? false;
          return (
            <button
              type="button"
              key={tag}
              aria-pressed={active}
              onClick={() => onToggleTag?.(tag)}
              className={`tb-focus-ring px-2 py-0.5 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                active
                  ? "bg-[var(--tb-soft)] text-[var(--tb-violet)] border-[var(--tb-violet)] font-semibold"
                  : "bg-[var(--tb-soft)] text-[var(--tb-ink)] border-[var(--tb-border)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
              }`}
            >
              {tag}
            </button>
          );
        })}
      </div>

      <div className="pt-4 border-t border-[var(--tb-border)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-mono text-[var(--tb-muted)]">
          <span className="inline-flex items-center gap-1">
            <ArrowDown size={13} className="shrink-0" aria-hidden="true" />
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
            variant="card"
            onClick={() => onToggleLike?.(plugin.id)}
          />
          {(metric.ratingCount ?? 0) > 0 && typeof metric.ratingAverage === "number" && (
            <span className="inline-flex items-center gap-1 text-amber-700">
              <Star
                size={13}
                className="shrink-0 fill-amber-400 text-amber-500"
                aria-hidden="true"
              />
              <span aria-hidden="true">
                {formatRatingAverage(metric.ratingAverage)} (
                {formatMetricCount(metric.ratingCount ?? 0)})
              </span>
              <span className="sr-only">
                {copy.ratingBadgeLabel
                  .replace("{rating}", formatRatingAverage(metric.ratingAverage))
                  .replace("{count}", String(metric.ratingCount ?? 0))}
              </span>
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <a
            href={plugin.recommendedDownloadUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => onDownload?.(plugin.id)}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--tb-violet)] text-white px-3 py-1.5 text-xs font-medium shadow-sm hover:bg-[var(--tb-deep)] transition-colors whitespace-nowrap shrink-0"
          >
            <Download size={13} aria-hidden="true" />
            {isZipDownload ? copy.downloadZip : copy.downloadJar}
          </a>
          {protocolUri && (
            <a
              ref={protocolLinkRef}
              href={protocolUri}
              onClick={() => setProtocolHintVisible(true)}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-white text-[var(--tb-ink)] px-3 py-1.5 text-xs font-medium hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowUpRight size={13} aria-hidden="true" />
              {copy.openInTurboism}
            </a>
          )}
        </div>
      </div>
      {protocolUri && protocolHintVisible && (
        <StatusBanner
          tone="info"
          density="compact"
          onDismiss={() => setProtocolHintVisible(false)}
          dismissLabel={copy.dismissProtocolHint}
          returnFocusRef={protocolLinkRef}
          className="mt-3 text-[11px]"
          actions={
            <a
              href={buildTurboismHomeUrl(language)}
              target="_blank"
              rel="noreferrer"
              className="tb-focus-ring rounded-sm font-semibold text-[var(--tb-violet)] underline underline-offset-2 hover:text-[var(--tb-deep)]"
            >
              {copy.installTurboismLink}
            </a>
          }
        >
          <span>{copy.openInTurboismHint}</span>
        </StatusBanner>
      )}
      {likeError && (
        <StatusBanner
          tone="error"
          density="compact"
          onDismiss={() => onDismissLikeError?.(plugin.id)}
          dismissLabel={copy.dismissLikeError}
          returnFocusRef={likeButtonRef}
          className="mt-3"
          actions={
            <button
              type="button"
              onClick={() => onToggleLike?.(plugin.id)}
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
    </article>
  );
}
