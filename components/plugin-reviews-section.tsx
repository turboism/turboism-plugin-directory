"use client";

import Image from "next/image";
import { usePathname, useSearchParams } from "next/navigation";
import {
  ChevronDown,
  Loader2,
  MessageSquare,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  User,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiscordIcon, GitHubIcon, GoogleIcon } from "@/components/auth-provider-icons";
import { useLanguage } from "@/components/language-provider";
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
import { LiveRegion } from "@/components/ui/live-region";
import { Pagination } from "@/components/ui/pagination";
import { StatusBanner } from "@/components/ui/status-banner";
import {
  buildDiscordLoginHref,
  buildGitHubLoginHref,
  buildGoogleLoginHref,
  isSafeAvatarUrl,
} from "@/lib/auth/client";
import type { PluginEntry } from "@/lib/directory";
import { getPluginReviewsCopy } from "@/lib/i18n/plugin-reviews";
import { type PluginMetricCounts, formatRatingAverage } from "@/lib/metrics/client";
import {
  type PluginReviewItem,
  type PluginReviewSummaryData,
  type ReviewSortOption,
  deleteMaintainerReplyRequest,
  deletePluginReviewRequest,
  fetchPluginReviews,
  submitMaintainerReply,
  submitPluginReview,
} from "@/lib/reviews/client";
import {
  type ReviewErrorDescriptor,
  extractReviewErrorDescriptor,
  formatReviewsLiveStatus,
  getViewerIdentityKey,
  resolveNextStarFromKey,
  resolveReviewErrorMessage,
  truncatePreviewText,
} from "@/lib/reviews/ui-helpers.mjs";

const MAX_BODY_CHARS = 2000;
const FIRST_PAGE = 1;
const PAGE_SIZE = 10;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const HEADER_SCROLL_OFFSET_PX = 96;
const STAR_LEVELS = [5, 4, 3, 2, 1] as const;
const DIALOG_CLOSE_FOCUS_FALLBACK_MS = 200;

type PendingFocusTarget =
  | { type: "replyTextarea"; reviewId: string }
  | { type: "editReplyButton"; reviewId: string }
  | { type: "replyButton"; reviewId: string }
  | { type: "afterDeleteReview" }
  | { type: "afterDeleteReply"; reviewId: string };

function formatReviewDate(iso: string, language: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  try {
    return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : language, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(date);
  } catch {
    return iso.slice(0, 10);
  }
}

function StaticStars({ rating, size = 14 }: { rating: number; size?: number }) {
  const rounded = Math.round(rating);
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((star) => (
        <Star
          key={star}
          size={size}
          className={
            star <= rounded
              ? "fill-[var(--tb-star-gold)] text-[var(--tb-star-gold-stroke)]"
              : "fill-transparent text-[var(--tb-muted)]"
          }
        />
      ))}
    </span>
  );
}

