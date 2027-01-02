"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowDown,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  ArrowUpRight,
  Check,
  ChevronDown,
  Download,
  Heart,
  Loader2,
  PlusCircle,
  RotateCw,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from "lucide-react";
import { Popover } from "@base-ui/react/popover";
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  DirectoryListingEntry,
  DirectoryPagePayload,
  DirectorySortOption,
  PluginRuntime,
  PluginTrust,
} from "@/lib/directory";
import { buildDirectoryApiQueryString, fetchDirectoryPage } from "@/lib/directory-query-client";
import {
  type PluginMetricCounts,
  fetchPluginMetrics,
  formatMetricCount,
  formatRatingAverage,
  hasClientLikeIdentity,
  togglePluginLikeRequest,
  trackPluginDownload,
} from "@/lib/metrics/client";
import {
  AUTH_SESSION_SYNCED_EVENT,
  type AuthSessionSyncedDetail,
  getLastKnownAuthIdentityKey,
  getLastKnownAuthenticated,
  hasKnownAuthSession,
} from "@/lib/auth/client";
import { OFFICIAL_CATEGORIES } from "@/lib/catalog-v2/categories.mjs";
import {
  DIRECTORY_PAGE_SIZE,
  DIRECTORY_REPORT_URL,
  type LikedSyncEvent,
  type LikedSyncStatus,
  type PermissionAccessFilter,
  buildPluginDetailHref,
  collectAvailableCubismVersions,
  collectCategoryCounts,
  collectCubismMinorCounts,
  collectFacetTagCounts,
  filterPlugins,
  formatFrameworkRequirement,
  normalizeDirectoryPage,
  normalizeDirectorySort,
  normalizePermissionAccessParam,
  normalizePermissionNamespaceParams,
  normalizeTurboismApiParam,
  paginateDirectoryItems,
  resolveDirectoryAuthSyncAction,
  resolveLocalizedPlugin,
  shouldAutoSyncLikedMetrics,
  sortPlugins,
  transitionLikedSyncStatus,
} from "@/lib/directory-view.mjs";
import {
  SYSTEM_PERMISSION_NAMESPACES,
  type SystemPermissionNamespace,
} from "@/lib/permissions/taxonomy.mjs";
import { PermissionCardSummaryBadge } from "@/components/permission-list";
import { useLanguage } from "@/components/language-provider";
import {
  type FrameworkChannelHeads,
  PluginLikeButton,
  buildTurboismDocsUrl,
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
import { PLUGIN_CARD_MAX_TILT_DEG, applyTiltVariables, resetTiltVariables } from "@/lib/tilt-3d";
import {
  buildPublisherProfilePath,
  resolvePluginPublisherSlug,
} from "@/lib/submissions/slug-namespace.mjs";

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

type ActiveFilterChipKind =
  | "query"
  | "liked"
  | "trust"
  | "runtime"
  | "access"
  | "permission"
  | "cubism"
  | "turboismApi"
  | "author"
  | "license"
  | "category"
  | "tag";

interface ActiveFilterChipItem {
  key: string;
  kind: ActiveFilterChipKind;
  value?: string;
  label: string;
  removeLabel: string;
}

type PendingFocusTarget =
  | { kind: "chip"; removedKey: string; nextKey: string; scope: "bar" | "empty" }
  | { kind: "filter-trigger"; removedKey?: string }
  | { kind: "plugin-like"; removedPluginId: string; nextPluginId: string | null };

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
  initialPage,
  frameworkChannels = {},
  initialMetrics = {},
  header,
  headingId = "directory-heading",
  hideSourceFilter = false,
  currentPublisherSlug = null,
  onMetricsChange,
}: {
  plugins?: DirectoryListingEntry[];
  initialPage?: DirectoryPagePayload;
  frameworkChannels?: FrameworkChannelHeads;
  initialMetrics?: Record<string, PluginMetricCounts>;
  header?: ReactNode;
  headingId?: string;
  hideSourceFilter?: boolean;
  currentPublisherSlug?: string | null;
  onMetricsChange?: (metrics: Record<string, PluginMetricCounts>) => void;
}) {
  const isServerPaginated = initialPage !== undefined;
  const seedMetrics = useMemo(
    () => (initialPage ? initialPage.metrics : initialMetrics),
    [initialPage, initialMetrics],
  );
  const { copy, catalogLocale, language } = useLanguage();
  const normalizedCurrentPublisherSlug =
    typeof currentPublisherSlug === "string" && currentPublisherSlug.trim()
      ? currentPublisherSlug.trim()
      : null;
  const returnBasePath = normalizedCurrentPublisherSlug
    ? buildPublisherProfilePath(normalizedCurrentPublisherSlug)
    : null;
  const searchParams = useSearchParams();
  const [metricsById, setMetricsById] = useState<Record<string, PluginMetricCounts>>(seedMetrics);
  const [sortMetricsSnapshot, setSortMetricsSnapshot] =
    useState<Record<string, PluginMetricCounts>>(seedMetrics);
  const metricsByIdRef = useRef<Record<string, PluginMetricCounts>>(metricsById);
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [likedSyncStatus, setLikedSyncStatus] = useState<LikedSyncStatus>("idle");
  const likedSyncStatusRef = useRef<LikedSyncStatus>("idle");
  const activeMetricsControllerRef = useRef<AbortController | null>(null);
  const activeDirectoryControllerRef = useRef<AbortController | null>(null);
  const [serverPageState, setServerPageState] = useState<{
    status: "idle" | "loading" | "ready" | "error";
    queryKey: string;
    data: DirectoryPagePayload | null;
  }>({
    status: "idle",
    queryKey: "",
    data: null,
  });
  const [serverRefreshNonce, setServerRefreshNonce] = useState(0);
  const hasKnownAuthStateRef = useRef<boolean>(hasKnownAuthSession());
  const wasAuthenticatedRef = useRef<boolean>(getLastKnownAuthenticated());
  const lastAuthIdentityRef = useRef<string | null>(getLastKnownAuthIdentityKey());
  const [togglingLikeId, setTogglingLikeId] = useState<string | null>(null);
  const [likeErrorById, setLikeErrorById] = useState<Record<string, boolean>>({});
  const likedOnly = searchParams.get("liked") === "1";
  const likedSyncPending =
    likedOnly && (likedSyncStatus === "idle" || likedSyncStatus === "loading");
  const likedSyncError = likedOnly && likedSyncStatus === "error";

  useEffect(() => {
    metricsByIdRef.current = metricsById;
    onMetricsChange?.(metricsById);
  }, [metricsById, onMetricsChange]);

  const hasInitialMetrics = Object.keys(seedMetrics).length > 0;

  const applyLikedSyncEvent = useCallback((event: LikedSyncEvent, aborted = false) => {
    const nextStatus = transitionLikedSyncStatus(likedSyncStatusRef.current, event, { aborted });
    likedSyncStatusRef.current = nextStatus;
    setLikedSyncStatus(nextStatus);
  }, []);

  const syncMetrics = useCallback(() => {
    activeMetricsControllerRef.current?.abort();
    const controller = new AbortController();
    activeMetricsControllerRef.current = controller;
    applyLikedSyncEvent("start");
    void fetchPluginMetrics(controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        if (activeMetricsControllerRef.current === controller) {
          activeMetricsControllerRef.current = null;
        }
        setMetricsById((prev) => ({ ...prev, ...payload.metrics }));
        if (!hasInitialMetrics) {
          setSortMetricsSnapshot((prev) => ({ ...prev, ...payload.metrics }));
        }
        setLikedIds(new Set(payload.likedIds));
        applyLikedSyncEvent("success");
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        if (activeMetricsControllerRef.current === controller) {
          activeMetricsControllerRef.current = null;
        }
        // Keep SSR metrics when client refresh fails, and expose an explicit error state.
        applyLikedSyncEvent("error");
      });
  }, [applyLikedSyncEvent, hasInitialMetrics]);

  useEffect(() => {
    if (
      shouldAutoSyncLikedMetrics({
        status: likedSyncStatusRef.current,
        hasInitialMetrics,
        hasClientLikeIdentity: hasClientLikeIdentity(),
        isAuthenticated: getLastKnownAuthenticated(),
        likedOnly,
      })
    ) {
      syncMetrics();
    }
  }, [hasInitialMetrics, likedOnly, syncMetrics]);

  useEffect(() => {
    const handleAuthSessionSync = (event: Event) => {
      const detail = (event as CustomEvent<Partial<AuthSessionSyncedDetail>>).detail;
      const authenticated = Boolean(detail?.authenticated);
      const identityKey =
        typeof detail?.identityKey === "string" && detail.identityKey.length > 0
          ? detail.identityKey
          : authenticated
            ? "__authenticated__"
            : null;
      const wasKnown = hasKnownAuthStateRef.current;
      const wasAuthenticated = wasAuthenticatedRef.current;
      const previousIdentityKey = lastAuthIdentityRef.current;

      hasKnownAuthStateRef.current = true;
      wasAuthenticatedRef.current = authenticated;
      lastAuthIdentityRef.current = identityKey;

      const decision = resolveDirectoryAuthSyncAction({
        status: likedSyncStatusRef.current,
        wasKnown,
        wasAuthenticated,
        previousIdentityKey,
        authenticated,
        identityKey,
        hasClientLikeIdentity: hasClientLikeIdentity(),
        isServerPaginated,
        likedOnly,
      });

      if (decision.action === "sync") {
        syncMetrics();
      } else if (decision.action === "signed-out") {
        activeMetricsControllerRef.current?.abort();
        activeMetricsControllerRef.current = null;
        setLikedIds((prev) => (prev.size === 0 ? prev : new Set()));
        applyLikedSyncEvent("signed-out");
      }

      if (decision.refreshServerPage) {
        setServerRefreshNonce((prev) => prev + 1);
      }
    };

    window.addEventListener(AUTH_SESSION_SYNCED_EVENT, handleAuthSessionSync);
    return () => {
      window.removeEventListener(AUTH_SESSION_SYNCED_EVENT, handleAuthSessionSync);
    };
  }, [applyLikedSyncEvent, isServerPaginated, likedOnly, syncMetrics]);

  useEffect(() => {
    return () => {
      activeMetricsControllerRef.current?.abort();
      activeMetricsControllerRef.current = null;
      activeDirectoryControllerRef.current?.abort();
      activeDirectoryControllerRef.current = null;
      if (likedSyncStatusRef.current === "loading") {
        likedSyncStatusRef.current = "idle";
      }
    };
  }, []);

  const handleTrackDownload = useCallback((pluginId: string, version: string) => {
    setMetricsById((prev) => {
      const current = prev[pluginId] ?? { downloads: 0, likes: 0 };
      return {
        ...prev,
        [pluginId]: { ...current, downloads: current.downloads + 1 },
      };
    });
    void trackPluginDownload(pluginId, version).then((updated) => {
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

  const authorParam = searchParams.get("author") || null;
  const licenseParam = searchParams.get("license") || null;
  const categoryParam = searchParams.get("category") || null;
  const tagParams = useMemo(() => normalizeTagParams(searchParams.getAll("tag")), [searchParams]);
  const trustParam = normalizeTrustParam(searchParams.get("trust"));
  const runtimeParam = normalizeRuntimeParam(searchParams.get("runtime"));
  const accessParam = normalizePermissionAccessParam(searchParams.get("access"));
  const permParams = useMemo(
    () => normalizePermissionNamespaceParams(searchParams.getAll("perm")),
    [searchParams],
  );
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
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchClearButtonRef = useRef<HTMLButtonElement | null>(null);
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null);
  const turboismApiInputRef = useRef<HTMLInputElement | null>(null);
  const tagSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeBarChipRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const emptyChipRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const emptyResetButtonRef = useRef<HTMLButtonElement | null>(null);
  const pluginLikeButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusTargetRef = useRef<PendingFocusTarget | null>(null);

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
    const shouldRestoreSearchInputFocus =
      searchClearButtonRef.current !== null &&
      document.activeElement === searchClearButtonRef.current;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setQuery("");
    setPendingSearchResetFromQ(null);
    setSortMetricsSnapshot(metricsByIdRef.current);
    replaceQueryInUrl("");
    if (shouldRestoreSearchInputFocus) {
      searchInputRef.current?.focus();
    }
  }, [replaceQueryInUrl]);

  const clearAllFilters = () => {
    if (!filterOpen) {
      pendingFocusTargetRef.current = { kind: "filter-trigger" };
    }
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
  const selectedAccess = accessParam;
  const selectedPermNamespaces = permParams;
  const selectedPermNamespaceSet = useMemo(
    () => new Set<SystemPermissionNamespace>(selectedPermNamespaces),
    [selectedPermNamespaces],
  );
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
  const selectedSortFieldLabel =
    sortFieldOptions.find((option) => option.value === selectedSortField)?.label ??
    copy.sortFieldPublished;
  const selectedSortDirectionLabel =
    selectedSortDirection === "asc" ? copy.sortAscending : copy.sortDescending;
  const SortDirectionIcon =
    selectedSortDirection === "asc" ? ArrowUpNarrowWide : ArrowDownWideNarrow;
  const sortTriggerAriaLabel = `${copy.sortByLabel}: ${selectedSortFieldLabel} · ${selectedSortDirectionLabel}`;
  const applySort = (field: string, direction: "asc" | "desc") => {
    const nextSort = normalizeSortParam(`${field}-${direction}`);
    updateParam("sort", nextSort === "published-desc" ? null : nextSort);
  };
  const trimmedQuery = query.trim();
  const trimmedTurboismApiInput = turboismApiInput.trim();
  const normalizedTurboismApiInput = normalizeTurboismApiParam(trimmedTurboismApiInput);
  const isTurboismApiInvalid =
    trimmedTurboismApiInput.length > 0 && normalizedTurboismApiInput === null;

  const committedQuery = qParam.trim();
  const isPendingSearchReset =
    pendingSearchResetFromQ !== null &&
    pendingSearchResetFromQ === committedQuery &&
    trimmedQuery !== committedQuery;
  const requestedPage = isPendingSearchReset ? FIRST_PAGE : pageParam;

  const isDefaultServerView =
    isServerPaginated &&
    !committedQuery &&
    !likedOnly &&
    !selectedCategory &&
    selectedTags.length === 0 &&
    !selectedAuthor &&
    !selectedLicense &&
    !selectedTrust &&
    !selectedRuntime &&
    !selectedAccess &&
    selectedPermNamespaces.length === 0 &&
    !selectedCubism &&
    !selectedCubismVersion &&
    !selectedTurboismApi &&
    selectedSort === "published-desc" &&
    requestedPage === FIRST_PAGE;

  const serverQueryKey = useMemo(
    () =>
      isServerPaginated && !isDefaultServerView
        ? buildDirectoryApiQueryString({
            q: committedQuery,
            category: selectedCategory,
            tags: selectedTags,
            author: selectedAuthor,
            license: selectedLicense,
            trust: selectedTrust,
            runtime: selectedRuntime,
            access: selectedAccess,
            perms: selectedPermNamespaces,
            cubism: selectedCubism,
            cubismVersion: selectedCubismVersion,
            turboismApi: selectedTurboismApi,
            sort: selectedSort,
            page: requestedPage,
            locale: catalogLocale,
            liked: likedOnly,
          })
        : "",
    [
      isServerPaginated,
      isDefaultServerView,
      committedQuery,
      selectedCategory,
      selectedTags,
      selectedAuthor,
      selectedLicense,
      selectedTrust,
      selectedRuntime,
      selectedAccess,
      selectedPermNamespaces,
      selectedCubism,
      selectedCubismVersion,
      selectedTurboismApi,
      selectedSort,
      requestedPage,
      catalogLocale,
      likedOnly,
    ],
  );

  const serverRequestKey = serverQueryKey ? `${serverQueryKey}#${serverRefreshNonce}` : "";

  useEffect(() => {
    if (!isServerPaginated) return;
    if (isDefaultServerView) {
      activeDirectoryControllerRef.current?.abort();
      activeDirectoryControllerRef.current = null;
      return;
    }
    if (isPendingSearchReset) return;

    activeDirectoryControllerRef.current?.abort();
    const controller = new AbortController();
    activeDirectoryControllerRef.current = controller;

    void fetchDirectoryPage(
      {
        q: committedQuery,
        category: selectedCategory,
        tags: selectedTags,
        author: selectedAuthor,
        license: selectedLicense,
        trust: selectedTrust,
        runtime: selectedRuntime,
        access: selectedAccess,
        perms: selectedPermNamespaces,
        cubism: selectedCubism,
        cubismVersion: selectedCubismVersion,
        turboismApi: selectedTurboismApi,
        sort: selectedSort,
        page: requestedPage,
        locale: catalogLocale,
        liked: likedOnly,
      },
      controller.signal,
    )
      .then((payload) => {
        if (controller.signal.aborted) return;
        if (activeDirectoryControllerRef.current === controller) {
          activeDirectoryControllerRef.current = null;
        }
        setServerPageState({
          status: "ready",
          queryKey: serverRequestKey,
          data: payload,
        });
        setMetricsById((prev) => ({ ...prev, ...payload.metrics }));
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        if (activeDirectoryControllerRef.current === controller) {
          activeDirectoryControllerRef.current = null;
        }
        setServerPageState((prev) => ({
          status: "error",
          queryKey: serverRequestKey,
          data: prev.data,
        }));
      });

    return () => {
      controller.abort();
      if (activeDirectoryControllerRef.current === controller) {
        activeDirectoryControllerRef.current = null;
      }
    };
  }, [
    isServerPaginated,
    isDefaultServerView,
    isPendingSearchReset,
    serverRequestKey,
    committedQuery,
    selectedCategory,
    selectedTags,
    selectedAuthor,
    selectedLicense,
    selectedTrust,
    selectedRuntime,
    selectedAccess,
    selectedPermNamespaces,
    selectedCubism,
    selectedCubismVersion,
    selectedTurboismApi,
    selectedSort,
    requestedPage,
    catalogLocale,
    likedOnly,
  ]);

  const retryServerPage = useCallback(() => {
    setServerRefreshNonce((prev) => prev + 1);
  }, []);

  const activeServerPage = isServerPaginated
    ? isDefaultServerView
      ? initialPage
      : (serverPageState.data ?? initialPage)
    : null;
  const serverHasFreshData =
    !isServerPaginated ||
    isDefaultServerView ||
    (serverPageState.status === "ready" && serverPageState.queryKey === serverRequestKey);
  const serverPageError =
    isServerPaginated &&
    !isDefaultServerView &&
    serverPageState.status === "error" &&
    serverPageState.queryKey === serverRequestKey;
  const serverPageLoading =
    isServerPaginated && !isDefaultServerView && !serverPageError && !serverHasFreshData;

  const stableFrameworkApi = normalizeTurboismApiParam(frameworkChannels.stable ?? null);
  const localCubismMinorCounts = useMemo(
    () => (isServerPaginated ? [] : collectCubismMinorCounts(plugins)),
    [isServerPaginated, plugins],
  );
  const cubismMinorCounts = activeServerPage
    ? activeServerPage.facets.cubismMinorCounts
    : localCubismMinorCounts;
  const localAvailableCubismVersions = useMemo(
    () => (isServerPaginated ? [] : collectAvailableCubismVersions(plugins)),
    [isServerPaginated, plugins],
  );
  const availableCubismVersions = activeServerPage
    ? activeServerPage.facets.availableCubismVersions
    : localAvailableCubismVersions;
  const cubismVersionOptions = useMemo(() => {
    if (!selectedCubismVersion || availableCubismVersions.includes(selectedCubismVersion)) {
      return availableCubismVersions;
    }
    return [selectedCubismVersion, ...availableCubismVersions];
  }, [availableCubismVersions, selectedCubismVersion]);

  const localLikedPluginCount = useMemo(
    () =>
      isServerPaginated
        ? 0
        : plugins.reduce((count, plugin) => count + (likedIds.has(plugin.id) ? 1 : 0), 0),
    [isServerPaginated, plugins, likedIds],
  );
  const likedPluginCount = isServerPaginated ? likedIds.size : localLikedPluginCount;

  const categoryBasePlugins = useMemo(
    () =>
      isServerPaginated
        ? []
        : filterPlugins(
            plugins,
            deferredQuery,
            selectedTags,
            null,
            catalogLocale,
            selectedAuthor,
            selectedLicense,
            selectedTrust,
            selectedRuntime,
            {
              cubismVersion: selectedCubismVersion,
              selectedCubism,
              turboismApi: selectedTurboismApi,
              likedOnly,
              likedIds,
              permissionAccess: selectedAccess,
              permissionNamespaces: selectedPermNamespaces,
            },
          ),
    [
      isServerPaginated,
      plugins,
      deferredQuery,
      selectedTags,
      catalogLocale,
      selectedAuthor,
      selectedLicense,
      selectedTrust,
      selectedRuntime,
      selectedAccess,
      selectedPermNamespaces,
      selectedCubism,
      selectedCubismVersion,
      selectedTurboismApi,
      likedOnly,
      likedIds,
    ],
  );

  const filteredPlugins = useMemo(
    () =>
      isServerPaginated
        ? []
        : selectedCategory
          ? categoryBasePlugins.filter((plugin) => plugin.category === selectedCategory)
          : categoryBasePlugins,
    [isServerPaginated, categoryBasePlugins, selectedCategory],
  );

  const permissionAccessBasePlugins = useMemo(
    () =>
      isServerPaginated
        ? []
        : filterPlugins(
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
              likedOnly,
              likedIds,
            },
          ),
    [
      isServerPaginated,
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
      likedOnly,
      likedIds,
    ],
  );

  const localPermissionAccessCounts = useMemo(() => {
    if (isServerPaginated) {
      return { all: 0, editorOnly: 0, system: 0 };
    }
    let editorOnly = 0;
    let system = 0;
    for (const plugin of permissionAccessBasePlugins) {
      if (plugin.permissionSummary?.hasSystemAccess) {
        system += 1;
      } else {
        editorOnly += 1;
      }
    }
    return {
      all: permissionAccessBasePlugins.length,
      editorOnly,
      system,
    };
  }, [isServerPaginated, permissionAccessBasePlugins]);

  const permissionAccessCounts = activeServerPage
    ? activeServerPage.facets.permissionAccessCounts
    : localPermissionAccessCounts;

  const localPermissionNamespaceCounts = useMemo(() => {
    if (isServerPaginated) {
      return SYSTEM_PERMISSION_NAMESPACES.map((namespace) => ({ namespace, count: 0 }));
    }
    const basePool =
      selectedPermNamespaces.length > 0
        ? filteredPlugins
        : selectedAccess === "editor-only"
          ? []
          : permissionAccessBasePlugins;
    return SYSTEM_PERMISSION_NAMESPACES.map((namespace) => {
      const count = basePool.reduce(
        (acc, plugin) =>
          acc + (plugin.permissionSummary?.systemNamespaces?.includes(namespace) ? 1 : 0),
        0,
      );
      return { namespace, count };
    });
  }, [
    isServerPaginated,
    filteredPlugins,
    permissionAccessBasePlugins,
    selectedAccess,
    selectedPermNamespaces.length,
  ]);

  const permissionNamespaceCounts = activeServerPage
    ? activeServerPage.facets.permissionNamespaceCounts
    : localPermissionNamespaceCounts;

  const localCategoryCounts = useMemo(
    () => (isServerPaginated ? [] : collectCategoryCounts(categoryBasePlugins)),
    [isServerPaginated, categoryBasePlugins],
  );
  const categoryCounts = activeServerPage
    ? activeServerPage.facets.categoryCounts
    : localCategoryCounts;
  const allCategoriesCount = activeServerPage
    ? activeServerPage.facets.allCategoriesCount
    : categoryBasePlugins.length;
  const categoryBarItems = useMemo(() => {
    const countByCategory = new Map(categoryCounts.map(({ category, count }) => [category, count]));
    const items: Array<{ category: string; count: number }> = OFFICIAL_CATEGORIES.map(
      (category) => ({
        category,
        count: countByCategory.get(category) ?? 0,
      }),
    );
    const seen = new Set<string>(OFFICIAL_CATEGORIES);
    for (const entry of categoryCounts) {
      if (!seen.has(entry.category)) {
        seen.add(entry.category);
        items.push(entry);
      }
    }
    if (selectedCategory && !seen.has(selectedCategory)) {
      items.push({ category: selectedCategory, count: 0 });
    }
    return items;
  }, [categoryCounts, selectedCategory]);

  const localTagCounts = useMemo(
    () => (isServerPaginated ? [] : collectFacetTagCounts(plugins, filteredPlugins, selectedTags)),
    [isServerPaginated, plugins, filteredPlugins, selectedTags],
  );
  const tagCounts = activeServerPage ? activeServerPage.facets.tagCounts : localTagCounts;
  const availableTagCount = useMemo(
    () => tagCounts.reduce((acc, item) => acc + (item.count > 0 ? 1 : 0), 0),
    [tagCounts],
  );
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

  const selectAccess = (nextAccess: PermissionAccessFilter | null) => {
    updateParams({
      access: nextAccess,
      ...(nextAccess === "editor-only" ? { perm: null } : {}),
    });
  };

  const togglePermNamespace = (namespace: SystemPermissionNamespace) => {
    const nextPerms = selectedPermNamespaceSet.has(namespace)
      ? selectedPermNamespaces.filter((item) => item !== namespace)
      : [...selectedPermNamespaces, namespace];
    updateParams({
      perm: nextPerms.length > 0 ? nextPerms : null,
      ...(selectedAccess === "editor-only" && nextPerms.length > 0 ? { access: null } : {}),
    });
  };

  const removePermNamespace = (namespace: string) => {
    const nextPerms = selectedPermNamespaces.filter((item) => item !== namespace);
    updateParam("perm", nextPerms.length > 0 ? nextPerms : null);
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
        likedOnly,
        selectedTags,
        selectedCategory,
        selectedAuthor,
        selectedLicense,
        selectedTrust,
        selectedRuntime,
        selectedAccess,
        selectedPermNamespaces,
        selectedCubism,
        selectedCubismVersion,
        selectedTurboismApi,
      ]),
    [
      selectedSort,
      trimmedQuery,
      likedOnly,
      selectedTags,
      selectedCategory,
      selectedAuthor,
      selectedLicense,
      selectedTrust,
      selectedRuntime,
      selectedAccess,
      selectedPermNamespaces,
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

  const sortedPlugins = useMemo(
    () =>
      isServerPaginated
        ? []
        : sortPlugins(filteredPlugins, selectedSort, {
            metricsById: sortMetricsSnapshot,
            locale: catalogLocale,
          }),
    [isServerPaginated, filteredPlugins, selectedSort, sortMetricsSnapshot, catalogLocale],
  );

  const localPaginated = useMemo(
    () =>
      isServerPaginated
        ? null
        : paginateDirectoryItems(sortedPlugins, requestedPage, DIRECTORY_PAGE_SIZE),
    [isServerPaginated, sortedPlugins, requestedPage],
  );

  const paginated = useMemo(() => {
    if (activeServerPage) {
      const items =
        likedOnly && likedSyncStatus === "synced"
          ? activeServerPage.items.filter((plugin) => likedIds.has(plugin.id))
          : activeServerPage.items;
      return {
        ...activeServerPage.pagination,
        items,
      };
    }
    return localPaginated!;
  }, [activeServerPage, likedIds, likedOnly, likedSyncStatus, localPaginated]);

  // Normalizes invalid or out-of-range page query params in place without adding history entries.
  useEffect(() => {
    if (isPendingSearchReset || rawPageParam === null) return;
    if (isServerPaginated && !serverHasFreshData) return;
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
  }, [isPendingSearchReset, isServerPaginated, paginated.page, rawPageParam, serverHasFreshData]);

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

  const sharedPaginationLabels = useMemo(
    () => ({
      previousPage: copy.paginationPrevious,
      nextPage: copy.paginationNext,
      pageLabel: copy.paginationPageLabel,
      pageStatus: copy.paginationPageStatus,
      rangeSummary: copy.paginationRangeSummary,
    }),
    [
      copy.paginationPrevious,
      copy.paginationNext,
      copy.paginationPageLabel,
      copy.paginationPageStatus,
      copy.paginationRangeSummary,
    ],
  );

  const topPaginationLabels = useMemo(
    () => ({
      ...sharedPaginationLabels,
      navLabel: copy.paginationTopNavLabel,
    }),
    [sharedPaginationLabels, copy.paginationTopNavLabel],
  );

  const bottomPaginationLabels = useMemo(
    () => ({
      ...sharedPaginationLabels,
      navLabel: copy.paginationBottomNavLabel,
    }),
    [sharedPaginationLabels, copy.paginationBottomNavLabel],
  );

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

  const localResolvedAuthorPublisherSlug = useMemo(() => {
    if (isServerPaginated || !selectedAuthor) return null;
    const authorMatches = filterPlugins(plugins, "", null, null, catalogLocale, selectedAuthor);
    const slugs = new Set<string>();
    for (const plugin of authorMatches) {
      const slug =
        plugin.publisherSlug ??
        resolvePluginPublisherSlug(plugin, plugin.verifiedOwnerLogin ?? null);
      if (slug) slugs.add(slug);
    }
    return slugs.size === 1 ? ([...slugs][0] ?? null) : null;
  }, [isServerPaginated, plugins, selectedAuthor, catalogLocale]);
  const resolvedAuthorPublisherSlug = activeServerPage
    ? activeServerPage.facets.resolvedAuthorPublisherSlug
    : localResolvedAuthorPublisherSlug;

  const activeFacetCount =
    [
      likedOnly ? "liked" : null,
      hideSourceFilter ? null : selectedTrust,
      selectedRuntime,
      selectedAccess,
      selectedCubism,
      selectedCubismVersion,
      selectedTurboismApi,
      selectedAuthor,
      selectedLicense,
    ].filter(Boolean).length +
    selectedTags.length +
    selectedPermNamespaces.length;

  const activeFilterChips: ActiveFilterChipItem[] = [
    ...(trimmedQuery
      ? [
          {
            key: "query",
            kind: "query" as const,
            label: `${copy.searchFilterLabel}: ${trimmedQuery}`,
            removeLabel: copy.removeFilterLabel.replace("{filter}", copy.searchFilterLabel),
          },
        ]
      : []),
    ...(likedOnly
      ? [
          {
            key: "liked",
            kind: "liked" as const,
            label: copy.likedOnlyFilterLabel,
            removeLabel: copy.removeFilterLabel.replace("{filter}", copy.likedOnlyFilterLabel),
          },
        ]
      : []),
    ...(selectedTrust
      ? [
          {
            key: "trust",
            kind: "trust" as const,
            label: `${copy.sourceFilterLabel}: ${selectedTrust === "official" ? copy.official : copy.reviewed}`,
            removeLabel: copy.removeFilterLabel.replace("{filter}", copy.sourceFilterLabel),
          },
        ]
      : []),
    ...(selectedRuntime
      ? [
          {
            key: "runtime",
            kind: "runtime" as const,
            label: `${copy.runtimeFilterLabel}: ${selectedRuntime === "python" ? copy.runtimePython : copy.runtimeJava}`,
            removeLabel: copy.removeFilterLabel.replace("{filter}", copy.runtimeFilterLabel),
          },
        ]
      : []),
    ...(selectedAccess
      ? [
          {
            key: "access",
            kind: "access" as const,
            label: `${copy.permissionFilterLabel}: ${selectedAccess === "editor-only" ? copy.permissionAccessEditorOnly : copy.permissionAccessSystem}`,
            removeLabel: copy.removeFilterLabel.replace("{filter}", copy.permissionFilterLabel),
          },
        ]
      : []),
    ...selectedPermNamespaces.map((namespace) => {
      const nsLabel = copy.permissionNamespaceShortLabels[namespace] ?? namespace;
      return {
        key: `permission:${namespace}`,
        kind: "permission" as const,
        value: namespace,
        label: `${copy.permissionNamespaceFilterLabel}: ${nsLabel}`,
        removeLabel: copy.removeFilterLabel.replace(
          "{filter}",
          `${copy.permissionNamespaceFilterLabel}: ${nsLabel}`,
        ),
      };
    }),
    ...(selectedCubism || selectedCubismVersion
      ? [
          {
            key: "cubism",
            kind: "cubism" as const,
            label: `${copy.cubismVersionFilterLabel}: ${selectedCubism ? `Cubism ${selectedCubism}` : selectedCubismVersion}`,
            removeLabel: copy.removeFilterLabel.replace("{filter}", copy.cubismVersionFilterLabel),
          },
        ]
      : []),
    ...(selectedTurboismApi
      ? [
          {
            key: "turboismApi",
            kind: "turboismApi" as const,
            label: `${copy.turboismApiFilterLabel}: ${selectedTurboismApi}`,
            removeLabel: copy.removeFilterLabel.replace("{filter}", copy.turboismApiFilterLabel),
          },
        ]
      : []),
    ...(selectedAuthor
      ? [
          {
            key: "author",
            kind: "author" as const,
            label: `${copy.authorFilterLabel}: ${selectedAuthor}`,
            removeLabel: copy.removeFilterLabel.replace("{filter}", copy.authorFilterLabel),
          },
        ]
      : []),
    ...(selectedLicense
      ? [
          {
            key: "license",
            kind: "license" as const,
            label: `${copy.licenseFilterLabel}: ${selectedLicense}`,
            removeLabel: copy.removeFilterLabel.replace("{filter}", copy.licenseFilterLabel),
          },
        ]
      : []),
    ...(selectedCategory
      ? [
          {
            key: "category",
            kind: "category" as const,
            label: `${copy.categoryLabel}: ${copy.categoryNames[selectedCategory] ?? selectedCategory}`,
            removeLabel: copy.removeFilterLabel.replace("{filter}", copy.categoryLabel),
          },
        ]
      : []),
    ...selectedTags.map((tag) => ({
      key: `tag:${tag}`,
      kind: "tag" as const,
      value: tag,
      label: `${copy.tagFilterLabel}: ${tag}`,
      removeLabel: copy.removeFilterLabel.replace("{filter}", `${copy.tagFilterLabel}: ${tag}`),
    })),
  ];

  const setActiveBarChipRef = useCallback((key: string, node: HTMLButtonElement | null) => {
    if (node) {
      activeBarChipRefs.current.set(key, node);
    } else {
      activeBarChipRefs.current.delete(key);
    }
  }, []);

  const setEmptyChipRef = useCallback((key: string, node: HTMLButtonElement | null) => {
    if (node) {
      emptyChipRefs.current.set(key, node);
    } else {
      emptyChipRefs.current.delete(key);
    }
  }, []);

  const setPluginLikeButtonRef = useCallback((pluginId: string, node: HTMLButtonElement | null) => {
    if (node) {
      pluginLikeButtonRefs.current.set(pluginId, node);
    } else {
      pluginLikeButtonRefs.current.delete(pluginId);
    }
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
      if (likedOnly && wasLiked) {
        const currentIndex = paginated.items.findIndex((item) => item.id === pluginId);
        if (currentIndex !== -1) {
          const remaining = paginated.items.filter((item) => item.id !== pluginId);
          const nextPlugin =
            remaining.length > 0 ? remaining[Math.min(currentIndex, remaining.length - 1)] : null;
          pendingFocusTargetRef.current = {
            kind: "plugin-like",
            removedPluginId: pluginId,
            nextPluginId: nextPlugin?.id ?? null,
          };
        }
      }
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
          if (isServerPaginated && likedOnly && !updated.liked) {
            setServerRefreshNonce((prev) => prev + 1);
          }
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
    [isServerPaginated, likedIds, likedOnly, metricsById, paginated.items, togglingLikeId],
  );

  const handleRemoveActiveFilter = (item: ActiveFilterChipItem, scope: "bar" | "empty" = "bar") => {
    const currentIndex = activeFilterChips.findIndex((chip) => chip.key === item.key);
    if (currentIndex !== -1) {
      const remaining = activeFilterChips.filter((chip) => chip.key !== item.key);
      if (remaining.length > 0) {
        const nextChip = remaining[Math.min(currentIndex, remaining.length - 1)];
        pendingFocusTargetRef.current = {
          kind: "chip",
          removedKey: item.key,
          nextKey: nextChip.key,
          scope,
        };
      } else {
        pendingFocusTargetRef.current = {
          kind: "filter-trigger",
          removedKey: item.key,
        };
      }
    }
    switch (item.kind) {
      case "query":
        clearSearchQuery();
        break;
      case "liked":
        updateParam("liked", null);
        break;
      case "trust":
        updateParam("trust", null);
        break;
      case "runtime":
        updateParam("runtime", null);
        break;
      case "access":
        updateParam("access", null);
        break;
      case "permission":
        if (item.value) removePermNamespace(item.value);
        break;
      case "cubism":
        updateParams({ cubism: null, cubismVersion: null });
        break;
      case "turboismApi":
        handleTurboismApiInputChange("");
        break;
      case "author":
        updateParam("author", null);
        break;
      case "license":
        updateParam("license", null);
        break;
      case "category":
        updateParam("category", null);
        break;
      case "tag":
        if (item.value) removeTag(item.value);
        break;
    }
  };

  const hasActiveFilters = Boolean(
    trimmedQuery ||
    likedOnly ||
    selectedAuthor ||
    selectedLicense ||
    selectedCategory ||
    selectedTags.length > 0 ||
    selectedTrust ||
    selectedRuntime ||
    selectedAccess ||
    selectedPermNamespaces.length > 0 ||
    selectedCubism ||
    selectedCubismVersion ||
    selectedTurboismApi,
  );
  const activeFilterKeys = activeFilterChips.map((chip) => chip.key).join("|");
  const currentPagePluginIdsKey = paginated.items.map((plugin) => plugin.id).join("|");

  useEffect(() => {
    const target = pendingFocusTargetRef.current;
    if (!target) return;

    if (target.kind === "plugin-like") {
      const currentPluginIds = currentPagePluginIdsKey ? currentPagePluginIdsKey.split("|") : [];
      if (currentPluginIds.includes(target.removedPluginId)) {
        return;
      }
      const nextLikeButton = target.nextPluginId
        ? pluginLikeButtonRefs.current.get(target.nextPluginId)
        : undefined;
      const lastPluginId =
        currentPluginIds.length > 0 ? currentPluginIds[currentPluginIds.length - 1] : null;
      const fallbackLikeButton = lastPluginId
        ? pluginLikeButtonRefs.current.get(lastPluginId)
        : undefined;
      const focusTarget =
        nextLikeButton ??
        fallbackLikeButton ??
        emptyChipRefs.current.get("liked") ??
        emptyResetButtonRef.current ??
        resultsTopRef.current ??
        (!filterOpen ? filterTriggerRef.current : null);
      focusTarget?.focus();
      pendingFocusTargetRef.current = null;
      return;
    }

    const currentKeys = activeFilterKeys ? activeFilterKeys.split("|") : [];

    if (target.kind === "chip") {
      if (currentKeys.includes(target.removedKey)) {
        return;
      }
      const nextChipButton =
        target.scope === "empty"
          ? (emptyChipRefs.current.get(target.nextKey) ??
            activeBarChipRefs.current.get(target.nextKey))
          : activeBarChipRefs.current.get(target.nextKey);
      if (nextChipButton) {
        nextChipButton.focus();
      } else if (!filterOpen) {
        filterTriggerRef.current?.focus();
      }
      pendingFocusTargetRef.current = null;
      return;
    }

    if (target.removedKey) {
      if (currentKeys.includes(target.removedKey)) {
        return;
      }
    } else if (hasActiveFilters) {
      return;
    }

    if (!filterOpen) {
      filterTriggerRef.current?.focus();
    }
    pendingFocusTargetRef.current = null;
  }, [activeFilterKeys, currentPagePluginIdsKey, filterOpen, hasActiveFilters]);
  const hasAnyFilter = Boolean(query || hasActiveFilters);
  const totalMatchingCount = paginated.totalItems;
  const liveStatusMessage = serverPageError
    ? copy.directoryPageErrorTitle
    : serverPageLoading
      ? copy.directoryPageLoading
      : likedSyncPending && totalMatchingCount === 0
        ? copy.likedSyncLoading
        : likedSyncError && totalMatchingCount === 0
          ? copy.likedSyncErrorTitle
          : totalMatchingCount === 0
            ? likedOnly && likedPluginCount === 0
              ? copy.noLikedPluginsTitle
              : hasAnyFilter
                ? copy.noMatchTitle
                : copy.emptyTitle
            : paginated.totalPages > FIRST_PAGE
              ? `${copy.paginationRangeSummary
                  .replace("{start}", String(paginated.startItem))
                  .replace("{end}", String(paginated.endItem))
                  .replace("{total}", String(paginated.totalItems))} · ${copy.paginationPageStatus
                  .replace("{page}", String(paginated.page))
                  .replace("{total}", String(paginated.totalPages))}`
              : copy.filteredResultsCount.replace("{count}", String(totalMatchingCount));

  return (
    <section
      className="container mx-auto px-4 md:px-8 max-w-[1540px] pt-24"
      aria-labelledby={headingId}
    >
      {header ?? (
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
      )}
      <div className="relative z-30 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-4">
        <label className="tb-search-field tb-form-control flex items-center gap-3 w-full flex-1 h-11 px-4 rounded-full border bg-white shadow-sm transition-all">
          <Search size={18} className="text-[var(--tb-muted)] shrink-0" />
          <span className="sr-only">{copy.search}</span>
          <input
            ref={searchInputRef}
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
              ref={searchClearButtonRef}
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
          <button
            type="button"
            aria-pressed={likedOnly}
            onClick={() => updateParam("liked", likedOnly ? null : "1")}
            className={`tb-focus-ring inline-flex items-center gap-2 h-11 px-4 rounded-full bg-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              likedOnly
                ? "border-2 border-rose-500 text-rose-700 bg-rose-50/70 shadow-sm"
                : "border border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-rose-400 hover:text-rose-700"
            }`}
          >
            <Heart
              size={15}
              aria-hidden="true"
              className={`shrink-0 ${likedOnly ? "fill-rose-500 text-rose-500" : ""}`}
            />
            <span>{copy.likedFilterLabel}</span>
            {(likedPluginCount > 0 || likedOnly) && (
              <span
                className={`inline-flex items-center justify-center min-w-5 px-1.5 py-0.5 rounded-full font-mono text-xs font-semibold ${
                  likedOnly
                    ? "bg-rose-100 text-rose-700"
                    : "bg-[var(--tb-soft)] text-[var(--tb-violet)]"
                }`}
              >
                {likedPluginCount}
              </span>
            )}
          </button>

          <Popover.Root open={sortOpen} onOpenChange={setSortOpen} modal="trap-focus">
            <Popover.Trigger
              aria-label={sortTriggerAriaLabel}
              className={`tb-focus-ring inline-flex items-center gap-2 h-11 min-w-0 max-w-full px-4 rounded-full bg-white text-sm font-medium transition-colors cursor-pointer ${
                selectedSort !== "published-desc" || sortOpen
                  ? "border-2 border-[var(--tb-violet)] text-[var(--tb-violet)] shadow-sm"
                  : "border border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
              }`}
            >
              <SortDirectionIcon size={16} className="shrink-0" aria-hidden="true" />
              <span className="truncate max-w-[9.5rem] sm:max-w-[12rem]">
                {selectedSortFieldLabel}
              </span>
              <span className="hidden sm:inline shrink-0 text-xs text-[var(--tb-muted)]">
                · {selectedSortDirectionLabel}
              </span>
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
                            className={`tb-focus-ring py-1.5 px-2 rounded-lg text-xs font-medium text-center transition-colors cursor-pointer ${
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
                            className={`tb-focus-ring flex items-center justify-between gap-2 px-3 py-1.5 rounded-full text-xs border transition-colors cursor-pointer ${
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
              ref={filterTriggerRef}
              className={`tb-focus-ring inline-flex items-center gap-2 h-11 px-4 rounded-full bg-white text-sm font-medium transition-colors cursor-pointer ${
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
                      {copy.likedFilterLabel}
                    </div>
                    <button
                      type="button"
                      aria-pressed={likedOnly}
                      onClick={() => updateParam("liked", likedOnly ? null : "1")}
                      className={`tb-focus-ring flex w-full items-center justify-between gap-2 px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                        likedOnly
                          ? "bg-rose-50 border-rose-400 text-rose-700 font-semibold"
                          : "bg-[var(--tb-paper)] border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-rose-300 hover:text-rose-700"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Heart
                          size={14}
                          aria-hidden="true"
                          className={`shrink-0 ${likedOnly ? "fill-rose-500 text-rose-500" : ""}`}
                        />
                        <span>{copy.likedOnlyFilterLabel}</span>
                      </span>
                      <span
                        className={`font-mono text-[11px] ${
                          likedOnly ? "text-rose-700" : "text-[var(--tb-muted)]"
                        }`}
                      >
                        {likedPluginCount}
                      </span>
                    </button>
                  </div>

                  {!hideSourceFilter && (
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
                              className={`tb-focus-ring py-1.5 px-2 rounded-lg text-xs font-medium text-center transition-colors cursor-pointer ${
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
                  )}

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
                            className={`tb-focus-ring py-1.5 px-2 rounded-lg text-xs font-medium text-center transition-colors cursor-pointer ${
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
                      {copy.permissionFilterLabel}
                    </div>
                    <div
                      role="group"
                      aria-label={copy.permissionFilterLabel}
                      className="grid grid-cols-3 gap-1 p-1 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] mb-3"
                    >
                      {(
                        [
                          {
                            value: null,
                            label: copy.permissionAccessAll,
                            count: permissionAccessCounts.all,
                          },
                          {
                            value: "editor-only",
                            label: copy.permissionAccessEditorOnly,
                            count: permissionAccessCounts.editorOnly,
                          },
                          {
                            value: "system",
                            label: copy.permissionAccessSystem,
                            count: permissionAccessCounts.system,
                          },
                        ] as const
                      ).map((option) => {
                        const active = selectedAccess === option.value;
                        return (
                          <button
                            key={option.value ?? "all"}
                            type="button"
                            aria-pressed={active}
                            onClick={() => selectAccess(option.value)}
                            className={`tb-focus-ring flex flex-col items-center justify-center gap-0.5 py-1.5 px-1.5 rounded-lg text-xs font-medium text-center transition-colors cursor-pointer ${
                              active
                                ? option.value === "editor-only"
                                  ? "bg-emerald-50 text-emerald-900 font-semibold shadow-xs"
                                  : option.value === "system"
                                    ? "bg-amber-100 text-amber-950 font-semibold shadow-xs"
                                    : "bg-[var(--tb-soft)] text-[var(--tb-violet)] font-semibold shadow-xs"
                                : "text-[var(--tb-muted)] hover:text-[var(--tb-ink)]"
                            }`}
                          >
                            <span className="leading-tight">{option.label}</span>
                            <span
                              className={`font-mono text-[10px] ${
                                active
                                  ? option.value === "editor-only"
                                    ? "text-emerald-800"
                                    : option.value === "system"
                                      ? "text-amber-900"
                                      : "text-[var(--tb-muted-on-soft)]"
                                  : "text-[var(--tb-muted)]"
                              }`}
                            >
                              {option.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--tb-muted)] mb-2">
                      {copy.permissionNamespaceFilterLabel}
                    </div>
                    <div
                      role="group"
                      aria-label={copy.permissionNamespaceFilterLabel}
                      className="grid grid-cols-2 gap-2"
                    >
                      {permissionNamespaceCounts.map(({ namespace, count }) => {
                        const active = selectedPermNamespaceSet.has(namespace);
                        const disabled = count === 0 && !active;
                        return (
                          <button
                            key={namespace}
                            type="button"
                            aria-pressed={active}
                            disabled={disabled}
                            onClick={() => togglePermNamespace(namespace)}
                            className={`tb-focus-ring flex items-center justify-between gap-2 px-3 py-1.5 rounded-full text-xs border transition-colors ${
                              active
                                ? "bg-amber-100 border-amber-400 text-amber-950 font-semibold cursor-pointer"
                                : disabled
                                  ? "bg-[var(--tb-paper)] border-[var(--tb-border)]/70 text-[var(--tb-muted)] opacity-50 cursor-not-allowed"
                                  : "bg-white border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-amber-400/80 hover:text-amber-950 cursor-pointer"
                            }`}
                          >
                            <span className="truncate">
                              {copy.permissionNamespaceShortLabels[namespace] ?? namespace}
                            </span>
                            <span
                              className={`font-mono text-[11px] shrink-0 ${
                                active ? "text-amber-900" : "text-[var(--tb-muted)]"
                              }`}
                            >
                              {count}
                            </span>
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
                                <span
                                  className={`font-mono text-[11px] shrink-0 ${
                                    active
                                      ? "text-[var(--tb-muted-on-soft)]"
                                      : "text-[var(--tb-muted)]"
                                  }`}
                                >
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
                          className="tb-focus-ring tb-form-control appearance-none w-full h-9 pl-3.5 pr-8 rounded-xl border bg-[var(--tb-paper)] text-xs font-medium text-[var(--tb-ink)] transition-colors cursor-pointer"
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
                            className="min-h-6 inline-flex items-center tb-focus-ring rounded-sm font-mono text-[11px] font-medium text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:underline cursor-pointer"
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
                          ref={turboismApiInputRef}
                          id="directory-turboism-api-input"
                          type="text"
                          inputMode="decimal"
                          value={turboismApiInput}
                          onChange={(event) => handleTurboismApiInputChange(event.target.value)}
                          placeholder={copy.turboismApiFilterPlaceholder}
                          aria-label={copy.turboismApiFilterLabel}
                          aria-invalid={isTurboismApiInvalid ? "true" : undefined}
                          aria-describedby={
                            isTurboismApiInvalid ? "directory-turboism-api-hint" : undefined
                          }
                          className="tb-focus-ring tb-form-control w-full h-9 pl-3.5 pr-9 rounded-xl border bg-[var(--tb-paper)] font-mono text-xs text-[var(--tb-ink)] placeholder:font-sans placeholder:text-[var(--tb-muted)] transition-colors"
                        />
                        {turboismApiInput && (
                          <IconButton
                            onClick={() => {
                              handleTurboismApiInputChange("");
                              turboismApiInputRef.current?.focus();
                            }}
                            aria-label={copy.clearSearch}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--tb-muted)] hover:text-[var(--tb-ink)] hover:bg-[var(--tb-soft)]/70"
                          >
                            <X size={13} aria-hidden="true" />
                          </IconButton>
                        )}
                      </div>
                      {isTurboismApiInvalid && (
                        <p
                          id="directory-turboism-api-hint"
                          role="status"
                          className="mt-1.5 text-[11px] leading-snug text-amber-800"
                        >
                          {selectedTurboismApi
                            ? copy.turboismApiInvalidKeepingHint.replace(
                                "{version}",
                                selectedTurboismApi,
                              )
                            : copy.turboismApiInvalidHint}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mb-4">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--tb-muted)]">
                        {copy.tagsSectionLabel} (
                        {availableTagCount === tagCounts.length
                          ? tagCounts.length
                          : `${availableTagCount}/${tagCounts.length}`}
                        )
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--tb-muted)] mb-2">
                      {copy.tagsMatchAllHint}
                    </p>
                    <div className="relative mb-2.5">
                      <input
                        ref={tagSearchInputRef}
                        type="text"
                        value={tagSearch}
                        onChange={(event) => setTagSearch(event.target.value)}
                        placeholder={copy.filterTagsPlaceholder}
                        aria-label={copy.filterTagsPlaceholder}
                        className="tb-focus-ring tb-form-control w-full h-9 pl-3.5 pr-9 rounded-full border bg-[var(--tb-paper)] text-xs text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] transition-colors"
                      />
                      {tagSearch && (
                        <IconButton
                          onClick={() => {
                            setTagSearch("");
                            tagSearchInputRef.current?.focus();
                          }}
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
                          const disabled = count === 0 && !active;
                          return (
                            <button
                              key={tag}
                              type="button"
                              aria-pressed={active}
                              disabled={disabled}
                              onClick={() => toggleTag(tag)}
                              className={`tb-focus-ring min-h-6 inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-mono text-[11px] border transition-colors ${
                                active
                                  ? "bg-[var(--tb-soft)] border-[var(--tb-violet)] text-[var(--tb-violet)] font-semibold cursor-pointer"
                                  : disabled
                                    ? "bg-[var(--tb-paper)] border-[var(--tb-border)]/70 text-[var(--tb-muted)] opacity-50 cursor-not-allowed"
                                    : "bg-white border-[var(--tb-border)] text-[var(--tb-muted)] hover:border-[var(--tb-violet)]/60 hover:text-[var(--tb-ink)] cursor-pointer"
                              }`}
                            >
                              <span>{tag}</span>
                              <span
                                className={
                                  active
                                    ? "text-[var(--tb-muted-on-soft)]"
                                    : "text-[var(--tb-muted)]"
                                }
                              >
                                {count}
                              </span>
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
            className="tb-focus-ring inline-flex items-center gap-1.5 h-11 rounded-full border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] whitespace-nowrap"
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
                {allCategoriesCount}
              </span>
            </button>
            {categoryBarItems.map(({ category, count }) => {
              const active = selectedCategory === category;
              const disabled = count === 0 && !active;
              return (
                <button
                  key={category}
                  type="button"
                  aria-pressed={active}
                  disabled={disabled}
                  onClick={() => toggleCategory(category)}
                  className={`tb-focus-ring inline-flex items-center gap-1.5 min-h-8 px-3.5 py-1 rounded-full text-xs border whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? "bg-[var(--tb-soft)] border-[var(--tb-violet)] text-[var(--tb-violet)] font-semibold shadow-xs cursor-pointer"
                      : disabled
                        ? "bg-[var(--tb-paper)] border-[var(--tb-border)]/70 text-[var(--tb-muted)] opacity-55 cursor-not-allowed"
                        : "bg-white border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-[var(--tb-violet)]/60 hover:text-[var(--tb-violet)] cursor-pointer"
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
            labels={topPaginationLabels}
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
            {activeFilterChips.map((item) => (
              <ActiveFilterChip
                key={item.key}
                item={item}
                onRemove={(chip) => handleRemoveActiveFilter(chip, "bar")}
                buttonRef={(node) => setActiveBarChipRef(item.key, node)}
              />
            ))}
            {selectedAuthor && resolvedAuthorPublisherSlug && (
              <Link
                href={buildPublisherProfilePath(resolvedAuthorPublisherSlug)}
                className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-[var(--tb-violet)]/50 bg-white px-3 py-1 text-xs font-medium text-[var(--tb-violet)] hover:bg-[var(--tb-soft)] transition-colors"
              >
                <span>{copy.viewPublisherPage}</span>
                <ArrowUpRight size={12} aria-hidden="true" />
              </Link>
            )}
          </div>
          <button
            type="button"
            onClick={clearAllFilters}
            className="min-h-6 inline-flex items-center tb-focus-ring rounded-sm text-xs font-medium text-[var(--tb-muted)] hover:text-[var(--tb-violet)] underline underline-offset-2 transition-colors cursor-pointer"
          >
            {copy.clearAllFilters}
          </button>
        </div>
      )}

      <LiveRegion message={liveStatusMessage} />
      <div
        ref={resultsTopRef}
        tabIndex={-1}
        aria-busy={serverPageLoading ? "true" : undefined}
        className="tb-focus-ring scroll-mt-24 rounded-2xl min-h-[calc(100vh-20rem)]"
      >
        {serverPageError ? (
          <StatusBanner
            tone="error"
            layout="custom"
            className="flex flex-col items-center justify-center p-12 text-center rounded-3xl border border-dashed border-rose-300 bg-white max-w-xl mx-auto my-12"
          >
            <div className="w-12 h-12 rounded-full bg-rose-50 flex items-center justify-center text-rose-600 mb-4">
              <AlertCircle size={20} aria-hidden="true" />
            </div>
            <h2 className="text-xl font-bold text-[var(--tb-ink)] mb-2">
              {copy.directoryPageErrorTitle}
            </h2>
            <p className="text-[var(--tb-muted)] text-sm max-w-md mb-6 leading-relaxed">
              {copy.directoryPageErrorGuidance}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={retryServerPage}
                className="tb-focus-ring inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] text-white px-5 py-2.5 text-sm font-medium hover:bg-[var(--tb-deep)] transition-colors shadow-sm cursor-pointer"
              >
                <RotateCw size={15} aria-hidden="true" />
                {copy.retryAction}
              </button>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="tb-focus-ring inline-flex items-center gap-2 rounded-full border border-[var(--tb-border)] bg-white text-[var(--tb-ink)] px-5 py-2.5 text-sm font-medium hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
                >
                  {copy.clearAllFilters}
                </button>
              )}
            </div>
          </StatusBanner>
        ) : serverPageLoading && serverPageState.data === null && likedOnly ? (
          <StatusBanner
            tone="loading"
            layout="custom"
            className="flex flex-col items-center justify-center p-12 text-center rounded-3xl border border-dashed border-[var(--tb-border)] bg-white max-w-xl mx-auto my-12"
          >
            <div className="w-12 h-12 rounded-full bg-[var(--tb-soft)] flex items-center justify-center text-[var(--tb-violet)] mb-4">
              <Loader2 size={20} className="animate-spin" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-[var(--tb-ink)]">{copy.directoryPageLoading}</p>
          </StatusBanner>
        ) : paginated.items.length === 0 ? (
          <EmptyDirectory
            query={query}
            activeFilters={activeFilterChips}
            likedOnly={likedOnly}
            likedSyncPending={likedSyncPending || serverPageLoading}
            likedSyncError={likedSyncError}
            hasAnyLikes={likedPluginCount > 0}
            onRetryLikedSync={syncMetrics}
            onRemoveFilter={(chip) => handleRemoveActiveFilter(chip, "empty")}
            onChipRef={setEmptyChipRef}
            resetButtonRef={emptyResetButtonRef}
            onClearQuery={clearSearchQuery}
            onReset={clearAllFilters}
          />
        ) : (
          <>
            <div
              className={`transition-opacity ${serverPageLoading ? "opacity-60" : "opacity-100"}`}
            >
              <div className="tb-plugin-grid-3d grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {paginated.items.map((plugin, index) => (
                  <PluginCard
                    key={plugin.id}
                    plugin={plugin}
                    cardIndex={index}
                    detailHref={buildPluginDetailHref(
                      plugin.routePath ?? `/${plugin.slug}`,
                      currentDirectoryQuery,
                      returnBasePath,
                    )}
                    currentPublisherSlug={normalizedCurrentPublisherSlug}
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
                    onLikeButtonRef={(node) => setPluginLikeButtonRef(plugin.id, node)}
                    onDismissLikeError={handleDismissLikeError}
                  />
                ))}
              </div>
            </div>
            <Pagination
              currentPage={paginated.page}
              totalPages={paginated.totalPages}
              totalItems={paginated.totalItems}
              startItem={paginated.startItem}
              endItem={paginated.endItem}
              onPageChange={handlePageChange}
              labels={bottomPaginationLabels}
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

function ActiveFilterChip({
  item,
  onRemove,
  buttonRef,
}: {
  item: ActiveFilterChipItem;
  onRemove: (item: ActiveFilterChipItem) => void;
  buttonRef?: (node: HTMLButtonElement | null) => void;
}) {
  return (
    <span className="inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-medium bg-[var(--tb-soft)] text-[var(--tb-violet)] border border-[var(--tb-violet)]/40">
      <span>{item.label}</span>
      <IconButton
        ref={buttonRef}
        onClick={() => onRemove(item)}
        aria-label={item.removeLabel}
        className="text-[var(--tb-violet)] hover:text-[var(--tb-deep)] hover:bg-white/60"
      >
        <X size={12} aria-hidden="true" />
      </IconButton>
    </span>
  );
}

function EmptyDirectory({
  query,
  activeFilters,
  likedOnly = false,
  likedSyncPending = false,
  likedSyncError = false,
  hasAnyLikes = false,
  onRetryLikedSync,
  onRemoveFilter,
  onChipRef,
  resetButtonRef,
  onClearQuery,
  onReset,
}: {
  query: string;
  activeFilters: readonly ActiveFilterChipItem[];
  likedOnly?: boolean;
  likedSyncPending?: boolean;
  likedSyncError?: boolean;
  hasAnyLikes?: boolean;
  onRetryLikedSync?: () => void;
  onRemoveFilter: (item: ActiveFilterChipItem) => void;
  onChipRef?: (key: string, node: HTMLButtonElement | null) => void;
  resetButtonRef?: Ref<HTMLButtonElement>;
  onClearQuery?: () => void;
  onReset?: () => void;
}) {
  const { copy } = useLanguage();
  const hasQuery = query.trim().length > 0;
  const hasOtherFilters = activeFilters.some((item) => item.key !== "query");
  const hasNonLikedFilters = hasQuery || activeFilters.some((item) => item.key !== "liked");
  const hasFilter = hasQuery || activeFilters.length > 0;
  const canClearQueryOnly = Boolean(hasQuery && hasOtherFilters && onClearQuery);

  if (likedSyncPending) {
    return (
      <StatusBanner
        tone="loading"
        layout="custom"
        className="flex flex-col items-center justify-center p-12 text-center rounded-3xl border border-dashed border-[var(--tb-border)] bg-white max-w-xl mx-auto my-12"
      >
        <div className="w-12 h-12 rounded-full bg-[var(--tb-soft)] flex items-center justify-center text-[var(--tb-violet)] mb-4">
          <Loader2 size={20} className="animate-spin" aria-hidden="true" />
        </div>
        <p className="text-sm font-medium text-[var(--tb-ink)]">{copy.likedSyncLoading}</p>
      </StatusBanner>
    );
  }

  if (likedSyncError) {
    return (
      <StatusBanner
        tone="error"
        layout="custom"
        className="flex flex-col items-center justify-center p-12 text-center rounded-3xl border border-dashed border-rose-300 bg-white max-w-xl mx-auto my-12"
      >
        <div className="w-12 h-12 rounded-full bg-rose-50 flex items-center justify-center text-rose-600 mb-4">
          <AlertCircle size={20} aria-hidden="true" />
        </div>
        <h2 className="text-xl font-bold text-[var(--tb-ink)] mb-2">{copy.likedSyncErrorTitle}</h2>
        <p className="text-[var(--tb-muted)] text-sm max-w-md mb-6 leading-relaxed">
          {copy.likedSyncErrorGuidance}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {onRetryLikedSync && (
            <button
              type="button"
              onClick={onRetryLikedSync}
              className="tb-focus-ring inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] text-white px-5 py-2.5 text-sm font-medium hover:bg-[var(--tb-deep)] transition-colors shadow-sm cursor-pointer"
            >
              <RotateCw size={15} aria-hidden="true" />
              {copy.retryAction}
            </button>
          )}
          {hasFilter && onReset && (
            <button
              ref={resetButtonRef}
              type="button"
              onClick={onReset}
              className="tb-focus-ring inline-flex items-center gap-2 rounded-full border border-[var(--tb-border)] bg-white text-[var(--tb-ink)] px-5 py-2.5 text-sm font-medium hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
            >
              {copy.clearAllFilters}
            </button>
          )}
        </div>
      </StatusBanner>
    );
  }

  const isEmptyLikedOnly = likedOnly && !hasAnyLikes && !hasNonLikedFilters;
  const isNoLikedMatch = likedOnly && (hasAnyLikes || hasNonLikedFilters);
  const description = isEmptyLikedOnly
    ? copy.noLikedPluginsGuidance
    : isNoLikedMatch
      ? copy.noLikedMatchGuidance
      : hasFilter
        ? copy.noMatchGuidance
        : copy.emptyExplanation;

  return (
    <StatusBanner
      tone="info"
      layout="custom"
      className="flex flex-col items-center justify-center p-12 text-center rounded-3xl border border-dashed border-[var(--tb-border)] bg-white max-w-xl mx-auto my-12"
    >
      <div
        className={`w-12 h-12 rounded-full flex items-center justify-center mb-4 ${
          likedOnly ? "bg-rose-50 text-rose-600" : "bg-[var(--tb-soft)] text-[var(--tb-violet)]"
        }`}
      >
        {likedOnly ? (
          <Heart size={20} aria-hidden="true" />
        ) : (
          <Search size={20} aria-hidden="true" />
        )}
      </div>
      <h2 className="text-xl font-bold text-[var(--tb-ink)] mb-2">
        {isEmptyLikedOnly ? (
          copy.noLikedPluginsTitle
        ) : isNoLikedMatch ? (
          copy.noLikedMatchTitle
        ) : (
          <>{hasFilter ? copy.noMatchTitle : copy.emptyTitle}</>
        )}
      </h2>
      <p className="text-[var(--tb-muted)] text-sm max-w-md mb-6 leading-relaxed">{description}</p>
      {activeFilters.length > 0 && (
        <div
          role="group"
          aria-labelledby="empty-active-filters-label"
          className="flex flex-wrap items-center justify-center gap-2 mb-6 max-w-lg"
        >
          <span id="empty-active-filters-label" className="sr-only">
            {copy.activeFiltersLabel}
          </span>
          {activeFilters.map((item) => (
            <ActiveFilterChip
              key={item.key}
              item={item}
              onRemove={onRemoveFilter}
              buttonRef={onChipRef ? (node) => onChipRef(item.key, node) : undefined}
            />
          ))}
        </div>
      )}
      {hasFilter && onReset ? (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {canClearQueryOnly && (
            <button
              type="button"
              onClick={onClearQuery}
              className="tb-focus-ring inline-flex items-center gap-2 rounded-full border border-[var(--tb-border)] bg-white text-[var(--tb-ink)] px-5 py-2.5 text-sm font-medium hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
            >
              {copy.clearSearchOnly}
            </button>
          )}
          <button
            ref={resetButtonRef}
            type="button"
            onClick={onReset}
            className="tb-focus-ring inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] text-white px-5 py-2.5 text-sm font-medium hover:bg-[var(--tb-deep)] transition-colors shadow-sm cursor-pointer"
          >
            {copy.clearAllFilters}
          </button>
        </div>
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
  currentPublisherSlug = null,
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
  onLikeButtonRef,
  onDismissLikeError,
}: {
  plugin: DirectoryListingEntry;
  cardIndex?: number;
  detailHref: string;
  currentPublisherSlug?: string | null;
  frameworkChannels: FrameworkChannelHeads;
  metric?: PluginMetricCounts;
  liked?: boolean;
  liking?: boolean;
  likeError?: boolean;
  selectedCategory?: string | null;
  selectedTagSet?: ReadonlySet<string>;
  onSelectCategory?: (category: string) => void;
  onToggleTag?: (tag: string) => void;
  onDownload?: (pluginId: string, version: string) => void;
  onToggleLike?: (pluginId: string) => void;
  onLikeButtonRef?: (node: HTMLButtonElement | null) => void;
  onDismissLikeError?: (pluginId: string) => void;
}) {
  const { copy, catalogLocale } = useLanguage();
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
  const likeButtonRef = useRef<HTMLButtonElement | null>(null);
  const setLikeButtonRef = useCallback(
    (node: HTMLButtonElement | null) => {
      likeButtonRef.current = node;
      onLikeButtonRef?.(node);
    },
    [onLikeButtonRef],
  );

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
          className={`tb-focus-ring min-h-6 inline-flex items-center whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-xs font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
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

      {plugin.author &&
        (() => {
          const publisherSlug =
            plugin.publisherSlug ??
            resolvePluginPublisherSlug(plugin, plugin.verifiedOwnerLogin ?? null);
          const isCurrentPublisherProfile =
            Boolean(publisherSlug) &&
            Boolean(currentPublisherSlug) &&
            publisherSlug!.toLowerCase() === currentPublisherSlug!.toLowerCase();
          const publisherHref =
            publisherSlug && !isCurrentPublisherProfile
              ? buildPublisherProfilePath(publisherSlug)
              : null;
          return (
            <p className="flex items-center gap-1 min-w-0 text-xs font-medium text-[var(--tb-muted)] mb-2">
              <span className="shrink-0">{copy.authorFilterLabel}:</span>
              {publisherHref ? (
                <Link
                  href={publisherHref}
                  aria-label={copy.viewPublisherProfileAria.replace("{name}", plugin.author)}
                  className="tb-focus-ring group/author inline-flex items-center min-w-0 max-w-full rounded-sm text-[var(--tb-ink)] hover:text-[var(--tb-violet)] transition-colors"
                >
                  <span className="truncate group-hover/author:underline group-focus-visible/author:underline">
                    {plugin.author}
                  </span>
                </Link>
              ) : (
                <span className="min-w-0 truncate text-[var(--tb-ink)]">{plugin.author}</span>
              )}
            </p>
          );
        })()}

      <p className="text-[var(--tb-muted)] text-sm leading-relaxed mb-3 flex-1 line-clamp-3">
        {localized.summary}
      </p>

      {plugin.permissionSummary && plugin.permissionSummary.total > 0 && (
        <div className="mb-3">
          <PermissionCardSummaryBadge
            summary={plugin.permissionSummary}
            copy={copy}
            href={`${detailHref}#plugin-declared-permissions`}
            pluginName={localized.name}
          />
        </div>
      )}

      <div className="flex flex-wrap gap-1.5 mb-5">
        {plugin.tags.slice(0, 3).map((tag) => {
          const active = selectedTagSet?.has(tag) ?? false;
          return (
            <button
              type="button"
              key={tag}
              aria-pressed={active}
              onClick={() => onToggleTag?.(tag)}
              className={`tb-focus-ring min-h-6 inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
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
            ref={setLikeButtonRef}
            actionLabel={copy.likePluginLabel.replace("{name}", localized.name)}
            formattedLikes={formattedLikes}
            liked={liked}
            liking={liking}
            variant="card"
            onClick={() => onToggleLike?.(plugin.id)}
          />
          {(metric.ratingCount ?? 0) > 0 && typeof metric.ratingAverage === "number" && (
            <span className="inline-flex items-center gap-1 text-[var(--tb-star-gold-text)]">
              <Star
                size={13}
                className="shrink-0 fill-[var(--tb-star-gold)] text-[var(--tb-star-gold-stroke)]"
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
            onClick={() => onDownload?.(plugin.id, plugin.recommendedVersion)}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--tb-violet)] text-white px-3 py-1.5 text-xs font-medium shadow-sm hover:bg-[var(--tb-deep)] transition-colors whitespace-nowrap shrink-0"
          >
            <Download size={13} aria-hidden="true" />
            {isZipDownload ? copy.downloadZip : copy.downloadJar}
          </a>
        </div>
      </div>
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