export function PluginReviewsSection({
  plugin,
  selectedVersion,
  initialRatingCount = 0,
  initialRatingAverage = null,
  onMetricsChange,
}: {
  plugin: PluginEntry;
  selectedVersion: string;
  initialRatingCount?: number;
  initialRatingAverage?: number | null;
  onMetricsChange?: (metrics: PluginMetricCounts) => void;
}) {
  const { copy, language } = useLanguage();
  const reviewsCopy = useMemo(() => getPluginReviewsCopy(language), [language]);
  const pathname = usePathname() || `/${plugin.slug}`;
  const searchParams = useSearchParams();
  const urlUnrepliedParam = searchParams.get("unreplied") === "true";
  const { session, loading: authLoading } = usePublisherAuthSession();
  const viewerIdentityKey = getViewerIdentityKey(session);
  const defaultPluginVersion = selectedVersion || plugin.recommendedVersion || plugin.latestVersion;

  const [summary, setSummary] = useState<PluginReviewSummaryData>({
    ratingCount: initialRatingCount,
    ratingSum:
      initialRatingCount > 0 && typeof initialRatingAverage === "number"
        ? Math.round(initialRatingAverage * initialRatingCount)
        : 0,
    ratingAverage: initialRatingAverage,
    histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    availablePluginVersions: [],
    availableCubismVersions: [],
  });
  const [reviews, setReviews] = useState<PluginReviewItem[]>([]);
  const [ownReview, setOwnReview] = useState<PluginReviewItem | null>(null);
  const [canReply, setCanReply] = useState(false);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: PAGE_SIZE,
    totalItems: 0,
    totalPages: 1,
  });

  // Filters & sorting
  const [sort, setSort] = useState<ReviewSortOption>("newest");
  const [ratingFilter, setRatingFilter] = useState<number | null>(null);
  const [pluginVersionFilter, setPluginVersionFilter] = useState<string>("");
  const [cubismVersionFilter, setCubismVersionFilter] = useState<string>("");
  const [unrepliedOnly, setUnrepliedOnly] = useState<boolean>(urlUnrepliedParam);
  const [page, setPage] = useState(1);

  const syncUnrepliedQueryParam = useCallback((nextUnreplied: boolean) => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (nextUnreplied) {
      params.set("unreplied", "true");
    } else {
      params.delete("unreplied");
    }
    const qs = params.toString();
    const hash = window.location.hash || "";
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}${hash}`;
    window.history.replaceState(window.history.state, "", nextUrl);
  }, []);

  useEffect(() => {
    setUnrepliedOnly(urlUnrepliedParam);
    setPage(1);
  }, [urlUnrepliedParam]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ReviewErrorDescriptor | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [hasInteracted, setHasInteracted] = useState(false);

  // Review composer state
  const [formRating, setFormRating] = useState<number>(0);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [formPluginVersion, setFormPluginVersion] = useState<string>(defaultPluginVersion);
  const [formCubismVersion, setFormCubismVersion] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formNoticeKind, setFormNoticeKind] = useState<"saved" | "deleted" | null>(null);
  const [formError, setFormError] = useState<ReviewErrorDescriptor | null>(null);
  const tabbableStar = formRating >= 1 && formRating <= 5 ? formRating : 1;
  const isRatingRequiredError = formError?.code === "invalid_rating";

  const handleSelectRating = useCallback((nextRating: number) => {
    setFormRating(nextRating);
    setFormError((prev) => (prev?.code === "invalid_rating" ? null : prev));
  }, []);

  // Delete confirmation dialog state
  const [confirmDeleteReview, setConfirmDeleteReview] = useState(false);
  const [deleteReviewError, setDeleteReviewError] = useState<ReviewErrorDescriptor | null>(null);
  const [confirmDeleteReplyTarget, setConfirmDeleteReplyTarget] = useState<PluginReviewItem | null>(
    null,
  );
  const [deletingReply, setDeletingReply] = useState(false);
  const [deleteReplyError, setDeleteReplyError] = useState<ReviewErrorDescriptor | null>(null);

  // Maintainer reply editor state
  const [replyingReviewId, setReplyingReviewId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [savingReply, setSavingReply] = useState(false);
  const [replyNoticeKindById, setReplyNoticeKindById] = useState<
    Record<string, "saved" | "deleted">
  >({});
  const [replyErrorById, setReplyErrorById] = useState<
    Record<string, { action: "replySave" | "replyDelete"; error: ReviewErrorDescriptor }>
  >({});

  // Lifecycle & focus refs
  const initializedFromOwnRef = useRef(false);
  const settledViewerKeyRef = useRef<string | null | undefined>(undefined);
  const prevPluginIdRef = useRef(plugin.id);
  const starButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const deleteReviewTriggerRef = useRef<HTMLButtonElement | null>(null);
  const deleteReplyTriggerRef = useRef<HTMLButtonElement | null>(null);
  const deleteReplyTargetReviewIdRef = useRef<string | null>(null);
  const replyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const replyButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const editReplyButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const pendingFocusRef = useRef<PendingFocusTarget | null>(null);
  const reviewsListTopRef = useRef<HTMLDivElement | null>(null);

  const resolveDeleteReviewFinalFocus = useCallback(() => {
    if (deleteReviewTriggerRef.current?.isConnected) {
      return deleteReviewTriggerRef.current;
    }
    return starButtonRefs.current[0] ?? reviewsListTopRef.current ?? false;
  }, []);

  const resolveDeleteReplyFinalFocus = useCallback(() => {
    if (deleteReplyTriggerRef.current?.isConnected) {
      return deleteReplyTriggerRef.current;
    }
    const targetReviewId = deleteReplyTargetReviewIdRef.current;
    if (targetReviewId) {
      const replyButton = replyButtonRefs.current[targetReviewId];
      if (replyButton?.isConnected) {
        return replyButton;
      }
    }
    return reviewsListTopRef.current ?? false;
  }, []);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;

    if (pending.type === "replyTextarea") {
      if (replyingReviewId !== pending.reviewId) return;
      pendingFocusRef.current = null;
      replyTextareaRef.current?.focus();
      return;
    }

    if (pending.type === "editReplyButton") {
      if (replyingReviewId !== null) return;
      pendingFocusRef.current = null;
      const editButton = editReplyButtonRefs.current[pending.reviewId];
      const target = editButton?.isConnected ? editButton : reviewsListTopRef.current;
      target?.focus();
      return;
    }

    if (pending.type === "replyButton") {
      if (replyingReviewId !== null) return;
      pendingFocusRef.current = null;
      const replyButton = replyButtonRefs.current[pending.reviewId];
      const target = replyButton?.isConnected ? replyButton : reviewsListTopRef.current;
      target?.focus();
      return;
    }

    if (pending.type === "afterDeleteReview") {
      if (confirmDeleteReview) return;
      const ensureFocus = () => {
        if (
          document.activeElement === document.body ||
          document.activeElement === null ||
          !document.activeElement.isConnected
        ) {
          (starButtonRefs.current[0] ?? reviewsListTopRef.current)?.focus();
        }
      };
      ensureFocus();
      const frameId = window.requestAnimationFrame(ensureFocus);
      const timerId = window.setTimeout(() => {
        ensureFocus();
        if (pendingFocusRef.current === pending) {
          pendingFocusRef.current = null;
        }
      }, DIALOG_CLOSE_FOCUS_FALLBACK_MS);
      return () => {
        window.cancelAnimationFrame(frameId);
        window.clearTimeout(timerId);
      };
    }

    if (pending.type === "afterDeleteReply") {
      if (confirmDeleteReplyTarget !== null) return;
      const ensureFocus = () => {
        if (
          document.activeElement === document.body ||
          document.activeElement === null ||
          !document.activeElement.isConnected
        ) {
          const replyButton = replyButtonRefs.current[pending.reviewId];
          const target = replyButton?.isConnected ? replyButton : reviewsListTopRef.current;
          target?.focus();
        }
      };
      ensureFocus();
      const frameId = window.requestAnimationFrame(ensureFocus);
      const timerId = window.setTimeout(() => {
        ensureFocus();
        if (pendingFocusRef.current === pending) {
          pendingFocusRef.current = null;
        }
      }, DIALOG_CLOSE_FOCUS_FALLBACK_MS);
      return () => {
        window.cancelAnimationFrame(frameId);
        window.clearTimeout(timerId);
      };
    }
  }, [replyingReviewId, reviews, confirmDeleteReview, confirmDeleteReplyTarget]);

  const handlePageChange = useCallback(
    (nextPage: number) => {
      const totalPages = Math.max(FIRST_PAGE, pagination.totalPages);
      const clamped = Math.min(Math.max(FIRST_PAGE, nextPage), totalPages);
      if (clamped === page) return;
      setHasInteracted(true);
      setPage(clamped);

      const target = reviewsListTopRef.current;
      if (target) {
        if (target.getBoundingClientRect().top < HEADER_SCROLL_OFFSET_PX) {
          const prefersReducedMotion = window.matchMedia(REDUCED_MOTION_QUERY).matches;
          target.scrollIntoView({
            behavior: prefersReducedMotion ? "auto" : "smooth",
            block: "start",
          });
        }
        if (
          (clamped === FIRST_PAGE || clamped === totalPages) &&
          document.activeElement instanceof HTMLElement &&
          document.activeElement.matches(":focus-visible")
        ) {
          target.focus({ preventScroll: true });
        }
      }
    },
    [page, pagination.totalPages],
  );

  const reviewPaginationLabels = useMemo(
    () => ({
      navLabel: reviewsCopy.paginationNavLabel,
      previousPage: reviewsCopy.previousPage,
      nextPage: reviewsCopy.nextPage,
      pageLabel: reviewsCopy.paginationPageLabel,
      pageStatus: reviewsCopy.paginationStatus,
      rangeSummary: reviewsCopy.paginationRangeSummary,
    }),
    [
      reviewsCopy.paginationNavLabel,
      reviewsCopy.previousPage,
      reviewsCopy.nextPage,
      reviewsCopy.paginationPageLabel,
      reviewsCopy.paginationStatus,
      reviewsCopy.paginationRangeSummary,
    ],
  );

  const reviewTotalItems = Math.max(0, pagination.totalItems);
  const reviewPageSize = Math.max(1, pagination.pageSize || PAGE_SIZE);
  const reviewTotalPages = Math.max(FIRST_PAGE, pagination.totalPages);
  const reviewCurrentPage = Math.min(Math.max(FIRST_PAGE, pagination.page), reviewTotalPages);
  const reviewStartItem =
    reviewTotalItems === 0
      ? 0
      : Math.min((reviewCurrentPage - 1) * reviewPageSize + 1, reviewTotalItems);
  const reviewEndItem =
    reviewTotalItems === 0 ? 0 : Math.min(reviewCurrentPage * reviewPageSize, reviewTotalItems);

  const resetViewerScopedState = useCallback(() => {
    initializedFromOwnRef.current = false;
    pendingFocusRef.current = null;
    deleteReplyTargetReviewIdRef.current = null;
    setOwnReview(null);
    setCanReply(false);
    setFormRating(0);
    setHoverRating(0);
    setFormPluginVersion(defaultPluginVersion);
    setFormCubismVersion("");
    setFormNoticeKind(null);
    setFormError(null);
    setConfirmDeleteReview(false);
    setDeleteReviewError(null);
    setConfirmDeleteReplyTarget(null);
    setDeleteReplyError(null);
    setReplyingReviewId(null);
    setReplyDraft("");
    setReplyNoticeKindById({});
    setReplyErrorById({});
  }, [defaultPluginVersion]);

  const clearReplyFeedback = useCallback((reviewId: string) => {
    setReplyNoticeKindById((prev) => {
      if (!(reviewId in prev)) return prev;
      const next = { ...prev };
      delete next[reviewId];
      return next;
    });
    setReplyErrorById((prev) => {
      if (!(reviewId in prev)) return prev;
      const next = { ...prev };
      delete next[reviewId];
      return next;
    });
  }, []);

  // Available version options from catalog + existing reviews
  const pluginVersionOptions = useMemo(() => {
    const versions = new Set<string>();
    for (const release of plugin.releases ?? []) {
      if (release.version) versions.add(release.version);
    }
    if (plugin.recommendedVersion) versions.add(plugin.recommendedVersion);
    for (const v of summary.availablePluginVersions) versions.add(v);
    return [...versions];
  }, [plugin.releases, plugin.recommendedVersion, summary.availablePluginVersions]);

  const cubismVersionOptions = useMemo(() => {
    const versions = new Set<string>();
    for (const release of plugin.releases ?? []) {
      for (const cv of release.cubismVersions ?? []) {
        if (cv) versions.add(cv);
      }
    }
    for (const cv of plugin.cubismVersions ?? []) {
      if (cv) versions.add(cv);
    }
    for (const cv of summary.availableCubismVersions) versions.add(cv);
    return [...versions].sort((a, b) => b.localeCompare(a));
  }, [plugin.releases, plugin.cubismVersions, summary.availableCubismVersions]);

  useEffect(() => {
    if (!initializedFromOwnRef.current && selectedVersion) {
      setFormPluginVersion(selectedVersion);
    }
  }, [selectedVersion]);

  useEffect(() => {
    if (prevPluginIdRef.current !== plugin.id) {
      prevPluginIdRef.current = plugin.id;
      resetViewerScopedState();
      setHasInteracted(false);
      setPage(1);
    }
  }, [plugin.id, resetViewerScopedState]);

  useEffect(() => {
    if (authLoading) return;
    if (settledViewerKeyRef.current === undefined) {
      settledViewerKeyRef.current = viewerIdentityKey;
      return;
    }
    if (settledViewerKeyRef.current === viewerIdentityKey) {
      return;
    }
    settledViewerKeyRef.current = viewerIdentityKey;
    resetViewerScopedState();
    setRefreshToken((n) => n + 1);
  }, [authLoading, viewerIdentityKey, resetViewerScopedState]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    void fetchPluginReviews(
      {
        pluginId: plugin.id,
        page,
        pageSize: PAGE_SIZE,
        sort,
        rating: ratingFilter,
        pluginVersion: pluginVersionFilter || null,
        cubismVersion: cubismVersionFilter || null,
        unreplied: unrepliedOnly,
      },
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setSummary(data.summary);
        setReviews(data.reviews);
        setPagination(data.pagination);
        if (data.pagination.page !== page) {
          setPage(data.pagination.page);
        }
        setCanReply(Boolean(data.viewer.canReply));
        setOwnReview(data.viewer.ownReview);
        if (data.viewer.ownReview && !initializedFromOwnRef.current) {
          setFormRating(data.viewer.ownReview.rating);
          setFormPluginVersion(data.viewer.ownReview.pluginVersion);
          setFormCubismVersion(data.viewer.ownReview.cubismVersion ?? "");
          initializedFromOwnRef.current = true;
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setLoadError(extractReviewErrorDescriptor(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    plugin.id,
    page,
    sort,
    ratingFilter,
    pluginVersionFilter,
    cubismVersionFilter,
    unrepliedOnly,
    refreshToken,
  ]);

  const handleSubmitReview = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      setFormError(null);
      setFormNoticeKind(null);
      if (formRating < 1 || formRating > 5) {
        setFormError({ code: "invalid_rating" });
        starButtonRefs.current[tabbableStar - 1]?.focus();
        return;
      }
      setSubmitting(true);
      try {
        const result = await submitPluginReview({
          pluginId: plugin.id,
          rating: formRating,
          pluginVersion:
            formPluginVersion || plugin.recommendedVersion || plugin.latestVersion || "1.0.0",
          cubismVersion: formCubismVersion || null,
        });
        setSummary(result.summary);
        setOwnReview(result.review);
        initializedFromOwnRef.current = true;
        setFormNoticeKind("saved");
        onMetricsChange?.(result.metrics);
        setPage(1);
        setRefreshToken((n) => n + 1);
      } catch (err) {
        setFormError(extractReviewErrorDescriptor(err));
      } finally {
        setSubmitting(false);
      }
    },
    [
      formRating,
      formPluginVersion,
      formCubismVersion,
      plugin.id,
      plugin.recommendedVersion,
      plugin.latestVersion,
      onMetricsChange,
      tabbableStar,
    ],
  );

  const handleDeleteReview = useCallback(async () => {
    setFormError(null);
    setFormNoticeKind(null);
    setDeleteReviewError(null);
    setDeleting(true);
    try {
      const result = await deletePluginReviewRequest(plugin.id);
      setSummary(result.summary);
      setOwnReview(null);
      setFormRating(0);
      setHoverRating(0);
      setFormPluginVersion(defaultPluginVersion);
      setFormCubismVersion("");
      initializedFromOwnRef.current = false;
      pendingFocusRef.current = { type: "afterDeleteReview" };
      setConfirmDeleteReview(false);
      setFormNoticeKind("deleted");
      onMetricsChange?.(result.metrics);
      setPage(1);
      setRefreshToken((n) => n + 1);
    } catch (err) {
      setDeleteReviewError(extractReviewErrorDescriptor(err));
    } finally {
      setDeleting(false);
    }
  }, [plugin.id, defaultPluginVersion, onMetricsChange]);

  const handleSaveReply = useCallback(
    async (reviewId: string) => {
      const trimmed = replyDraft.trim();
      if (!trimmed) return;
      setSavingReply(true);
      clearReplyFeedback(reviewId);
      try {
        const result = await submitMaintainerReply({
          pluginId: plugin.id,
          reviewId,
          body: trimmed,
        });
        if (unrepliedOnly) {
          setReviews((prev) => prev.filter((item) => item.reviewId !== reviewId));
          setRefreshToken((n) => n + 1);
        } else {
          setReviews((prev) =>
            prev.map((item) =>
              item.reviewId === reviewId ? { ...item, reply: result.reply } : item,
            ),
          );
          pendingFocusRef.current = { type: "editReplyButton", reviewId };
        }
        setReplyingReviewId(null);
        setReplyDraft("");
        setReplyNoticeKindById((prev) => ({ ...prev, [reviewId]: "saved" }));
      } catch (err) {
        setReplyErrorById((prev) => ({
          ...prev,
          [reviewId]: { action: "replySave", error: extractReviewErrorDescriptor(err) },
        }));
      } finally {
        setSavingReply(false);
      }
    },
    [plugin.id, replyDraft, clearReplyFeedback, unrepliedOnly],
  );

  const handleDeleteReply = useCallback(
    async (reviewId: string) => {
      setDeletingReply(true);
      setDeleteReplyError(null);
      clearReplyFeedback(reviewId);
      try {
        await deleteMaintainerReplyRequest({ pluginId: plugin.id, reviewId });
        setReviews((prev) =>
          prev.map((item) => (item.reviewId === reviewId ? { ...item, reply: null } : item)),
        );
        deleteReplyTargetReviewIdRef.current = reviewId;
        pendingFocusRef.current = { type: "afterDeleteReply", reviewId };
        setConfirmDeleteReplyTarget(null);
        setReplyNoticeKindById((prev) => ({ ...prev, [reviewId]: "deleted" }));
      } catch (err) {
        setDeleteReplyError(extractReviewErrorDescriptor(err));
      } finally {
        setDeletingReply(false);
      }
    },
    [plugin.id, clearReplyFeedback],
  );

  const hasOtherFilters =
    ratingFilter !== null || pluginVersionFilter !== "" || cubismVersionFilter !== "";
  const hasActiveFilters = hasOtherFilters || unrepliedOnly;

  const handleToggleUnreplied = useCallback(() => {
    setHasInteracted(true);
    setUnrepliedOnly((prev) => {
      const next = !prev;
      syncUnrepliedQueryParam(next);
      return next;
    });
    setPage(1);
  }, [syncUnrepliedQueryParam]);

  const clearFilters = () => {
    setHasInteracted(true);
    setRatingFilter(null);
    setPluginVersionFilter("");
    setCubismVersionFilter("");
    setUnrepliedOnly(false);
    syncUnrepliedQueryParam(false);
    setPage(1);
  };

  const returnPath = `${pathname.startsWith("/") ? pathname : `/${pathname}`}#plugin-reviews`;
  const isAuthenticated = Boolean(session?.authenticated && session.user);
  const devMockEnabled = Boolean(session?.capabilities?.devMockEnabled);
  const hasLegacyReviewBody = Boolean(ownReview?.body.trim());
  const formattedAverage =
    summary.ratingCount > 0 && summary.ratingAverage !== null
      ? formatRatingAverage(summary.ratingAverage)
      : null;
  const formErrorMessage = formError
    ? resolveReviewErrorMessage(formError, "submit", reviewsCopy)
    : null;
  const formNoticeMessage =
    formNoticeKind === "saved"
      ? reviewsCopy.reviewSavedNotice
      : formNoticeKind === "deleted"
        ? reviewsCopy.reviewDeletedNotice
        : null;
  const loadErrorMessage = loadError
    ? resolveReviewErrorMessage(loadError, "load", reviewsCopy)
    : null;
  const deleteReviewErrorMessage = deleteReviewError
    ? resolveReviewErrorMessage(deleteReviewError, "delete", reviewsCopy)
    : null;
  const deleteReplyErrorMessage = deleteReplyError
    ? resolveReviewErrorMessage(deleteReplyError, "replyDelete", reviewsCopy)
    : null;
  const reviewsLiveStatusMessage = useMemo(
    () =>
      formatReviewsLiveStatus(
        {
          hasInteracted,
          loading,
          loadError,
          reviewsCount: reviews.length,
          pagination,
          sort,
          hasActiveFilters,
          unrepliedOnly,
          hasOtherFilters,
        },
        reviewsCopy,
      ),
    [
      hasInteracted,
      loading,
      loadError,
      reviews.length,
      pagination,
      sort,
      hasActiveFilters,
      unrepliedOnly,
      hasOtherFilters,
      reviewsCopy,
    ],
  );

  return (
    <section
      id="plugin-reviews"
      aria-labelledby="plugin-reviews-heading"
      className="mt-14 pt-10 border-t border-[var(--tb-border)] scroll-mt-24"
    >
      <div className="mb-6">
        <h2
          id="plugin-reviews-heading"
          className="text-2xl font-bold text-[var(--tb-ink)] tracking-tight"
        >
          {reviewsCopy.sectionTitle}
        </h2>
        <p className="mt-1 text-sm text-[var(--tb-muted)]">{reviewsCopy.sectionSubtitle}</p>
        <p className="mt-2 text-xs text-[var(--tb-muted)] leading-relaxed">
          {reviewsCopy.disclaimerNote}
        </p>
      </div>

      {/* Rating Summary + Star Distribution */}
      <div className="mb-8 grid grid-cols-1 md:grid-cols-12 gap-6 rounded-2xl border border-[var(--tb-border)] bg-white p-6">
        <div className="md:col-span-4 flex flex-col justify-center items-start md:items-center md:border-r md:border-[var(--tb-border)] md:pr-6">
          <div
            className="text-4xl font-bold font-mono text-[var(--tb-ink)]"
            aria-hidden={formattedAverage !== null ? "true" : undefined}
          >
            {formattedAverage ?? "—"}
          </div>
          {formattedAverage !== null && (
            <span className="sr-only">
              {reviewsCopy.averageOutOfFive.replace("{rating}", formattedAverage)}
            </span>
          )}
          <div className="mt-2">
            <StaticStars rating={summary.ratingAverage ?? 0} size={18} />
          </div>
          <div className="mt-1.5 text-xs font-mono text-[var(--tb-muted)]">
            {reviewsCopy.reviewsCount.replace("{count}", String(summary.ratingCount))}
          </div>
        </div>

        <div className="md:col-span-8 flex flex-col justify-center gap-2">
          {STAR_LEVELS.map((star) => {
            const count = summary.histogram[star] ?? 0;
            const pct =
              summary.ratingCount > 0 ? Math.round((count / summary.ratingCount) * 100) : 0;
            const isSelected = ratingFilter === star;
            return (
              <button
                key={star}
                type="button"
                onClick={() => {
                  setHasInteracted(true);
                  setRatingFilter((prev) => (prev === star ? null : star));
                  setPage(1);
                }}
                aria-pressed={isSelected}
                className={`tb-focus-ring group flex items-center gap-3 rounded-lg px-2 py-1 text-left transition-colors cursor-pointer ${
                  isSelected
                    ? "bg-[var(--tb-soft)] text-[var(--tb-violet)]"
                    : "hover:bg-[var(--tb-paper)] text-[var(--tb-ink)]"
                }`}
              >
                <span className="w-14 shrink-0 font-mono text-xs font-medium">
                  {reviewsCopy.starRowLabel.replace("{star}", String(star))}
                </span>
                <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-[var(--tb-soft)]">
                  <span
                    className="block h-full rounded-full bg-[var(--tb-star-gold)] transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </span>
                <span
                  className={`w-10 shrink-0 text-right font-mono text-xs ${
                    isSelected ? "text-[var(--tb-muted-on-soft)]" : "text-[var(--tb-muted)]"
                  }`}
                >
                  {count}
                </span>
                <span className="sr-only">
                  {" — "}
                  {reviewsCopy.filterByStarHint.replace("{star}", String(star))}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Review Composer or OAuth Sign-In Prompt */}
      <div className="mb-8 rounded-2xl border border-[var(--tb-border)] bg-white p-6">
        {authLoading ? (
          <div
            role="status"
            aria-busy="true"
            className="flex min-h-[56px] items-center gap-2.5 text-sm text-[var(--tb-muted)]"
          >
            <Loader2
              size={16}
              className="animate-spin text-[var(--tb-violet)] shrink-0"
              aria-hidden="true"
            />
            <span>{reviewsCopy.checkingSession}</span>
          </div>
        ) : isAuthenticated ? (
          <form onSubmit={(e) => void handleSubmitReview(e)} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[var(--tb-ink)]">
                {ownReview ? reviewsCopy.editReviewHeading : reviewsCopy.writeReviewHeading}
              </h3>
              {session?.user && (
                <span className="font-mono text-xs text-[var(--tb-muted)]">
                  @{session.user.login}
                </span>
              )}
            </div>

            <div>
              <span className="block text-xs font-semibold text-[var(--tb-ink)] mb-1.5">
                {reviewsCopy.ratingFieldLabel}
              </span>
              <div
                role="radiogroup"
                aria-label={reviewsCopy.ratingFieldLabel}
                aria-required="true"
                aria-invalid={isRatingRequiredError ? "true" : undefined}
                aria-describedby={isRatingRequiredError ? "review-form-error" : undefined}
                className="inline-flex items-center gap-1"
              >
                {[1, 2, 3, 4, 5].map((star) => {
                  const active = (hoverRating || formRating) >= star;
                  return (
                    <button
                      key={star}
                      ref={(el) => {
                        starButtonRefs.current[star - 1] = el;
                      }}
                      type="button"
                      role="radio"
                      tabIndex={star === tabbableStar ? 0 : -1}
                      aria-checked={formRating === star}
                      aria-label={reviewsCopy.selectStarLabel.replace("{star}", String(star))}
                      onClick={() => handleSelectRating(star)}
                      onKeyDown={(event) => {
                        const nextStar = resolveNextStarFromKey(star, event.key);
                        if (nextStar !== null) {
                          event.preventDefault();
                          handleSelectRating(nextStar);
                          starButtonRefs.current[nextStar - 1]?.focus();
                        }
                      }}
                      onMouseEnter={() => setHoverRating(star)}
                      onMouseLeave={() => setHoverRating(0)}
                      className="tb-focus-ring rounded-md p-1 transition-transform hover:scale-110 cursor-pointer"
                    >
                      <Star
                        size={24}
                        aria-hidden="true"
                        className={
                          active
                            ? "fill-[var(--tb-star-gold)] text-[var(--tb-star-gold-stroke)]"
                            : "fill-transparent text-[var(--tb-muted)]"
                        }
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="review-plugin-version"
                  className="block text-xs font-semibold text-[var(--tb-ink)] mb-1.5"
                >
                  {reviewsCopy.pluginVersionFieldLabel}
                </label>
                <div className="relative">
                  <select
                    id="review-plugin-version"
                    value={formPluginVersion}
                    onChange={(e) => setFormPluginVersion(e.target.value)}
                    className="tb-focus-ring tb-form-control w-full appearance-none rounded-xl border bg-[var(--tb-paper)] px-3.5 py-2 pr-9 font-mono text-xs text-[var(--tb-ink)] transition-colors"
                  >
                    {pluginVersionOptions.map((ver) => (
                      <option key={ver} value={ver}>
                        v{ver}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={14}
                    aria-hidden="true"
                    className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--tb-muted)]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="review-cubism-version"
                  className="block text-xs font-semibold text-[var(--tb-ink)] mb-1.5"
                >
                  {reviewsCopy.cubismVersionFieldLabel}
                </label>
                <div className="relative">
                  <select
                    id="review-cubism-version"
                    value={formCubismVersion}
                    onChange={(e) => setFormCubismVersion(e.target.value)}
                    className="tb-focus-ring tb-form-control w-full appearance-none rounded-xl border bg-[var(--tb-paper)] px-3.5 py-2 pr-9 font-mono text-xs text-[var(--tb-ink)] transition-colors"
                  >
                    <option value="">{reviewsCopy.cubismVersionOptionalNone}</option>
                    {cubismVersionOptions.map((cv) => (
                      <option key={cv} value={cv}>
                        Cubism {cv}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={14}
                    aria-hidden="true"
                    className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--tb-muted)]"
                  />
                </div>
              </div>
            </div>

            {hasLegacyReviewBody && ownReview && (
              <div
                data-testid="legacy-review-body-notice"
                className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-4 py-3 space-y-2"
              >
                <p className="text-xs leading-relaxed text-[var(--tb-ink)]">
                  {reviewsCopy.legacyReviewBodyPreservedNotice}
                </p>
                <details className="group">
                  <summary className="tb-focus-ring inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md text-xs font-semibold text-[var(--tb-violet)] hover:underline">
                    <ChevronDown
                      size={13}
                      aria-hidden="true"
                      className="transition-transform group-open:rotate-180"
                    />
                    <span>{reviewsCopy.legacyReviewBodySummaryLabel}</span>
                  </summary>
                  <p className="mt-2 rounded-lg border border-[var(--tb-border)] bg-white px-3 py-2 text-xs leading-relaxed text-[var(--tb-ink)] whitespace-pre-wrap break-words">
                    {ownReview.body}
                  </p>
                </details>
              </div>
            )}

            {formErrorMessage && (
              <StatusBanner id="review-form-error" tone="error" density="compact">
                <span>{formErrorMessage}</span>
              </StatusBanner>
            )}
            {formNoticeMessage && (
              <StatusBanner tone="success" density="compact">
                <span>{formNoticeMessage}</span>
              </StatusBanner>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={submitting || deleting}
                className="tb-focus-ring inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--tb-deep)] transition-colors cursor-pointer disabled:opacity-60"
              >
                {submitting && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                <span>
                  {submitting
                    ? reviewsCopy.submittingReview
                    : ownReview
                      ? reviewsCopy.updateReview
                      : reviewsCopy.submitReview}
                </span>
              </button>
              {ownReview && (
                <button
                  ref={deleteReviewTriggerRef}
                  type="button"
                  onClick={() => {
                    setDeleteReviewError(null);
                    setConfirmDeleteReview(true);
                  }}
                  disabled={submitting || deleting}
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>{deleting ? reviewsCopy.deletingReview : reviewsCopy.deleteReview}</span>
                </button>
              )}
            </div>
          </form>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-[var(--tb-ink)]">
                {reviewsCopy.signInPromptTitle}
              </h3>
              <p className="mt-1 text-sm text-[var(--tb-muted)]">{reviewsCopy.signInPromptBody}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {session?.capabilities?.oauthConfigured && (
                <a
                  href={buildGitHubLoginHref(returnPath)}
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full bg-[var(--tb-violet)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--tb-deep)] transition-colors"
                >
                  <GitHubIcon size={14} />
                  <span>{copy.auth.signInWithGitHub}</span>
                </a>
              )}
              {session?.capabilities?.discordOauthConfigured && (
                <a
                  href={buildDiscordLoginHref(returnPath)}
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-2 text-xs font-semibold text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors"
                >
                  <DiscordIcon size={14} />
                  <span>{copy.auth.signInWithDiscord}</span>
                </a>
              )}
              {session?.capabilities?.googleOauthConfigured && (
                <a
                  href={buildGoogleLoginHref(returnPath)}
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-2 text-xs font-semibold text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors"
                >
                  <GoogleIcon size={14} />
                  <span>{copy.auth.signInWithGoogle}</span>
                </a>
              )}
              {devMockEnabled && (
                <a
                  href={buildGitHubLoginHref(returnPath, { mock: true })}
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-violet)] bg-[var(--tb-soft)] px-4 py-2 text-xs font-semibold text-[var(--tb-violet)] hover:bg-[var(--tb-violet)] hover:text-white transition-colors"
                >
                  <Sparkles size={14} aria-hidden="true" />
                  <span>{copy.auth.devPreviewSignIn}</span>
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Filter & Sort Controls */}
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="relative">
          <label htmlFor="reviews-sort-select" className="sr-only">
            {reviewsCopy.sortLabel}
          </label>
          <select
            id="reviews-sort-select"
            aria-label={reviewsCopy.sortLabel}
            value={sort}
            onChange={(e) => {
              setHasInteracted(true);
              setSort(e.target.value as ReviewSortOption);
              setPage(1);
            }}
            className="tb-focus-ring tb-form-control appearance-none rounded-full border bg-white pl-3.5 pr-8 py-1.5 text-xs font-medium text-[var(--tb-ink)] transition-colors cursor-pointer"
          >
            <option value="newest">{reviewsCopy.sortNewest}</option>
            <option value="rating-desc">{reviewsCopy.sortHighest}</option>
            <option value="rating-asc">{reviewsCopy.sortLowest}</option>
          </select>
          <ChevronDown
            size={13}
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--tb-muted)]"
          />
        </div>

        <div className="relative">
          <label htmlFor="reviews-rating-filter" className="sr-only">
            {reviewsCopy.filterRatingLabel}
          </label>
          <select
            id="reviews-rating-filter"
            aria-label={reviewsCopy.filterRatingLabel}
            value={ratingFilter ? String(ratingFilter) : ""}
            onChange={(e) => {
              setHasInteracted(true);
              setRatingFilter(e.target.value ? Number(e.target.value) : null);
              setPage(1);
            }}
            className="tb-focus-ring tb-form-control appearance-none rounded-full border bg-white pl-3.5 pr-8 py-1.5 text-xs font-medium text-[var(--tb-ink)] transition-colors cursor-pointer"
          >
            <option value="">{reviewsCopy.allRatings}</option>
            {STAR_LEVELS.map((star) => (
              <option key={star} value={String(star)}>
                {reviewsCopy.starOption.replace("{star}", String(star))}
              </option>
            ))}
          </select>
          <ChevronDown
            size={13}
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--tb-muted)]"
          />
        </div>

        <div className="relative">
          <label htmlFor="reviews-plugin-version-filter" className="sr-only">
            {reviewsCopy.filterPluginVersionLabel}
          </label>
          <select
            id="reviews-plugin-version-filter"
            aria-label={reviewsCopy.filterPluginVersionLabel}
            value={pluginVersionFilter}
            onChange={(e) => {
              setHasInteracted(true);
              setPluginVersionFilter(e.target.value);
              setPage(1);
            }}
            className="tb-focus-ring tb-form-control appearance-none rounded-full border bg-white pl-3.5 pr-8 py-1.5 font-mono text-xs font-medium text-[var(--tb-ink)] transition-colors cursor-pointer"
          >
            <option value="">{reviewsCopy.allPluginVersions}</option>
            {pluginVersionOptions.map((ver) => (
              <option key={ver} value={ver}>
                v{ver}
              </option>
            ))}
          </select>
          <ChevronDown
            size={13}
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--tb-muted)]"
          />
        </div>

        {cubismVersionOptions.length > 0 && (
          <div className="relative">
            <label htmlFor="reviews-cubism-version-filter" className="sr-only">
              {reviewsCopy.filterCubismVersionLabel}
            </label>
            <select
              id="reviews-cubism-version-filter"
              aria-label={reviewsCopy.filterCubismVersionLabel}
              value={cubismVersionFilter}
              onChange={(e) => {
                setHasInteracted(true);
                setCubismVersionFilter(e.target.value);
                setPage(1);
              }}
              className="tb-focus-ring tb-form-control appearance-none rounded-full border bg-white pl-3.5 pr-8 py-1.5 font-mono text-xs font-medium text-[var(--tb-ink)] transition-colors cursor-pointer"
            >
              <option value="">{reviewsCopy.allCubismVersions}</option>
              {cubismVersionOptions.map((cv) => (
                <option key={cv} value={cv}>
                  Cubism {cv}
                </option>
              ))}
            </select>
            <ChevronDown
              size={13}
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--tb-muted)]"
            />
          </div>
        )}

        <button
          type="button"
          onClick={handleToggleUnreplied}
          aria-pressed={unrepliedOnly}
          className={`tb-focus-ring inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
            unrepliedOnly
              ? "border-amber-400 bg-amber-50 text-amber-950 font-semibold"
              : "border-[var(--tb-border)] bg-white text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
          }`}
        >
          <MessageSquare size={12} aria-hidden="true" />
          <span>{reviewsCopy.filterUnrepliedOnly}</span>
        </button>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="tb-focus-ring rounded-full px-3 py-1.5 text-xs font-semibold text-[var(--tb-violet)] hover:bg-[var(--tb-soft)] transition-colors cursor-pointer"
          >
            {reviewsCopy.clearFilters}
          </button>
        )}
      </div>

      {/* Persistently mounted polite live region for filter, sort, pagination, and loading updates */}
      <LiveRegion message={reviewsLiveStatusMessage} />

      {/* Review List */}
      <div ref={reviewsListTopRef} tabIndex={-1} className="tb-focus-ring scroll-mt-24 rounded-2xl">
        {loading ? (
          <div
            className="flex items-center gap-2 rounded-2xl border border-[var(--tb-border)] bg-white p-6 text-sm text-[var(--tb-muted)]"
            aria-busy="true"
          >
            <Loader2
              size={16}
              className="animate-spin text-[var(--tb-violet)]"
              aria-hidden="true"
            />
            <span>{reviewsCopy.loadingReviews}</span>
          </div>
        ) : loadErrorMessage ? (
          <StatusBanner
            tone="error"
            density="compact"
            actions={
              <button
                type="button"
                onClick={() => {
                  setHasInteracted(true);
                  setRefreshToken((n) => n + 1);
                }}
                className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 transition-colors cursor-pointer"
              >
                <RotateCw size={12} aria-hidden="true" />
                <span>{reviewsCopy.retryLoadReviews}</span>
              </button>
            }
          >
            <span>{loadErrorMessage}</span>
          </StatusBanner>
        ) : reviews.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--tb-border)] bg-white/70 p-8 text-center text-sm text-[var(--tb-muted)] space-y-3">
            <p>
              {unrepliedOnly &&
              ratingFilter === null &&
              pluginVersionFilter === "" &&
              cubismVersionFilter === ""
                ? reviewsCopy.noUnrepliedReviews
                : hasActiveFilters
                  ? reviewsCopy.noFilteredReviews
                  : reviewsCopy.noReviewsYet}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="tb-focus-ring inline-flex items-center justify-center rounded-full border border-[var(--tb-border)] bg-white px-4 py-1.5 text-xs font-semibold text-[var(--tb-violet)] hover:border-[var(--tb-violet)] hover:bg-[var(--tb-soft)] transition-colors cursor-pointer"
              >
                {reviewsCopy.clearFilters}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {reviews.map((review) => {
              const isReplying = replyingReviewId === review.reviewId;
              return (
                <article
                  key={review.reviewId}
                  className="rounded-2xl border border-[var(--tb-border)] bg-white p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      {isSafeAvatarUrl(review.authorAvatarUrl) ? (
                        <Image
                          src={review.authorAvatarUrl}
                          alt={review.authorLogin}
                          width={32}
                          height={32}
                          unoptimized
                          className="h-8 w-8 rounded-full border border-[var(--tb-border)] object-cover"
                        />
                      ) : (
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--tb-border)] bg-[var(--tb-soft)] text-[var(--tb-violet)]">
                          <User size={15} aria-hidden="true" />
                        </span>
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[var(--tb-ink)]">
                            {review.authorName || `@${review.authorLogin}`}
                          </span>
                          <span className="font-mono text-xs text-[var(--tb-muted)]">
                            @{review.authorLogin}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2">
                          <StaticStars rating={review.rating} size={13} />
                          <span className="sr-only">
                            {reviewsCopy.averageOutOfFive.replace(
                              "{rating}",
                              String(review.rating),
                            )}
                          </span>
                          <time
                            dateTime={review.updatedAt}
                            className="font-mono text-[11px] text-[var(--tb-muted)]"
                          >
                            {formatReviewDate(review.updatedAt, language)}
                          </time>
                          {review.edited && (
                            <span className="font-mono text-[11px] text-[var(--tb-muted)]">
                              ({reviewsCopy.editedBadge})
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md border border-[var(--tb-border)] bg-[var(--tb-paper)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--tb-ink)]">
                        {reviewsCopy.pluginVersionTag.replace("{version}", review.pluginVersion)}
                      </span>
                      {review.cubismVersion && (
                        <span className="rounded-md border border-orange-200 bg-orange-50 px-2 py-0.5 font-mono text-[11px] font-medium text-orange-800">
                          {reviewsCopy.cubismVersionTag.replace("{version}", review.cubismVersion)}
                        </span>
                      )}
                    </div>
                  </div>

                  {review.body && (
                    <p className="mt-3 text-sm leading-relaxed text-[var(--tb-ink)] whitespace-pre-wrap break-words">
                      {review.body}
                    </p>
                  )}

                  {/* Official Maintainer Reply */}
                  {review.reply && !isReplying && (
                    <div className="mt-4 rounded-xl border border-[var(--tb-violet)]/30 bg-[var(--tb-soft)]/50 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--tb-violet)] px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-white">
                            <ShieldCheck size={11} aria-hidden="true" />
                            <span>{reviewsCopy.maintainerBadge}</span>
                          </span>
                          <span className="font-mono text-xs font-semibold text-[var(--tb-ink)]">
                            @{review.reply.authorLogin}
                          </span>
                          <time
                            dateTime={review.reply.updatedAt}
                            className="font-mono text-[11px] text-[var(--tb-muted-on-soft)]"
                          >
                            {formatReviewDate(review.reply.updatedAt, language)}
                          </time>
                        </div>
                        {canReply && (
                          <div className="flex items-center gap-1 -my-1 -mr-2">
                            <button
                              ref={(el) => {
                                if (el) {
                                  editReplyButtonRefs.current[review.reviewId] = el;
                                } else {
                                  delete editReplyButtonRefs.current[review.reviewId];
                                }
                              }}
                              type="button"
                              onClick={() => {
                                clearReplyFeedback(review.reviewId);
                                pendingFocusRef.current = {
                                  type: "replyTextarea",
                                  reviewId: review.reviewId,
                                };
                                setReplyingReviewId(review.reviewId);
                                setReplyDraft(review.reply?.body ?? "");
                              }}
                              className="tb-focus-ring inline-flex items-center justify-center min-h-6 min-w-6 px-2 py-1 rounded-sm text-xs font-semibold text-[var(--tb-violet)] hover:underline cursor-pointer"
                            >
                              {reviewsCopy.editReplyAction}
                            </button>
                            <button
                              type="button"
                              disabled={savingReply || deletingReply}
                              onClick={(event) => {
                                deleteReplyTriggerRef.current = event.currentTarget;
                                deleteReplyTargetReviewIdRef.current = review.reviewId;
                                clearReplyFeedback(review.reviewId);
                                setDeleteReplyError(null);
                                setConfirmDeleteReplyTarget(review);
                              }}
                              className="tb-focus-ring inline-flex items-center justify-center min-h-6 min-w-6 px-2 py-1 rounded-sm text-xs font-semibold text-rose-700 hover:underline cursor-pointer disabled:opacity-60"
                            >
                              {reviewsCopy.deleteReplyAction}
                            </button>
                          </div>
                        )}
                      </div>
                      <p className="text-sm leading-relaxed text-[var(--tb-ink)] whitespace-pre-wrap break-words">
                        {review.reply.body}
                      </p>
                    </div>
                  )}

                  {canReply && !review.reply && !isReplying && (
                    <div className="mt-3">
                      <button
                        ref={(el) => {
                          if (el) {
                            replyButtonRefs.current[review.reviewId] = el;
                          } else {
                            delete replyButtonRefs.current[review.reviewId];
                          }
                        }}
                        type="button"
                        onClick={() => {
                          clearReplyFeedback(review.reviewId);
                          pendingFocusRef.current = {
                            type: "replyTextarea",
                            reviewId: review.reviewId,
                          };
                          setReplyingReviewId(review.reviewId);
                          setReplyDraft("");
                        }}
                        className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3 py-1 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
                      >
                        <MessageSquare size={12} aria-hidden="true" />
                        <span>{reviewsCopy.replyAction}</span>
                      </button>
                    </div>
                  )}

                  {canReply && isReplying && (
                    <div className="mt-4 rounded-xl border border-[var(--tb-violet)]/40 bg-[var(--tb-paper)] p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor={`review-reply-input-${review.reviewId}`}
                          className="text-xs font-semibold text-[var(--tb-ink)]"
                        >
                          {reviewsCopy.replyHeading}
                        </label>
                        <span
                          id={`review-reply-counter-${review.reviewId}`}
                          className="font-mono text-[11px] text-[var(--tb-muted)]"
                        >
                          {reviewsCopy.charCounter
                            .replace("{used}", String(replyDraft.length))
                            .replace("{max}", String(MAX_BODY_CHARS))}
                        </span>
                      </div>
                      <textarea
                        ref={replyTextareaRef}
                        id={`review-reply-input-${review.reviewId}`}
                        aria-describedby={`review-reply-counter-${review.reviewId}`}
                        rows={3}
                        maxLength={MAX_BODY_CHARS}
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        placeholder={reviewsCopy.replyPlaceholder}
                        className="tb-focus-ring tb-form-control w-full rounded-xl border bg-white px-3 py-2 text-sm text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] transition-colors"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={savingReply || deletingReply || replyDraft.trim().length === 0}
                          onClick={() => void handleSaveReply(review.reviewId)}
                          className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full bg-[var(--tb-violet)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--tb-deep)] transition-colors cursor-pointer disabled:opacity-60"
                        >
                          {savingReply ? reviewsCopy.savingReply : reviewsCopy.saveReply}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            clearReplyFeedback(review.reviewId);
                            pendingFocusRef.current = {
                              type: review.reply ? "editReplyButton" : "replyButton",
                              reviewId: review.reviewId,
                            };
                            setReplyingReviewId(null);
                            setReplyDraft("");
                          }}
                          className="tb-focus-ring rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] transition-colors cursor-pointer"
                        >
                          {reviewsCopy.cancelAction}
                        </button>
                      </div>
                    </div>
                  )}

                  {replyErrorById[review.reviewId] && (
                    <StatusBanner tone="error" density="compact" className="mt-3">
                      <span>
                        {resolveReviewErrorMessage(
                          replyErrorById[review.reviewId].error,
                          replyErrorById[review.reviewId].action,
                          reviewsCopy,
                        )}
                      </span>
                    </StatusBanner>
                  )}
                  {replyNoticeKindById[review.reviewId] && (
                    <StatusBanner tone="success" density="compact" className="mt-3">
                      <span>
                        {replyNoticeKindById[review.reviewId] === "saved"
                          ? reviewsCopy.replySavedNotice
                          : reviewsCopy.replyDeletedNotice}
                      </span>
                    </StatusBanner>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        <Pagination
          currentPage={reviewCurrentPage}
          totalPages={pagination.totalPages}
          totalItems={reviewTotalItems}
          startItem={reviewStartItem}
          endItem={reviewEndItem}
          onPageChange={handlePageChange}
          labels={reviewPaginationLabels}
        />
      </div>
      {/* Delete Review Confirmation Dialog */}
      <Dialog
        open={Boolean(isAuthenticated && ownReview && confirmDeleteReview)}
        onOpenChange={(open) => {
          if (!open && !deleting) {
            setConfirmDeleteReview(false);
            setDeleteReviewError(null);
          }
        }}
      >
        <DialogContent
          className="max-w-md rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-xl"
          finalFocus={resolveDeleteReviewFinalFocus}
        >
          <div className="flex items-start justify-between gap-4 mb-4">
            <DialogHeader>
              <DialogTitle className="text-base font-bold text-[var(--tb-ink)]">
                {hasLegacyReviewBody
                  ? reviewsCopy.deleteReviewWithBodyConfirmTitle
                  : reviewsCopy.deleteReviewConfirmTitle}
              </DialogTitle>
              <DialogDescription className="text-sm text-[var(--tb-muted)] leading-relaxed">
                {hasLegacyReviewBody
                  ? reviewsCopy.deleteReviewWithBodyConfirmDescription
                  : reviewsCopy.deleteReviewConfirmDescription}
              </DialogDescription>
            </DialogHeader>
            <DialogClose
              aria-label={copy.auth.closeModal}
              disabled={deleting}
              className="tb-focus-ring rounded-lg p-1.5 text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)] transition-colors cursor-pointer disabled:opacity-50"
            >
              <X size={16} aria-hidden="true" />
            </DialogClose>
          </div>

          {ownReview && (
            <div className="mb-4 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-4 py-3 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <StaticStars rating={ownReview.rating} size={13} />
                <span className="font-mono text-xs text-[var(--tb-muted)]">
                  {reviewsCopy.pluginVersionTag.replace("{version}", ownReview.pluginVersion)}
                </span>
                {ownReview.cubismVersion && (
                  <span className="font-mono text-xs text-[var(--tb-muted)]">
                    {reviewsCopy.cubismVersionTag.replace("{version}", ownReview.cubismVersion)}
                  </span>
                )}
              </div>
              {ownReview.body && (
                <p className="text-xs text-[var(--tb-ink)] leading-relaxed break-words">
                  {truncatePreviewText(ownReview.body)}
                </p>
              )}
            </div>
          )}

          {deleteReviewErrorMessage && (
            <StatusBanner tone="error" density="compact" className="mb-4">
              <span>{deleteReviewErrorMessage}</span>
            </StatusBanner>
          )}

          <DialogFooter className="pt-4 border-t border-[var(--tb-border)]">
            <DialogClose
              disabled={deleting}
              className="tb-focus-ring inline-flex items-center justify-center rounded-full border border-[var(--tb-border)] bg-white px-4 py-2 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-50"
            >
              {reviewsCopy.cancelAction}
            </DialogClose>
            <button
              type="button"
              disabled={deleting || !ownReview}
              onClick={() => void handleDeleteReview()}
              className="tb-focus-ring inline-flex items-center justify-center gap-1.5 rounded-full border border-rose-700 bg-rose-700 px-5 py-2 text-xs font-semibold text-white hover:bg-rose-800 transition-colors cursor-pointer disabled:opacity-50"
            >
              {deleting ? (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 size={13} aria-hidden="true" />
              )}
              <span>
                {deleting
                  ? reviewsCopy.deletingReview
                  : hasLegacyReviewBody
                    ? reviewsCopy.deleteReviewWithBodyConfirmButton
                    : reviewsCopy.deleteReviewConfirmButton}
              </span>
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Maintainer Reply Confirmation Dialog */}
      <Dialog
        open={Boolean(isAuthenticated && canReply && confirmDeleteReplyTarget?.reply)}
        onOpenChange={(open) => {
          if (!open && !deletingReply) {
            setConfirmDeleteReplyTarget(null);
            setDeleteReplyError(null);
          }
        }}
      >
        <DialogContent
          className="max-w-md rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-xl"
          finalFocus={resolveDeleteReplyFinalFocus}
        >
          <div className="flex items-start justify-between gap-4 mb-4">
            <DialogHeader>
              <DialogTitle className="text-base font-bold text-[var(--tb-ink)]">
                {reviewsCopy.deleteReplyConfirmTitle}
              </DialogTitle>
              <DialogDescription className="text-sm text-[var(--tb-muted)] leading-relaxed">
                {reviewsCopy.deleteReplyConfirmDescription}
              </DialogDescription>
            </DialogHeader>
            <DialogClose
              aria-label={copy.auth.closeModal}
              disabled={deletingReply}
              className="tb-focus-ring rounded-lg p-1.5 text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)] transition-colors cursor-pointer disabled:opacity-50"
            >
              <X size={16} aria-hidden="true" />
            </DialogClose>
          </div>

          {confirmDeleteReplyTarget?.reply && (
            <div className="mb-4 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-4 py-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--tb-muted)]">
                <span className="font-medium text-[var(--tb-ink)]">
                  {reviewsCopy.replyTargetAuthorLabel.replace(
                    "{author}",
                    confirmDeleteReplyTarget.authorLogin,
                  )}
                </span>
                <span className="font-mono">@{confirmDeleteReplyTarget.reply.authorLogin}</span>
              </div>
              <p className="text-xs text-[var(--tb-ink)] leading-relaxed break-words">
                {truncatePreviewText(confirmDeleteReplyTarget.reply.body)}
              </p>
            </div>
          )}

          {deleteReplyErrorMessage && (
            <StatusBanner tone="error" density="compact" className="mb-4">
              <span>{deleteReplyErrorMessage}</span>
            </StatusBanner>
          )}

          <DialogFooter className="pt-4 border-t border-[var(--tb-border)]">
            <DialogClose
              disabled={deletingReply}
              className="tb-focus-ring inline-flex items-center justify-center rounded-full border border-[var(--tb-border)] bg-white px-4 py-2 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-50"
            >
              {reviewsCopy.cancelAction}
            </DialogClose>
            <button
              type="button"
              disabled={deletingReply || !confirmDeleteReplyTarget}
              onClick={() => {
                if (confirmDeleteReplyTarget) {
                  void handleDeleteReply(confirmDeleteReplyTarget.reviewId);
                }
              }}
              className="tb-focus-ring inline-flex items-center justify-center gap-1.5 rounded-full border border-rose-700 bg-rose-700 px-5 py-2 text-xs font-semibold text-white hover:bg-rose-800 transition-colors cursor-pointer disabled:opacity-50"
            >
              {deletingReply ? (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 size={13} aria-hidden="true" />
              )}
              <span>
                {deletingReply ? reviewsCopy.deletingReply : reviewsCopy.deleteReplyConfirmButton}
              </span>
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
