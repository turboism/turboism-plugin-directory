"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy as CopyIcon,
  Crosshair,
  FileArchive,
  FileCheck2,
  FolderOpen,
  GitBranch,
  GitPullRequest,
  Loader2,
  Pencil,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  User,
  X,
} from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useAuthorProfile } from "@/components/author-profile-provider";
import { trustBadgeClassName } from "@/components/plugin-directory-shared";
import { useLanguage, type Copy } from "@/components/language-provider";
import { PermissionRiskSummaryStrip, PermissionTieredList } from "@/components/permission-list";
import { getPublisherSharedCopy, type PublisherSharedCopy } from "@/lib/i18n/publisher-shared";
import { getSubmissionErrors } from "@/lib/i18n/submission-errors";
import { getSubmitWizardCopy, type SubmitWizardCopy } from "@/lib/i18n/submit-wizard";
import { PublisherSignInGate } from "@/components/publisher-sign-in-gate";
import { usePublisherAuthSession } from "@/components/use-publisher-auth-session";
import { StatusBanner } from "@/components/ui/status-banner";
import { PluginMediaManager } from "@/components/plugin-media-manager";
import { type PluginMediaItem, type PluginMediaManifest } from "@/lib/media/media-manifest.mjs";
import {
  PUBLISHER_SUMMARY_LOCALES,
  type EligibleRepositoryRelease,
  type PreflightIssue,
  type PreflightSuccessResponse,
  type PublicRepositorySummary,
  type PublisherSummaryLocale,
  type ReleasesLookupResponse,
  type SubmissionApiErrorPayload,
  type SubmitPrSuccessResponse,
  formatByteSize,
  resolveSubmissionErrorMessage,
} from "@/lib/auth/client";
import { withBasePath } from "@/lib/base-path.mjs";
import { OFFICIAL_CATEGORIES } from "@/lib/catalog-v2/categories.mjs";
import { resolveLocalizedPlugin } from "@/lib/directory-view.mjs";
import { summarizePermissionRisks } from "@/lib/permissions/taxonomy.mjs";
import type { AuthorProfilePayload } from "@/lib/profile/constants.mjs";
import { evaluateAutoMergeEligibility } from "@/lib/submissions/auto-merge-policy.mjs";
import { resolvePluginPublicRoutePath } from "@/lib/submissions/slug-namespace.mjs";
import {
  CHUNK_BYTE_SIZE,
  CHUNK_UPLOAD_CONCURRENCY,
  CHUNK_UPLOAD_THRESHOLD_BYTES,
  MAX_TOTAL_UPLOAD_BYTES,
  type ChunkSessionFingerprint,
  clearChunkSession,
  clearSubmitOverridesDraft,
  createChunkUploadId,
  hasSubmitOverridesDraftContent,
  isAbortError,
  loadChunkSession,
  loadSubmitOverridesDraft,
  packDirectoryEntriesToZipBytes,
  saveChunkSessionReceipt,
  saveSubmitOverridesDraft,
  sha256HexBrowser,
  sliceBytesIntoChunks,
  toArrayBufferView,
  uploadChunksConcurrently,
} from "@/lib/submissions/client-chunk-packer";
import type { ChunkedUploadDescriptor } from "@/lib/submissions/chunk-staging.d.mts";
import {
  createInitialSubmitWizardState,
  submitWizardReducer,
  type SubmissionMode,
  type UploadProgressState,
} from "@/lib/submissions/submit-wizard-state";

export type { UploadProgressState };

export function useSubmitWizardState(options: {
  initialMode: SubmissionMode;
  initialRepoInput: string;
  initialSlugOverride: string;
}) {
  return useReducer(submitWizardReducer, options, createInitialSubmitWizardState);
}

interface WebKitFileEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: WebKitFileEntry[]) => void,
      error?: (err: unknown) => void,
    ) => void;
  };
}

async function readAllWebKitDirectoryEntries(
  dirEntry: WebKitFileEntry,
  prefix: string,
): Promise<Array<{ file: File; relativePath: string }>> {
  const reader = dirEntry.createReader?.();
  if (!reader) return [];
  const collected: WebKitFileEntry[] = [];
  for (;;) {
    const batch = await new Promise<WebKitFileEntry[]>((resolve) => {
      reader.readEntries(
        (entries) => resolve(entries),
        () => resolve([]),
      );
    });
    if (batch.length === 0) break;
    collected.push(...batch);
  }
  const results: Array<{ file: File; relativePath: string }> = [];
  for (const child of collected) {
    const childPath = prefix ? `${prefix}/${child.name}` : child.name;
    if (child.isFile && child.file) {
      const fileObj = await new Promise<File | null>((resolve) => {
        child.file?.(
          (f) => resolve(f),
          () => resolve(null),
        );
      });
      if (fileObj) {
        results.push({ file: fileObj, relativePath: childPath });
      }
    } else if (child.isDirectory) {
      const nested = await readAllWebKitDirectoryEntries(child, childPath);
      results.push(...nested);
    }
  }
  return results;
}

interface ManifestReleaseSummary {
  version: string;
  channel: string;
  turboismApi: string;
  requiresCubism: boolean;
  cubismVersions: string[];
  artifact: {
    fileName: string;
    sha256: string;
    size: number;
    url: string;
  };
}

function readStringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function readManifestReleaseSummary(release: Record<string, unknown>): ManifestReleaseSummary {
  const artifactRaw =
    typeof release.artifact === "object" && release.artifact !== null
      ? (release.artifact as Record<string, unknown>)
      : {};
  const cubismRaw = Array.isArray(release.cubismVersions)
    ? release.cubismVersions.filter((item): item is string => typeof item === "string")
    : [];
  return {
    version: readStringField(release, "version"),
    channel: readStringField(release, "channel"),
    turboismApi: readStringField(release, "turboismApi"),
    requiresCubism: Boolean(release.requiresCubism),
    cubismVersions: cubismRaw,
    artifact: {
      fileName: readStringField(artifactRaw, "fileName"),
      sha256: readStringField(artifactRaw, "sha256"),
      size: typeof artifactRaw.size === "number" ? artifactRaw.size : 0,
      url: readStringField(artifactRaw, "url"),
    },
  };
}

function computeUploadProgressPercent(progress: UploadProgressState): number {
  if (progress.phase === "verifying") return 100;
  if (progress.phase === "packing") return 5;
  if (progress.totalBytes > 0) {
    return Math.min(
      100,
      Math.max(0, Math.round((progress.uploadedBytes / progress.totalBytes) * 100)),
    );
  }
  if (progress.totalChunks > 0) {
    return Math.min(
      100,
      Math.max(0, Math.round((progress.completedChunks / progress.totalChunks) * 100)),
    );
  }
  return 0;
}

function riskBadgeClassName(riskLevel: string): string {
  if (riskLevel === "high") return "border-rose-300 bg-rose-50 text-rose-800";
  if (riskLevel === "medium") return "border-amber-300 bg-amber-50 text-amber-900";
  return "border-emerald-300 bg-emerald-50 text-emerald-800";
}

/**
 * Interactive two-step third-party plugin submission wizard (/submit):
 * Supports both Direct Package Upload (.jar / .zip / Folder drop — zero Git barrier)
 * and GitHub Release Import, plus custom Display Nickname, Custom Homepage & Support URLs,
 * and localized summaries.
 */
export function SubmitWizard() {
  const { copy, language, catalogLocale } = useLanguage();
  const submitCopy = getSubmitWizardCopy(language);
  const sharedCopy = getPublisherSharedCopy(language);
  const submissionErrors = getSubmissionErrors(language);
  const searchParams = useSearchParams();
  const repoQueryParam = searchParams.get("repo")?.trim() ?? "";
  const slugQueryParam = searchParams.get("slug")?.trim() ?? "";
  const modeQueryParam = searchParams.get("mode")?.trim() ?? "";

  const initialMode: SubmissionMode =
    modeQueryParam === "github" || (repoQueryParam.length > 0 && modeQueryParam !== "upload")
      ? "github"
      : "upload";

  const [state, dispatch] = useSubmitWizardState({
    initialMode,
    initialRepoInput: repoQueryParam,
    initialSlugOverride: slugQueryParam,
  });

  const {
    mode,
    step,
    repos,
    reposLoading,
    reposError,
    repoInput,
    releasesLoading,
    releasesError,
    releasesData,
    selectedTag,
    selectedAssetName,
    uploadTarget,
    stagedChunkedUpload,
    uploadProgressText,
    uploadProgress,
    uploadCancelledNotice,
    uploadStatusAnnouncement,
    dragActive,
    draft,
    draftRestored,
    draftClearedNotice,
    changelogPrefilledFromRelease,
    preflightLoading,
    preflightError,
    preflightResult,
    activeReadmeLocale,
    acknowledged,
    submittingPr,
    submitError,
    submitResult,
  } = state;

  const {
    slugOverride,
    categoryOverride,
    tagsInput,
    homepageUrl,
    supportUrl,
    summaryOverrides,
    mediaManifest,
    changelogInput,
  } = draft;

  const { authorProfile, userLogin, openAuthorProfileModal } = useAuthorProfile();

  const setMode = useCallback(
    (nextMode: SubmissionMode) => dispatch({ type: "SET_MODE", mode: nextMode }),
    [dispatch],
  );

  const { session, loading: sessionLoading } = usePublisherAuthSession({
    onSession: (next) => {
      if (next.authenticated && (next.user?.provider ?? "github") !== "github") {
        // Deep links such as ?mode=github must not reach the disabled import mode.
        setMode("upload");
      }
    },
  });

  // The repository and release APIs only answer GitHub-backed sessions, so the
  // GitHub import mode stays disabled for Discord or Google sign-ins.
  const isGitHubAccount = Boolean(
    session?.authenticated && (session.user?.provider ?? "github") === "github",
  );

  const archiveInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const preflightAbortRef = useRef<AbortController | null>(null);
  const preflightRunIdRef = useRef(0);
  const activeChunkFingerprintRef = useRef<ChunkSessionFingerprint | null>(null);
  const draftHydratedRef = useRef(false);
  const [changelogLocaleOverride, setChangelogLocaleOverride] =
    useState<PublisherSummaryLocale | null>(null);
  const changelogLocale: PublisherSummaryLocale = changelogLocaleOverride ?? language;
  const [overridesExpanded, setOverridesExpanded] = useState(false);
  const [changelogEditRequestNonce, setChangelogEditRequestNonce] = useState(0);

  const autoLoadedRepoRef = useRef<string>("");
  const step1ContainerRef = useRef<HTMLDivElement | null>(null);
  const step2HeadingRef = useRef<HTMLHeadingElement | null>(null);
  const submitSuccessHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const uploadTabRef = useRef<HTMLButtonElement | null>(null);
  const githubTabRef = useRef<HTMLButtonElement | null>(null);
  const prevStepRef = useRef<1 | 2>(1);
  const prevHasSubmitResultRef = useRef(false);

  const setSlugOverride = useCallback(
    (value: string) => dispatch({ type: "SET_DRAFT_FIELD", field: "slugOverride", value }),
    [dispatch],
  );
  const setCategoryOverride = useCallback(
    (value: string) => dispatch({ type: "SET_DRAFT_FIELD", field: "categoryOverride", value }),
    [dispatch],
  );
  const setTagsInput = useCallback(
    (value: string) => dispatch({ type: "SET_DRAFT_FIELD", field: "tagsInput", value }),
    [dispatch],
  );
  const setHomepageUrl = useCallback(
    (value: string) => dispatch({ type: "SET_DRAFT_FIELD", field: "homepageUrl", value }),
    [dispatch],
  );
  const setSupportUrl = useCallback(
    (value: string) => dispatch({ type: "SET_DRAFT_FIELD", field: "supportUrl", value }),
    [dispatch],
  );
  const setSummaryOverrides = useCallback<
    React.Dispatch<React.SetStateAction<Record<PublisherSummaryLocale, string>>>
  >((updater) => dispatch({ type: "SET_SUMMARY_OVERRIDES", updater }), [dispatch]);
  const setMediaManifest = useCallback(
    (next: PluginMediaManifest) => dispatch({ type: "SET_MEDIA_MANIFEST", mediaManifest: next }),
    [dispatch],
  );
  const setChangelogInput = useCallback(
    (value: string) => dispatch({ type: "SET_CHANGELOG_INPUT", value }),
    [dispatch],
  );

  useEffect(() => {
    if (prevStepRef.current === step) return;
    prevStepRef.current = step;
    if (step === 1) {
      step1ContainerRef.current?.focus();
    } else if (step === 2 && !submitResult) {
      step2HeadingRef.current?.focus();
    }
  }, [step, submitResult]);

  useEffect(() => {
    const hasResult = Boolean(submitResult);
    if (!prevHasSubmitResultRef.current && hasResult) {
      submitSuccessHeadingRef.current?.focus();
    }
    prevHasSubmitResultRef.current = hasResult;
  }, [submitResult]);

  useEffect(() => {
    return () => {
      preflightAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const saved = loadSubmitOverridesDraft();
      draftHydratedRef.current = true;
      if (!saved) return;
      dispatch({
        type: "HYDRATE_DRAFT",
        draft: saved,
        preserveSlugOverride: Boolean(slugQueryParam),
      });
      setOverridesExpanded(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [slugQueryParam, dispatch]);

  useEffect(() => {
    if (!draftHydratedRef.current) return;
    const timer = window.setTimeout(() => {
      saveSubmitOverridesDraft(draft);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const hasDraftContent = useMemo(() => hasSubmitOverridesDraftContent(draft), [draft]);

  const handleClearDraft = useCallback(() => {
    clearSubmitOverridesDraft();
    dispatch({ type: "CLEAR_DRAFT", announcement: submitCopy.draftClearedNotice });
  }, [submitCopy.draftClearedNotice, dispatch]);

  const handleCancelPreflight = useCallback(() => {
    preflightAbortRef.current?.abort(new DOMException("Upload cancelled by user", "AbortError"));
  }, []);

  const handleModeTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (preflightLoading) return;
    const enabledModes: SubmissionMode[] = isGitHubAccount ? ["upload", "github"] : ["upload"];
    const currentIndex = Math.max(0, enabledModes.indexOf(mode));
    let nextIndex: number | null = null;

    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % enabledModes.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + enabledModes.length) % enabledModes.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = enabledModes.length - 1;
    }

    if (nextIndex === null) return;
    event.preventDefault();
    const nextMode = enabledModes[nextIndex];
    dispatch({ type: "SET_MODE", mode: nextMode, clearPreflightError: true });
    if (nextMode === "upload") {
      uploadTabRef.current?.focus();
    } else {
      githubTabRef.current?.focus();
    }
  };

  const repoSelectDescribedBy =
    [reposError ? "submit-repos-error" : null, releasesError ? "submit-releases-error" : null]
      .filter(Boolean)
      .join(" ") || undefined;

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute("webkitdirectory", "");
      folderInputRef.current.setAttribute("directory", "");
    }
  }, [step, mode, session?.authenticated]);

  const loadUserRepositories = useCallback(async () => {
    dispatch({ type: "SET_REPOS_LOADING", loading: true, clearError: true });
    try {
      const response = await fetch(withBasePath("/api/submissions/repos"), {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        const errPayload = (await response.json().catch(() => ({}))) as SubmissionApiErrorPayload;
        dispatch({
          type: "SET_REPOS_ERROR",
          error: resolveSubmissionErrorMessage(
            submissionErrors,
            errPayload.error?.code,
            errPayload.error?.message,
          ),
        });
        return;
      }
      const data = (await response.json()) as { repositories?: PublicRepositorySummary[] };
      dispatch({
        type: "SET_REPOS_SUCCESS",
        repos: Array.isArray(data.repositories) ? data.repositories : [],
      });
    } catch {
      dispatch({ type: "SET_REPOS_ERROR", error: submissionErrors.unknown });
    }
  }, [submissionErrors, dispatch]);

  const loadReleasesForRepo = useCallback(
    async (targetRepo: string) => {
      const trimmed = targetRepo.trim();
      if (!trimmed) return;
      dispatch({ type: "LOAD_RELEASES_START" });

      try {
        const response = await fetch(
          withBasePath(`/api/submissions/releases?repo=${encodeURIComponent(trimmed)}`),
          {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
          },
        );
        if (!response.ok) {
          const errPayload = (await response.json().catch(() => ({}))) as SubmissionApiErrorPayload;
          const code = errPayload.error?.code;
          dispatch({
            type: "LOAD_RELEASES_ERROR",
            error: {
              code,
              message: resolveSubmissionErrorMessage(
                submissionErrors,
                code,
                errPayload.error?.message,
              ),
            },
          });
          return;
        }
        const data = (await response.json()) as ReleasesLookupResponse;
        dispatch({ type: "LOAD_RELEASES_SUCCESS", data });
        const firstReleaseBody =
          typeof data.releases[0]?.body === "string" ? data.releases[0].body.trim() : "";
        if (firstReleaseBody.length > 0) {
          setOverridesExpanded(true);
        }
      } catch {
        dispatch({ type: "LOAD_RELEASES_ERROR", error: { message: submissionErrors.unknown } });
      }
    },
    [submissionErrors, dispatch],
  );

  useEffect(() => {
    if (!session?.authenticated || !isGitHubAccount || mode !== "github") return;
    if (repos.length > 0) return;
    const timer = window.setTimeout(() => {
      void loadUserRepositories();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [session?.authenticated, isGitHubAccount, mode, repos.length, loadUserRepositories]);

  useEffect(() => {
    if (!session?.authenticated || !isGitHubAccount || !repoQueryParam) return;
    if (autoLoadedRepoRef.current === repoQueryParam) return;
    autoLoadedRepoRef.current = repoQueryParam;
    const timer = window.setTimeout(() => {
      dispatch({ type: "SET_MODE", mode: "github" });
      dispatch({ type: "SET_REPO_INPUT", repoInput: repoQueryParam });
      void loadReleasesForRepo(repoQueryParam);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [session?.authenticated, isGitHubAccount, repoQueryParam, loadReleasesForRepo, dispatch]);

  const selectedRelease: EligibleRepositoryRelease | null = useMemo(
    () => releasesData?.releases.find((item) => item.tagName === selectedTag) ?? null,
    [releasesData, selectedTag],
  );

  const handleReleaseChange = (nextTag: string) => {
    dispatch({ type: "SELECT_RELEASE", tagName: nextTag });
    const matched = releasesData?.releases.find((item) => item.tagName === nextTag);
    if (typeof matched?.body === "string" && matched.body.trim().length > 0) {
      setOverridesExpanded(true);
    }
  };

  const invalidOverrideFields = useMemo(
    () => collectInvalidOverrideFieldIds(preflightError),
    [preflightError],
  );

  const detectedPackageRuntime: "java" | "python" = useMemo(() => {
    if (mode === "upload") {
      if (uploadTarget?.kind === "archive") {
        return uploadTarget.file.name.toLowerCase().endsWith(".zip") ? "python" : "java";
      }
      if (uploadTarget?.kind === "directory") {
        const hasPythonManifest = uploadTarget.entries.some(
          (entry) =>
            entry.relativePath === "plugin.json" ||
            entry.relativePath.endsWith("/plugin.json") ||
            entry.relativePath.endsWith(".py"),
        );
        return hasPythonManifest ? "python" : "java";
      }
      return "java";
    }
    return selectedAssetName.toLowerCase().endsWith(".zip") ? "python" : "java";
  }, [mode, uploadTarget, selectedAssetName]);

  const handleLocateOverrideField = useCallback((fieldId: string) => {
    setOverridesExpanded(true);
    if (fieldId === "submit-changelog-input") {
      setChangelogEditRequestNonce((prev) => prev + 1);
    }
    window.requestAnimationFrame(() => {
      const target = document.getElementById(fieldId);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.focus();
      }
    });
  }, []);

  const handleArchiveFileSelected = (fileList: FileList | null) => {
    if (preflightLoading) return;
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    activeChunkFingerprintRef.current = null;
    dispatch({
      type: "SET_UPLOAD_TARGET",
      target: {
        kind: "archive",
        file,
        displayName: file.name,
        totalBytes: file.size,
      },
    });
  };

  const handleFolderSelected = (fileList: FileList | null) => {
    if (preflightLoading) return;
    if (!fileList || fileList.length === 0) return;
    const entries: Array<{ file: File; relativePath: string }> = [];
    let totalBytes = 0;
    let folderName = "plugin";
    for (let i = 0; i < fileList.length; i += 1) {
      const f = fileList[i];
      const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      if (i === 0 && rel.includes("/")) {
        folderName = rel.split("/")[0] || "plugin";
      }
      entries.push({ file: f, relativePath: rel });
      totalBytes += f.size;
    }
    activeChunkFingerprintRef.current = null;
    dispatch({
      type: "SET_UPLOAD_TARGET",
      target: {
        kind: "directory",
        folderName,
        entries,
        displayName: `${folderName}/ (${entries.length})`,
        totalBytes,
      },
    });
  };

  const handleDropZoneDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dispatch({ type: "SET_DRAG_ACTIVE", active: false });
    if (preflightLoading) return;

    const items = event.dataTransfer.items;
    if (items && items.length > 0) {
      const firstItem = items[0] as DataTransferItem & {
        webkitGetAsEntry?: () => WebKitFileEntry | null;
      };
      const entry = firstItem.webkitGetAsEntry?.();
      if (entry && entry.isDirectory) {
        const dirEntries = await readAllWebKitDirectoryEntries(entry, entry.name);
        if (dirEntries.length > 0) {
          const totalBytes = dirEntries.reduce((acc, cur) => acc + cur.file.size, 0);
          activeChunkFingerprintRef.current = null;
          dispatch({
            type: "SET_UPLOAD_TARGET",
            target: {
              kind: "directory",
              folderName: entry.name,
              entries: dirEntries,
              displayName: `${entry.name}/ (${dirEntries.length})`,
              totalBytes,
            },
          });
          return;
        }
      }
    }

    const files = event.dataTransfer.files;
    if (files && files.length === 1) {
      handleArchiveFileSelected(files);
    } else if (files && files.length > 1) {
      const entries = Array.from(files).map((f) => ({
        file: f,
        relativePath: f.name,
      }));
      const totalBytes = entries.reduce((acc, cur) => acc + cur.file.size, 0);
      activeChunkFingerprintRef.current = null;
      dispatch({
        type: "SET_UPLOAD_TARGET",
        target: {
          kind: "directory",
          folderName: "plugin",
          entries,
          displayName: `plugin/ (${entries.length})`,
          totalBytes,
        },
      });
    }
  };

  const buildOverridesPayload = () => {
    const cleanSummaryOverrides: Record<string, string> = {};
    for (const loc of PUBLISHER_SUMMARY_LOCALES) {
      const val = summaryOverrides[loc].trim();
      if (val.length > 0) {
        cleanSummaryOverrides[loc] = val;
      }
    }
    const parsedTags = tagsInput
      .split(/[,，\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const hasMedia = Boolean(mediaManifest.cover) || mediaManifest.screenshots.length > 0;
    const trimmedChangelog = changelogInput.trim();
    return {
      slug: slugOverride.trim() || undefined,
      category: mode === "upload" ? categoryOverride.trim() || undefined : undefined,
      tags: mode === "upload" && parsedTags.length > 0 ? parsedTags : undefined,
      homepageUrl: homepageUrl.trim() || undefined,
      supportUrl: supportUrl.trim() || undefined,
      summaryOverrides:
        Object.keys(cleanSummaryOverrides).length > 0 ? cleanSummaryOverrides : undefined,
      media: hasMedia
        ? {
            cover: mediaManifest.cover
              ? { mediaId: mediaManifest.cover.mediaId, altText: mediaManifest.cover.altText }
              : null,
            screenshots: mediaManifest.screenshots.map((shot) => ({
              mediaId: shot.mediaId,
              altText: shot.altText,
            })),
          }
        : undefined,
      changelogs: trimmedChangelog.length > 0 ? { [changelogLocale]: trimmedChangelog } : undefined,
    };
  };

  const prepareRequestInitForMode = async (options?: {
    reuseStagedChunks?: boolean;
    forceFreshChunkUpload?: boolean;
    signal?: AbortSignal;
  }): Promise<{
    init: RequestInit;
    usedCachedReceipts: boolean;
    chunkFingerprint: ChunkSessionFingerprint | null;
  }> => {
    const sharedOverrides = buildOverridesPayload();
    const signal = options?.signal;

    if (mode === "upload" && uploadTarget) {
      // Reuse already-staged HMAC chunk receipts during Step 2 (Submit PR) so large files are never uploaded twice!
      if (options?.reuseStagedChunks && !options?.forceFreshChunkUpload && stagedChunkedUpload) {
        dispatch({
          type: "SET_UPLOAD_PROGRESS",
          progress: {
            phase: "verifying",
            totalBytes: stagedChunkedUpload.totalSize,
            uploadedBytes: stagedChunkedUpload.totalSize,
            completedChunks: stagedChunkedUpload.receipts.length,
            totalChunks: stagedChunkedUpload.receipts.length,
            resumedChunks: stagedChunkedUpload.receipts.length,
            retryingInfo: null,
          },
          text: submitCopy.verifyingChunksProgress,
          announcement: submitCopy.verifyingChunksProgress,
        });
        return {
          init: {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...sharedOverrides,
              channel: "stable",
              folderName: uploadTarget.kind === "directory" ? uploadTarget.folderName : undefined,
              chunkedUpload: stagedChunkedUpload,
            }),
          },
          usedCachedReceipts: true,
          chunkFingerprint: activeChunkFingerprintRef.current,
        };
      }

      let archiveFileName: string;
      let archiveBytes: Uint8Array;

      if (uploadTarget.kind === "directory") {
        dispatch({
          type: "SET_UPLOAD_PROGRESS",
          progress: {
            phase: "packing",
            totalBytes: uploadTarget.totalBytes,
            uploadedBytes: 0,
            completedChunks: 0,
            totalChunks: 0,
            resumedChunks: 0,
            retryingInfo: null,
          },
          text: submitCopy.packingDirectoryProgress,
          announcement: submitCopy.packingDirectoryProgress,
        });
        const packed = await packDirectoryEntriesToZipBytes(uploadTarget.entries, { signal });
        archiveFileName = `${uploadTarget.folderName || "plugin"}.zip`;
        archiveBytes = packed.zipBytes;
      } else {
        if (uploadTarget.file.size > MAX_TOTAL_UPLOAD_BYTES) {
          const err = new Error("PACKAGE_TOO_LARGE");
          throw err;
        }
        archiveFileName = uploadTarget.file.name || "plugin.jar";
        archiveBytes = new Uint8Array(await uploadTarget.file.arrayBuffer());
        if (signal?.aborted) {
          throw signal.reason instanceof Error
            ? signal.reason
            : new DOMException("Upload aborted", "AbortError");
        }
      }

      // Fast single-request path when <= 3 MiB (well beneath Vercel's 4.5 MB request body limit)
      if (archiveBytes.byteLength <= CHUNK_UPLOAD_THRESHOLD_BYTES) {
        dispatch({ type: "SET_STAGED_CHUNKED_UPLOAD", descriptor: null });
        activeChunkFingerprintRef.current = null;
        dispatch({
          type: "SET_UPLOAD_PROGRESS",
          progress: {
            phase: "verifying",
            totalBytes: archiveBytes.byteLength,
            uploadedBytes: archiveBytes.byteLength,
            completedChunks: 1,
            totalChunks: 1,
            resumedChunks: 0,
            retryingInfo: null,
          },
          text: submitCopy.runningPreflight,
          announcement: submitCopy.runningPreflight,
        });
        const formData = new FormData();
        formData.set(
          "payload",
          JSON.stringify({
            ...sharedOverrides,
            channel: "stable",
            folderName: uploadTarget.kind === "directory" ? uploadTarget.folderName : undefined,
          }),
        );
        const safeCopy = new Uint8Array(archiveBytes.byteLength);
        safeCopy.set(archiveBytes);
        const blob = new Blob([safeCopy.buffer], { type: "application/octet-stream" });
        formData.set("packageFile", blob, archiveFileName);
        return {
          init: {
            method: "POST",
            credentials: "same-origin",
            body: formData,
          },
          usedCachedReceipts: false,
          chunkFingerprint: null,
        };
      }

      // Multi-request chunked path (> 3 MiB): slice into <= 3 MiB binary requests to /api/submissions/upload-chunk
      const slices = sliceBytesIntoChunks(archiveBytes, CHUNK_BYTE_SIZE);
      const totalSha256 = await sha256HexBrowser(archiveBytes);
      if (signal?.aborted) {
        throw signal.reason instanceof Error
          ? signal.reason
          : new DOMException("Upload aborted", "AbortError");
      }

      const fingerprint: ChunkSessionFingerprint = {
        githubId: session?.user?.githubId ?? 0,
        totalSha256,
        totalSize: archiveBytes.byteLength,
        totalChunks: slices.length,
      };
      activeChunkFingerprintRef.current = fingerprint;

      if (options?.forceFreshChunkUpload) {
        clearChunkSession(fingerprint);
      }
      const cachedSession = options?.forceFreshChunkUpload ? null : loadChunkSession(fingerprint);
      const uploadId = cachedSession ? cachedSession.uploadId : createChunkUploadId();
      const initialReceipts = cachedSession ? cachedSession.receipts : undefined;
      const resumedIndices = cachedSession ? Object.keys(cachedSession.receipts).map(Number) : [];
      const resumedCount = resumedIndices.length;
      let uploadedBytes = resumedIndices.reduce(
        (acc, idx) => acc + (slices[idx]?.byteLength ?? 0),
        0,
      );

      const initialProgressLabel = submitCopy.uploadingChunksProgress
        .replace("{current}", String(resumedCount))
        .replace("{total}", String(slices.length));
      dispatch({
        type: "SET_UPLOAD_PROGRESS",
        progress: {
          phase: "uploading",
          totalBytes: archiveBytes.byteLength,
          uploadedBytes,
          completedChunks: resumedCount,
          totalChunks: slices.length,
          resumedChunks: resumedCount,
          retryingInfo: null,
        },
        text: initialProgressLabel,
        announcement:
          resumedCount > 0
            ? submitCopy.uploadProgressResumedNotice.replace("{count}", String(resumedCount))
            : initialProgressLabel,
      });

      const receipts = await uploadChunksConcurrently({
        slices,
        concurrency: CHUNK_UPLOAD_CONCURRENCY,
        initialReceipts,
        signal,
        uploadChunk: async ({ slice, chunkIndex, totalChunks, signal: chunkSignal }) => {
          const chunkSha256 = await sha256HexBrowser(slice);
          const params = new URLSearchParams({
            uploadId,
            chunkIndex: String(chunkIndex),
            totalChunks: String(totalChunks),
            sha256: chunkSha256,
          });
          let chunkResp: Response;
          try {
            chunkResp = await fetch(
              withBasePath(`/api/submissions/upload-chunk?${params.toString()}`),
              {
                method: "POST",
                credentials: "same-origin",
                headers: {
                  "Content-Type": "application/octet-stream",
                },
                body: toArrayBufferView(slice),
                signal: chunkSignal,
              },
            );
          } catch (networkErr) {
            if (isAbortError(networkErr) || chunkSignal.aborted) {
              throw networkErr;
            }
            const err = (
              networkErr instanceof Error ? networkErr : new Error("Network error uploading chunk")
            ) as Error & { isNetworkError?: boolean };
            err.isNetworkError = true;
            throw err;
          }
          const chunkJson = (await chunkResp.json().catch(() => ({}))) as {
            ok?: boolean;
            receipt?: string;
            error?: { code?: string; message?: string };
          };
          if (!chunkResp.ok || !chunkJson.ok || typeof chunkJson.receipt !== "string") {
            const err = new Error(chunkJson.error?.message || "Chunk upload failed") as Error & {
              apiCode?: string;
              status?: number;
            };
            err.apiCode = chunkJson.error?.code;
            err.status = chunkResp.status;
            throw err;
          }
          return chunkJson.receipt;
        },
        onChunkComplete: (completed, total, chunkIndex, receipt) => {
          saveChunkSessionReceipt(fingerprint, { uploadId, chunkIndex, receipt });
          uploadedBytes += slices[chunkIndex]?.byteLength ?? 0;
          dispatch({
            type: "SET_UPLOAD_PROGRESS",
            text: submitCopy.uploadingChunksProgress
              .replace("{current}", String(completed))
              .replace("{total}", String(total)),
            progress: (prev) => ({
              phase: "uploading",
              totalBytes: archiveBytes.byteLength,
              uploadedBytes: Math.min(archiveBytes.byteLength, uploadedBytes),
              completedChunks: completed,
              totalChunks: total,
              resumedChunks: prev?.resumedChunks ?? resumedCount,
              retryingInfo: null,
            }),
          });
        },
        onChunkRetry: ({ chunkIndex, attempt, maxRetries }) => {
          dispatch({
            type: "SET_UPLOAD_PROGRESS",
            progress: (prev) =>
              prev
                ? {
                    ...prev,
                    retryingInfo: {
                      chunkNumber: chunkIndex + 1,
                      attempt,
                      maxRetries,
                    },
                  }
                : prev,
          });
        },
      });

      const descriptor: ChunkedUploadDescriptor = {
        fileName: archiveFileName,
        totalSize: archiveBytes.byteLength,
        totalSha256,
        receipts,
      };
      dispatch({ type: "SET_STAGED_CHUNKED_UPLOAD", descriptor });
      dispatch({
        type: "SET_UPLOAD_PROGRESS",
        progress: {
          phase: "verifying",
          totalBytes: archiveBytes.byteLength,
          uploadedBytes: archiveBytes.byteLength,
          completedChunks: slices.length,
          totalChunks: slices.length,
          resumedChunks: resumedCount,
          retryingInfo: null,
        },
        text: submitCopy.verifyingChunksProgress,
        announcement: submitCopy.verifyingChunksProgress,
      });

      return {
        init: {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...sharedOverrides,
            channel: "stable",
            folderName: uploadTarget.kind === "directory" ? uploadTarget.folderName : undefined,
            chunkedUpload: descriptor,
          }),
        },
        usedCachedReceipts: resumedCount > 0,
        chunkFingerprint: fingerprint,
      };
    }

    dispatch({
      type: "SET_UPLOAD_PROGRESS",
      progress: {
        phase: "verifying",
        totalBytes: 0,
        uploadedBytes: 0,
        completedChunks: 0,
        totalChunks: 0,
        resumedChunks: 0,
        retryingInfo: null,
      },
      announcement: submitCopy.runningPreflight,
    });

    return {
      init: {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repository: releasesData?.repository.fullName ?? repoInput.trim(),
          tag: selectedTag,
          assetFileName: selectedAssetName,
          ...sharedOverrides,
        }),
      },
      usedCachedReceipts: false,
      chunkFingerprint: null,
    };
  };

  const handleRunPreflight = async (event: React.FormEvent) => {
    event.preventDefault();
    if (preflightLoading) return;
    if (mode === "github" && (!selectedTag || !selectedAssetName)) return;
    if (mode === "upload" && !uploadTarget) return;

    const runId = preflightRunIdRef.current + 1;
    preflightRunIdRef.current = runId;
    const controller = new AbortController();
    preflightAbortRef.current = controller;

    dispatch({ type: "PREFLIGHT_START" });

    let finishAction: Parameters<typeof dispatch>[0] = { type: "PREFLIGHT_FINISH" };

    const runAttempt = async (forceFreshChunkUpload: boolean): Promise<void> => {
      const prepared = await prepareRequestInitForMode({
        reuseStagedChunks: !forceFreshChunkUpload && Boolean(stagedChunkedUpload),
        forceFreshChunkUpload,
        signal: controller.signal,
      });
      const response = await fetch(withBasePath("/api/submissions/preflight"), {
        ...prepared.init,
        signal: controller.signal,
      });
      if (preflightRunIdRef.current !== runId || controller.signal.aborted) {
        return;
      }
      const payload = (await response.json().catch(() => ({}))) as
        PreflightSuccessResponse | SubmissionApiErrorPayload;

      if (!response.ok || !("ok" in payload) || !payload.ok) {
        const errObj = "error" in payload ? payload.error : undefined;
        if (errObj?.code === "invalid_chunk_receipt") {
          dispatch({ type: "SET_STAGED_CHUNKED_UPLOAD", descriptor: null });
          if (prepared.chunkFingerprint) {
            clearChunkSession(prepared.chunkFingerprint);
          }
          if (!forceFreshChunkUpload && prepared.usedCachedReceipts && !controller.signal.aborted) {
            await runAttempt(true);
            return;
          }
        }
        finishAction = {
          type: "PREFLIGHT_FINISH",
          error: {
            code: errObj?.code,
            message: resolveSubmissionErrorMessage(submissionErrors, errObj?.code, errObj?.message),
            issues: Array.isArray(errObj?.details?.issues) ? errObj.details.issues : [],
          },
        };
        return;
      }

      const availableLocales = Object.keys(payload.preview.readmesHtml);
      const nextReadmeLocale = availableLocales.includes(language)
        ? language
        : availableLocales.includes("en")
          ? "en"
          : (availableLocales[0] ?? activeReadmeLocale);

      finishAction = {
        type: "PREFLIGHT_FINISH",
        result: payload,
        activeReadmeLocale: nextReadmeLocale,
      };
    };

    try {
      await runAttempt(false);
    } catch (error) {
      if (preflightRunIdRef.current !== runId) {
        return;
      }
      if (isAbortError(error) || controller.signal.aborted) {
        finishAction = {
          type: "PREFLIGHT_FINISH",
          cancelled: true,
          announcement: submitCopy.uploadCancelledNotice,
        };
      } else {
        const errWithCode = error as Error & { apiCode?: string };
        if (errWithCode?.message === "PACKAGE_TOO_LARGE") {
          finishAction = {
            type: "PREFLIGHT_FINISH",
            error: {
              code: "package_too_large",
              message: resolveSubmissionErrorMessage(submissionErrors, "package_too_large"),
              issues: [],
            },
          };
        } else if (errWithCode?.apiCode) {
          finishAction = {
            type: "PREFLIGHT_FINISH",
            error: {
              code: errWithCode.apiCode,
              message: resolveSubmissionErrorMessage(
                submissionErrors,
                errWithCode.apiCode,
                errWithCode.message,
              ),
              issues: [],
            },
          };
        } else {
          finishAction = {
            type: "PREFLIGHT_FINISH",
            error: { message: submissionErrors.unknown, issues: [] },
          };
        }
      }
    } finally {
      if (preflightRunIdRef.current === runId) {
        preflightAbortRef.current = null;
        if (
          finishAction.type === "PREFLIGHT_FINISH" &&
          hasOverridePreflightIssue(finishAction.error)
        ) {
          setOverridesExpanded(true);
        }
        dispatch(finishAction);
      }
    }
  };

  const clearPersistedStateAfterSubmitSuccess = () => {
    clearSubmitOverridesDraft();
    dispatch({ type: "CLEAR_DRAFT_NOTICES" });
    if (activeChunkFingerprintRef.current) {
      clearChunkSession(activeChunkFingerprintRef.current);
      activeChunkFingerprintRef.current = null;
    }
  };

  const handleSubmitPr = async () => {
    if (!acknowledged || !preflightResult) return;

    dispatch({ type: "SUBMIT_PR_START" });

    try {
      const prepared = await prepareRequestInitForMode({ reuseStagedChunks: true });
      const response = await fetch(withBasePath("/api/submissions/submit"), prepared.init);
      const payload = (await response.json().catch(() => ({}))) as
        SubmitPrSuccessResponse | SubmissionApiErrorPayload;

      if (!response.ok || !("ok" in payload) || !payload.ok) {
        const errObj = "error" in payload ? payload.error : undefined;
        if (errObj?.code === "invalid_chunk_receipt") {
          dispatch({ type: "SET_STAGED_CHUNKED_UPLOAD", descriptor: null });
          if (prepared.chunkFingerprint) {
            clearChunkSession(prepared.chunkFingerprint);
          }
        }
        dispatch({
          type: "SUBMIT_PR_ERROR",
          error: {
            code: errObj?.code,
            message: resolveSubmissionErrorMessage(submissionErrors, errObj?.code, errObj?.message),
          },
          fallbackSlugOverride:
            errObj?.code === "slug_collision" ? preflightResult.preview.card.slug : undefined,
        });
        return;
      }

      clearPersistedStateAfterSubmitSuccess();
      dispatch({ type: "SUBMIT_PR_SUCCESS", result: payload });
    } catch (error) {
      const errWithCode = error as Error & { apiCode?: string };
      if (errWithCode?.apiCode) {
        dispatch({
          type: "SUBMIT_PR_ERROR",
          error: {
            code: errWithCode.apiCode,
            message: resolveSubmissionErrorMessage(
              submissionErrors,
              errWithCode.apiCode,
              errWithCode.message,
            ),
          },
        });
      } else {
        dispatch({ type: "SUBMIT_PR_ERROR", error: { message: submissionErrors.unknown } });
      }
    } finally {
      dispatch({ type: "SUBMIT_PR_FINISH" });
    }
  };

  const handleRetryAfterSlugCollision = async () => {
    if (!acknowledged || !preflightResult || !slugOverride.trim()) return;

    dispatch({ type: "SUBMIT_PR_START" });

    try {
      const preflightPrepared = await prepareRequestInitForMode({ reuseStagedChunks: true });
      const preflightResponse = await fetch(
        withBasePath("/api/submissions/preflight"),
        preflightPrepared.init,
      );
      const preflightPayload = (await preflightResponse.json().catch(() => ({}))) as
        PreflightSuccessResponse | SubmissionApiErrorPayload;

      if (!preflightResponse.ok || !("ok" in preflightPayload) || !preflightPayload.ok) {
        const errObj = "error" in preflightPayload ? preflightPayload.error : undefined;
        if (errObj?.code === "invalid_chunk_receipt") {
          dispatch({ type: "SET_STAGED_CHUNKED_UPLOAD", descriptor: null });
          if (preflightPrepared.chunkFingerprint) {
            clearChunkSession(preflightPrepared.chunkFingerprint);
          }
        }
        dispatch({
          type: "SUBMIT_PR_ERROR",
          error: {
            code: errObj?.code,
            message: resolveSubmissionErrorMessage(submissionErrors, errObj?.code, errObj?.message),
          },
        });
        return;
      }

      dispatch({ type: "SET_PREFLIGHT_RESULT", result: preflightPayload });

      const submitPrepared = await prepareRequestInitForMode({ reuseStagedChunks: true });
      const submitResponse = await fetch(
        withBasePath("/api/submissions/submit"),
        submitPrepared.init,
      );
      const submitPayload = (await submitResponse.json().catch(() => ({}))) as
        SubmitPrSuccessResponse | SubmissionApiErrorPayload;

      if (!submitResponse.ok || !("ok" in submitPayload) || !submitPayload.ok) {
        const errObj = "error" in submitPayload ? submitPayload.error : undefined;
        if (errObj?.code === "invalid_chunk_receipt") {
          dispatch({ type: "SET_STAGED_CHUNKED_UPLOAD", descriptor: null });
          if (submitPrepared.chunkFingerprint) {
            clearChunkSession(submitPrepared.chunkFingerprint);
          }
        }
        dispatch({
          type: "SUBMIT_PR_ERROR",
          error: {
            code: errObj?.code,
            message: resolveSubmissionErrorMessage(submissionErrors, errObj?.code, errObj?.message),
          },
        });
        return;
      }

      clearPersistedStateAfterSubmitSuccess();
      dispatch({ type: "SUBMIT_PR_SUCCESS", result: submitPayload });
    } catch (error) {
      const errWithCode = error as Error & { apiCode?: string };
      if (errWithCode?.apiCode) {
        dispatch({
          type: "SUBMIT_PR_ERROR",
          error: {
            code: errWithCode.apiCode,
            message: resolveSubmissionErrorMessage(
              submissionErrors,
              errWithCode.apiCode,
              errWithCode.message,
            ),
          },
        });
      } else {
        dispatch({ type: "SUBMIT_PR_ERROR", error: { message: submissionErrors.unknown } });
      }
    } finally {
      dispatch({ type: "SUBMIT_PR_FINISH" });
    }
  };

  const resetWizardForAnother = () => {
    clearSubmitOverridesDraft();
    activeChunkFingerprintRef.current = null;
    if (archiveInputRef.current) archiveInputRef.current.value = "";
    if (folderInputRef.current) folderInputRef.current.value = "";
    setOverridesExpanded(false);
    dispatch({ type: "RESET_FOR_ANOTHER" });
  };

  const returnPath = repoQueryParam
    ? `/submit?repo=${encodeURIComponent(repoQueryParam)}`
    : "/submit";

  return (
    <section className="container mx-auto max-w-5xl px-4 py-10 md:px-8">
      <div className="mb-8">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--tb-muted)] hover:text-[var(--tb-violet)] transition-colors mb-4"
        >
          <ArrowLeft size={15} />
          {copy.backToDirectory}
        </Link>
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-[var(--tb-ink)] mb-2">
          {submitCopy.pageTitle}
        </h1>
        <p className="text-base text-[var(--tb-muted)] max-w-3xl leading-relaxed">
          {submitCopy.pageSubtitle}
        </p>
      </div>

      {sessionLoading || !session?.authenticated ? (
        <PublisherSignInGate
          loading={sessionLoading}
          session={session}
          returnPath={returnPath}
          title={submitCopy.loginRequiredTitle}
          body={submitCopy.loginRequiredIntro}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-5">
              <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-violet)] mb-3">
                {submitCopy.eligibilityTitle}
              </h3>
              <ul className="space-y-2 text-sm text-[var(--tb-ink)] list-disc pl-5">
                {submitCopy.eligibilityItems.map((item) => (
                  <li key={item} className="leading-relaxed">
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-soft)]/70 p-5">
              <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-violet)] mb-3">
                {submitCopy.minimalPermissionsTitle}
              </h3>
              <p className="text-sm text-[var(--tb-ink)] leading-relaxed">
                {submitCopy.minimalPermissionsBody}
              </p>
            </div>
          </div>
        </PublisherSignInGate>
      ) : (
        <div className="space-y-6">
          <nav aria-label={submitCopy.pageTitle}>
            <ol className="flex flex-wrap items-center gap-3">
              <li
                aria-current={step === 1 ? "step" : undefined}
                className={`rounded-full border px-4 py-1.5 text-xs font-mono font-semibold ${
                  step === 1
                    ? "border-[var(--tb-violet)] bg-[var(--tb-soft)] text-[var(--tb-violet)]"
                    : "border-[var(--tb-border)] bg-white text-[var(--tb-muted)]"
                }`}
              >
                {submitCopy.step1Label}
              </li>
              <li aria-hidden="true" className="flex items-center">
                <ArrowRight size={14} className="text-[var(--tb-muted)]" aria-hidden="true" />
              </li>
              <li
                aria-current={step === 2 ? "step" : undefined}
                className={`rounded-full border px-4 py-1.5 text-xs font-mono font-semibold ${
                  step === 2
                    ? "border-[var(--tb-violet)] bg-[var(--tb-soft)] text-[var(--tb-violet)]"
                    : "border-[var(--tb-border)] bg-white text-[var(--tb-muted)]"
                }`}
              >
                {submitCopy.step2Label}
              </li>
            </ol>
          </nav>

          <div aria-live="polite" aria-atomic="true" className="sr-only">
            {uploadStatusAnnouncement}
          </div>

          {step === 1 && (
            <div
              ref={step1ContainerRef}
              tabIndex={-1}
              className="tb-focus-ring space-y-6 rounded-2xl border border-[var(--tb-border)] bg-white p-6 md:p-8 shadow-sm"
            >
              {/* Mode Switcher: Direct Package Upload vs GitHub Release Import */}
              <fieldset disabled={preflightLoading} className="border-0 p-0 m-0 space-y-2">
                <span
                  id="submit-mode-label"
                  className="block text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-muted)]"
                >
                  {submitCopy.modeSwitchLabel}
                </span>
                <div
                  className="grid grid-cols-1 md:grid-cols-2 gap-3"
                  role="tablist"
                  aria-labelledby="submit-mode-label"
                >
                  <button
                    ref={uploadTabRef}
                    id="submit-tab-upload"
                    type="button"
                    role="tab"
                    aria-selected={mode === "upload"}
                    aria-controls="submit-panel-upload"
                    tabIndex={mode === "upload" ? 0 : -1}
                    aria-disabled={preflightLoading}
                    disabled={preflightLoading}
                    onKeyDown={handleModeTabKeyDown}
                    onClick={() => {
                      if (preflightLoading) return;
                      dispatch({ type: "SET_MODE", mode: "upload", clearPreflightError: true });
                    }}
                    className={`tb-focus-ring flex flex-col items-start gap-1.5 rounded-2xl border p-4 text-left transition-all ${
                      preflightLoading
                        ? "cursor-not-allowed opacity-60 border-[var(--tb-border)] bg-[var(--tb-soft)]/40"
                        : mode === "upload"
                          ? "cursor-pointer border-[var(--tb-violet)] bg-[var(--tb-soft)]/70 ring-2 ring-[var(--tb-violet)]/15"
                          : "cursor-pointer border-[var(--tb-border)] bg-[var(--tb-paper)] hover:border-[var(--tb-violet)]/60"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Upload size={16} className="text-[var(--tb-violet)]" aria-hidden="true" />
                      <span className="text-sm font-bold text-[var(--tb-ink)]">
                        {submitCopy.modeDirectUploadTitle}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--tb-muted)] leading-relaxed">
                      {submitCopy.modeDirectUploadSubtitle}
                    </p>
                  </button>

                  <button
                    ref={githubTabRef}
                    id="submit-tab-github"
                    type="button"
                    role="tab"
                    aria-selected={mode === "github"}
                    aria-controls="submit-panel-github"
                    tabIndex={mode === "github" && isGitHubAccount ? 0 : -1}
                    aria-disabled={!isGitHubAccount}
                    disabled={!isGitHubAccount}
                    title={isGitHubAccount ? undefined : submitCopy.modeGitHubRequiresAuth}
                    onKeyDown={handleModeTabKeyDown}
                    onClick={() => {
                      if (preflightLoading) return;
                      dispatch({ type: "SET_MODE", mode: "github", clearPreflightError: true });
                    }}
                    className={`tb-focus-ring flex flex-col items-start gap-1.5 rounded-2xl border p-4 text-left transition-all ${
                      preflightLoading || !isGitHubAccount
                        ? "cursor-not-allowed border-dashed border-[var(--tb-border)] bg-[var(--tb-soft)]/40 opacity-60"
                        : mode === "github"
                          ? "cursor-pointer border-[var(--tb-violet)] bg-[var(--tb-soft)]/70 ring-2 ring-[var(--tb-violet)]/15"
                          : "cursor-pointer border-[var(--tb-border)] bg-[var(--tb-paper)] hover:border-[var(--tb-violet)]/60"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <GitBranch
                        size={16}
                        aria-hidden="true"
                        className={
                          isGitHubAccount ? "text-[var(--tb-violet)]" : "text-[var(--tb-muted)]"
                        }
                      />
                      <span className="text-sm font-bold text-[var(--tb-ink)]">
                        {submitCopy.modeGitHubReleaseTitle}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--tb-muted)] leading-relaxed">
                      {submitCopy.modeGitHubReleaseSubtitle}
                    </p>
                    {!isGitHubAccount && (
                      <span className="text-[11px] font-medium text-[var(--tb-muted)]">
                        {submitCopy.modeGitHubRequiresAuth}
                      </span>
                    )}
                  </button>
                </div>
              </fieldset>

              {mode === "upload" ? (
                <div
                  id="submit-panel-upload"
                  role="tabpanel"
                  aria-labelledby="submit-tab-upload"
                  tabIndex={0}
                  className="tb-focus-ring"
                >
                  <form
                    noValidate
                    onSubmit={(event) => void handleRunPreflight(event)}
                    className="space-y-6 pt-2 border-t border-[var(--tb-border)]"
                  >
                    <div
                      aria-disabled={preflightLoading}
                      onDragOver={(event) => {
                        event.preventDefault();
                        if (preflightLoading) return;
                        dispatch({ type: "SET_DRAG_ACTIVE", active: true });
                      }}
                      onDragLeave={() => dispatch({ type: "SET_DRAG_ACTIVE", active: false })}
                      onDrop={(event) => {
                        event.preventDefault();
                        dispatch({ type: "SET_DRAG_ACTIVE", active: false });
                        if (preflightLoading) return;
                        void handleDropZoneDrop(event);
                      }}
                      className={`rounded-2xl border-2 border-dashed p-6 md:p-8 text-center transition-colors ${
                        preflightLoading
                          ? "border-[var(--tb-border)] bg-[var(--tb-soft)]/40 opacity-60"
                          : dragActive
                            ? "border-[var(--tb-violet)] bg-[var(--tb-soft)]"
                            : "border-[var(--tb-border)] bg-[var(--tb-paper)]"
                      }`}
                    >
                      <input
                        ref={archiveInputRef}
                        type="file"
                        disabled={preflightLoading}
                        accept=".jar,.zip,.rar,.7z,application/java-archive,application/zip"
                        onChange={(event) => handleArchiveFileSelected(event.target.files)}
                        className="hidden"
                      />
                      <input
                        ref={folderInputRef}
                        type="file"
                        multiple
                        disabled={preflightLoading}
                        onChange={(event) => handleFolderSelected(event.target.files)}
                        className="hidden"
                      />

                      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--tb-soft)] text-[var(--tb-violet)]">
                        <FileArchive size={22} />
                      </div>
                      <h3 className="text-base font-bold text-[var(--tb-ink)] mb-1.5">
                        {submitCopy.directDropzoneTitle}
                      </h3>
                      <p className="mx-auto max-w-2xl text-xs text-[var(--tb-muted)] leading-relaxed mb-5">
                        {submitCopy.directDropzoneHint}
                      </p>

                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <button
                          type="button"
                          disabled={preflightLoading}
                          onClick={() => {
                            if (preflightLoading) return;
                            archiveInputRef.current?.click();
                          }}
                          className="tb-focus-ring inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-5 py-2.5 text-xs font-medium text-white shadow-sm hover:bg-[var(--tb-deep)] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          <FileArchive size={15} />
                          {submitCopy.selectArchiveButton}
                        </button>
                        <button
                          type="button"
                          disabled={preflightLoading}
                          onClick={() => {
                            if (preflightLoading) return;
                            folderInputRef.current?.click();
                          }}
                          className="tb-focus-ring inline-flex items-center gap-2 rounded-full border border-[var(--tb-border)] bg-white px-5 py-2.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          <FolderOpen size={15} />
                          {submitCopy.selectFolderButton}
                        </button>
                      </div>
                    </div>

                    {uploadTarget && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50/70 px-4 py-3">
                        <div className="flex items-center gap-2.5 text-sm text-emerald-950">
                          <CheckCircle2 size={17} className="text-emerald-600 shrink-0" />
                          <span className="font-medium">{submitCopy.selectedPackageLabel}:</span>
                          <code className="font-mono text-xs font-semibold">
                            {uploadTarget.displayName}
                          </code>
                          <span className="font-mono text-xs text-emerald-800">
                            ({formatByteSize(uploadTarget.totalBytes)})
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={preflightLoading}
                          onClick={() => {
                            if (preflightLoading) return;
                            activeChunkFingerprintRef.current = null;
                            dispatch({ type: "SET_UPLOAD_TARGET", target: null });
                            if (archiveInputRef.current) archiveInputRef.current.value = "";
                            if (folderInputRef.current) folderInputRef.current.value = "";
                          }}
                          className="tb-focus-ring inline-flex items-center gap-1 text-xs font-medium text-emerald-900 hover:underline disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <X size={13} />
                          {submitCopy.clearSelectedPackage}
                        </button>
                      </div>
                    )}

                    <OptionalOverridesPanel
                      categoryNames={copy.categoryNames}
                      submitCopy={submitCopy}
                      sharedCopy={sharedCopy}
                      showClassificationFields={true}
                      expanded={overridesExpanded}
                      onExpandedChange={setOverridesExpanded}
                      invalidFieldIds={invalidOverrideFields}
                      changelogEditRequestNonce={changelogEditRequestNonce}
                      slugOverride={slugOverride}
                      onSlugChange={setSlugOverride}
                      slugError={
                        preflightError?.code === "slug_collision" ||
                        invalidOverrideFields.has("submit-slug-override")
                      }
                      categoryOverride={categoryOverride}
                      onCategoryChange={setCategoryOverride}
                      tagsInput={tagsInput}
                      onTagsInputChange={setTagsInput}
                      authorProfile={authorProfile}
                      userLogin={userLogin ?? session?.user?.login ?? null}
                      onOpenAuthorProfile={openAuthorProfileModal}
                      homepageUrl={homepageUrl}
                      onHomepageUrlChange={setHomepageUrl}
                      supportUrl={supportUrl}
                      onSupportUrlChange={setSupportUrl}
                      summaryOverrides={summaryOverrides}
                      onSummaryOverridesChange={setSummaryOverrides}
                      mediaManifest={mediaManifest}
                      onMediaManifestChange={setMediaManifest}
                      draftRestored={draftRestored}
                      hasDraftContent={hasDraftContent}
                      draftClearedNotice={draftClearedNotice}
                      onClearDraft={handleClearDraft}
                      disabled={preflightLoading}
                      changelogInput={changelogInput}
                      onChangelogChange={setChangelogInput}
                      changelogLocale={changelogLocale}
                      onChangelogLocaleChange={setChangelogLocaleOverride}
                      changelogPrefilledFromRelease={false}
                    />

                    {preflightLoading && uploadProgress && (
                      <UploadProgressPanel
                        progress={uploadProgress}
                        submitCopy={submitCopy}
                        onCancel={handleCancelPreflight}
                      />
                    )}

                    {uploadCancelledNotice && !preflightLoading && (
                      <StatusBanner tone="info">{submitCopy.uploadCancelledNotice}</StatusBanner>
                    )}

                    {preflightError && (
                      <PreflightErrorAlert
                        id="submit-preflight-error"
                        submitCopy={submitCopy}
                        preflightError={preflightError}
                        detectedRuntime={detectedPackageRuntime}
                        onLocateField={handleLocateOverrideField}
                      />
                    )}

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={preflightLoading || !uploadTarget}
                        className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-6 py-3 text-sm font-medium text-white shadow-sm hover:bg-[var(--tb-deep)] disabled:opacity-50 cursor-pointer"
                      >
                        {preflightLoading ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <FileCheck2 size={16} />
                        )}
                        {preflightLoading
                          ? (uploadProgressText ?? submitCopy.runningPreflight)
                          : submitCopy.runPreflightButton}
                      </button>
                    </div>
                  </form>
                </div>
              ) : (
                <div
                  id="submit-panel-github"
                  role="tabpanel"
                  aria-labelledby="submit-tab-github"
                  tabIndex={0}
                  className="tb-focus-ring space-y-6"
                >
                  <div className="space-y-4 pt-2 border-t border-[var(--tb-border)]">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-lg font-bold text-[var(--tb-ink)]">
                        {submitCopy.selectRepositoryLabel}
                      </h2>
                      <button
                        type="button"
                        onClick={() => void loadUserRepositories()}
                        disabled={reposLoading}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] px-3 py-1 text-xs font-medium text-[var(--tb-muted)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw size={12} className={reposLoading ? "animate-spin" : ""} />
                        {sharedCopy.refreshButton}
                      </button>
                    </div>

                    {reposError && (
                      <StatusBanner
                        tone="error"
                        id="submit-repos-error"
                        className="border-rose-200 text-rose-800"
                      >
                        {reposError}
                      </StatusBanner>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <label className="block space-y-1.5">
                        <span className="text-xs font-mono font-semibold uppercase tracking-wider text-[var(--tb-muted)]">
                          {submitCopy.repoDropdownLabel}
                        </span>
                        <select
                          aria-required="true"
                          aria-invalid={Boolean(reposError || releasesError)}
                          aria-describedby={repoSelectDescribedBy}
                          value={repos.some((r) => r.fullName === repoInput) ? repoInput : ""}
                          onChange={(event) => {
                            const val = event.target.value;
                            if (!val) return;
                            dispatch({ type: "SET_REPO_INPUT", repoInput: val });
                            void loadReleasesForRepo(val);
                          }}
                          disabled={reposLoading}
                          className="tb-focus-ring tb-form-control w-full rounded-xl border bg-[var(--tb-paper)] px-3.5 py-2.5 text-sm text-[var(--tb-ink)] transition-colors"
                        >
                          <option value="">
                            {reposLoading
                              ? submitCopy.loadingRepos
                              : submitCopy.repoDropdownPlaceholder}
                          </option>
                          {repos.map((repo) => (
                            <option key={repo.id} value={repo.fullName}>
                              {repo.fullName} {repo.isMock ? "(Dev Mock)" : ""}
                            </option>
                          ))}
                        </select>
                      </label>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="manual-repo-input"
                          className="block text-xs font-mono font-semibold uppercase tracking-wider text-[var(--tb-muted)]"
                        >
                          {submitCopy.manualRepoLabel}
                        </label>
                        <div className="flex gap-2">
                          <input
                            id="manual-repo-input"
                            type="text"
                            aria-required="true"
                            aria-invalid={Boolean(releasesError)}
                            aria-describedby={releasesError ? "submit-releases-error" : undefined}
                            value={repoInput}
                            onChange={(event) =>
                              dispatch({ type: "SET_REPO_INPUT", repoInput: event.target.value })
                            }
                            placeholder={submitCopy.manualRepoPlaceholder}
                            className="tb-focus-ring tb-form-control flex-1 min-w-0 rounded-xl border bg-[var(--tb-paper)] px-3.5 py-2.5 text-sm font-mono text-[var(--tb-ink)] transition-colors"
                          />
                          <button
                            type="button"
                            onClick={() => void loadReleasesForRepo(repoInput)}
                            disabled={!repoInput.trim() || releasesLoading}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--tb-violet)] px-4 py-2.5 text-sm font-medium text-white hover:bg-[var(--tb-deep)] disabled:opacity-50 cursor-pointer shrink-0"
                          >
                            {releasesLoading && <Loader2 size={14} className="animate-spin" />}
                            {submitCopy.loadReleasesButton}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {releasesLoading && (
                    <StatusBanner tone="loading">
                      <Loader2 size={16} className="animate-spin text-[var(--tb-violet)]" />
                      {submitCopy.loadingReleases}
                    </StatusBanner>
                  )}

                  {releasesError && (
                    <StatusBanner tone="error" id="submit-releases-error" className="p-4 space-y-2">
                      <div className="flex items-start gap-2.5 text-sm font-medium text-rose-900">
                        <AlertTriangle size={18} className="text-rose-600 shrink-0 mt-0.5" />
                        <span>{releasesError.message}</span>
                      </div>
                      {releasesError.code === "publisher_verification_failed" && (
                        <div className="ml-6 rounded-lg border border-rose-200 bg-white p-3 text-xs text-[var(--tb-ink)] space-y-1">
                          <p className="font-semibold">{submitCopy.publisherFailHelpTitle}</p>
                          <p className="text-[var(--tb-muted)] leading-relaxed">
                            {submitCopy.publisherFailHelpBody}
                          </p>
                        </div>
                      )}
                    </StatusBanner>
                  )}

                  {releasesData && (
                    <form
                      noValidate
                      onSubmit={(event) => void handleRunPreflight(event)}
                      className="space-y-6 pt-4 border-t border-[var(--tb-border)]"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800">
                          <CheckCircle2 size={14} />
                          {submitCopy.verifiedOwnerBadge}:{" "}
                          {submitCopy.verificationReasonLabels[releasesData.verificationReason] ??
                            releasesData.verificationReason}
                        </span>
                        <a
                          href={releasesData.repository.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-xs text-[var(--tb-violet)] hover:underline"
                        >
                          {releasesData.repository.fullName}
                          <ArrowUpRight size={13} />
                        </a>
                      </div>

                      {releasesData.catalogedPlugin && (
                        <StatusBanner tone="info" className="space-y-1.5">
                          <p>
                            {submitCopy.existingPluginNotice
                              .replace("{pluginId}", releasesData.catalogedPlugin.pluginId)
                              .replace("{slug}", releasesData.catalogedPlugin.slug)}
                          </p>
                          <p className="text-xs">
                            {submitCopy.existingPluginOidcHint}{" "}
                            <Link
                              href="/dashboard"
                              className="font-semibold text-[var(--tb-violet)] underline underline-offset-2 hover:text-[var(--tb-deep)]"
                            >
                              {submitCopy.existingPluginOidcLink}
                            </Link>
                          </p>
                        </StatusBanner>
                      )}

                      {releasesData.releases.length === 0 ? (
                        <StatusBanner tone="warning">{submitCopy.noEligibleReleases}</StatusBanner>
                      ) : (
                        <>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <label className="block space-y-1.5">
                              <span className="text-xs font-mono font-semibold uppercase tracking-wider text-[var(--tb-muted)]">
                                {submitCopy.selectReleaseLabel}
                              </span>
                              <select
                                aria-required="true"
                                aria-invalid={Boolean(preflightError)}
                                aria-describedby={
                                  preflightError ? "submit-preflight-error" : undefined
                                }
                                value={selectedTag}
                                onChange={(event) => handleReleaseChange(event.target.value)}
                                className="tb-focus-ring tb-form-control w-full rounded-xl border bg-[var(--tb-paper)] px-3.5 py-2.5 text-sm font-mono text-[var(--tb-ink)] transition-colors"
                              >
                                {releasesData.releases.map((rel) => (
                                  <option key={rel.id} value={rel.tagName}>
                                    {rel.tagName} ({rel.channel} · {rel.publishedAt.slice(0, 10)})
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className="block space-y-1.5">
                              <span className="text-xs font-mono font-semibold uppercase tracking-wider text-[var(--tb-muted)]">
                                {submitCopy.selectAssetLabel}
                              </span>
                              <select
                                aria-required="true"
                                aria-invalid={Boolean(preflightError)}
                                aria-describedby={
                                  preflightError ? "submit-preflight-error" : undefined
                                }
                                value={selectedAssetName}
                                onChange={(event) =>
                                  dispatch({
                                    type: "SET_SELECTED_ASSET_NAME",
                                    assetName: event.target.value,
                                  })
                                }
                                className="tb-focus-ring tb-form-control w-full rounded-xl border bg-[var(--tb-paper)] px-3.5 py-2.5 text-sm font-mono text-[var(--tb-ink)] transition-colors"
                              >
                                {(selectedRelease?.assets ?? []).map((asset) => (
                                  <option key={asset.id} value={asset.name}>
                                    {asset.name} ({formatByteSize(asset.size)})
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>

                          <OptionalOverridesPanel
                            categoryNames={copy.categoryNames}
                            submitCopy={submitCopy}
                            sharedCopy={sharedCopy}
                            showClassificationFields={false}
                            expanded={overridesExpanded}
                            onExpandedChange={setOverridesExpanded}
                            invalidFieldIds={invalidOverrideFields}
                            changelogEditRequestNonce={changelogEditRequestNonce}
                            slugOverride={slugOverride}
                            onSlugChange={setSlugOverride}
                            slugError={
                              preflightError?.code === "slug_collision" ||
                              invalidOverrideFields.has("submit-slug-override")
                            }
                            existingCatalogSlug={releasesData?.catalogedPlugin?.slug}
                            categoryOverride={categoryOverride}
                            onCategoryChange={setCategoryOverride}
                            tagsInput={tagsInput}
                            onTagsInputChange={setTagsInput}
                            authorProfile={authorProfile}
                            userLogin={userLogin ?? session?.user?.login ?? null}
                            onOpenAuthorProfile={openAuthorProfileModal}
                            homepageUrl={homepageUrl}
                            onHomepageUrlChange={setHomepageUrl}
                            supportUrl={supportUrl}
                            onSupportUrlChange={setSupportUrl}
                            summaryOverrides={summaryOverrides}
                            onSummaryOverridesChange={setSummaryOverrides}
                            mediaManifest={mediaManifest}
                            onMediaManifestChange={setMediaManifest}
                            draftRestored={draftRestored}
                            hasDraftContent={hasDraftContent}
                            draftClearedNotice={draftClearedNotice}
                            onClearDraft={handleClearDraft}
                            disabled={preflightLoading}
                            changelogInput={changelogInput}
                            onChangelogChange={setChangelogInput}
                            changelogLocale={changelogLocale}
                            onChangelogLocaleChange={setChangelogLocaleOverride}
                            changelogPrefilledFromRelease={changelogPrefilledFromRelease}
                          />

                          {preflightLoading && uploadProgress && (
                            <UploadProgressPanel
                              progress={uploadProgress}
                              submitCopy={submitCopy}
                              onCancel={handleCancelPreflight}
                            />
                          )}

                          {uploadCancelledNotice && !preflightLoading && (
                            <StatusBanner tone="info">
                              {submitCopy.uploadCancelledNotice}
                            </StatusBanner>
                          )}

                          {preflightError && (
                            <PreflightErrorAlert
                              id="submit-preflight-error"
                              submitCopy={submitCopy}
                              preflightError={preflightError}
                              detectedRuntime={detectedPackageRuntime}
                              onLocateField={handleLocateOverrideField}
                            />
                          )}

                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={preflightLoading || !selectedTag || !selectedAssetName}
                              className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-6 py-3 text-sm font-medium text-white shadow-sm hover:bg-[var(--tb-deep)] disabled:opacity-50 cursor-pointer"
                            >
                              {preflightLoading ? (
                                <Loader2 size={16} className="animate-spin" />
                              ) : (
                                <FileCheck2 size={16} />
                              )}
                              {preflightLoading
                                ? submitCopy.runningPreflight
                                : submitCopy.runPreflightButton}
                            </button>
                          </div>
                        </>
                      )}
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          {step === 2 && preflightResult && (
            <Step2PreflightAndSubmit
              preflightResult={preflightResult}
              coverMedia={mediaManifest.cover}
              activeReadmeLocale={activeReadmeLocale}
              onSelectReadmeLocale={(locale) =>
                dispatch({ type: "SET_ACTIVE_README_LOCALE", locale })
              }
              acknowledged={acknowledged}
              onToggleAcknowledged={(checked) =>
                dispatch({ type: "SET_ACKNOWLEDGED", acknowledged: checked })
              }
              submittingPr={submittingPr}
              submitError={submitError}
              submitResult={submitResult}
              slugOverride={slugOverride}
              onSlugChange={setSlugOverride}
              onRetryAfterSlugCollision={() => void handleRetryAfterSlugCollision()}
              onBack={() => dispatch({ type: "SET_STEP", step: 1 })}
              onSubmit={() => void handleSubmitPr()}
              onReset={resetWizardForAnother}
              catalogLocale={catalogLocale}
              authorProfile={authorProfile}
              onOpenAuthorProfile={openAuthorProfileModal}
              step2HeadingRef={step2HeadingRef}
              submitSuccessHeadingRef={submitSuccessHeadingRef}
            />
          )}
        </div>
      )}
    </section>
  );
}

export function UploadProgressPanel({
  progress,
  submitCopy,
  onCancel,
}: {
  progress: UploadProgressState;
  submitCopy: SubmitWizardCopy;
  onCancel: () => void;
}) {
  const percent = computeUploadProgressPercent(progress);
  const phaseLabel =
    progress.phase === "packing"
      ? submitCopy.packingDirectoryProgress
      : progress.phase === "uploading"
        ? submitCopy.uploadingChunksProgress
            .replace("{current}", String(progress.completedChunks))
            .replace("{total}", String(progress.totalChunks))
        : progress.totalChunks > 1
          ? submitCopy.verifyingChunksProgress
          : submitCopy.runningPreflight;

  return (
    <div
      data-testid="upload-progress-panel"
      className="rounded-xl border border-[var(--tb-violet)]/35 bg-[var(--tb-soft)]/55 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-[var(--tb-ink)]">
          <Loader2
            size={16}
            className="animate-spin text-[var(--tb-violet)] shrink-0"
            aria-hidden="true"
          />
          <span>{phaseLabel}</span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-rose-400 hover:text-rose-700 transition-colors cursor-pointer"
        >
          <X size={13} aria-hidden="true" />
          {submitCopy.cancelUploadButton}
        </button>
      </div>

      <div
        role="progressbar"
        aria-label={submitCopy.uploadProgressLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2.5 w-full overflow-hidden rounded-full border border-[var(--tb-border)] bg-white"
      >
        <div
          className="h-full rounded-full bg-[var(--tb-violet)] transition-all duration-200"
          style={{ width: `${percent}%` }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[var(--tb-muted)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-[var(--tb-violet)]">{percent}%</span>
          {progress.totalChunks > 0 && (
            <span>
              {submitCopy.uploadProgressChunksCount
                .replace("{completed}", String(progress.completedChunks))
                .replace("{total}", String(progress.totalChunks))}
            </span>
          )}
        </div>
        {progress.totalBytes > 0 && (
          <span>
            {submitCopy.uploadProgressBytesCount
              .replace("{uploaded}", formatByteSize(progress.uploadedBytes))
              .replace("{total}", formatByteSize(progress.totalBytes))}
          </span>
        )}
      </div>

      {progress.resumedChunks > 0 && (
        <p className="text-xs text-emerald-800 font-medium">
          {submitCopy.uploadProgressResumedNotice.replace(
            "{count}",
            String(progress.resumedChunks),
          )}
        </p>
      )}

      {progress.retryingInfo && (
        <p className="text-xs text-amber-800 font-medium">
          {submitCopy.uploadProgressRetryingNotice
            .replace("{chunk}", String(progress.retryingInfo.chunkNumber))
            .replace("{attempt}", String(progress.retryingInfo.attempt))
            .replace("{max}", String(progress.retryingInfo.maxRetries))}
        </p>
      )}
    </div>
  );
}

function parseSafeHttpUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function renderInlineMarkdown(text: string, allowLinks = true): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let buffer = "";
  let i = 0;
  let keyIdx = 0;

  const flushBuffer = () => {
    if (buffer.length > 0) {
      nodes.push(buffer);
      buffer = "";
    }
  };

  while (i < text.length) {
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        flushBuffer();
        nodes.push(
          <code
            key={`c-${keyIdx++}`}
            className="rounded bg-[var(--tb-soft)] px-1 py-0.5 font-mono text-[12px] text-[var(--tb-ink)]"
          >
            {text.slice(i + 1, end)}
          </code>,
        );
        i = end + 1;
        continue;
      }
    }

    if (allowLinks && text[i] === "[") {
      const closeBracket = text.indexOf("]", i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const rawUrl = text.slice(closeBracket + 2, closeParen).trim();
          const safeHref = parseSafeHttpUrl(rawUrl);
          if (safeHref) {
            flushBuffer();
            nodes.push(
              <a
                key={`a-${keyIdx++}`}
                href={safeHref}
                target="_blank"
                rel="noreferrer"
                className="text-[var(--tb-violet)] underline underline-offset-2 hover:text-[var(--tb-deep)]"
              >
                {renderInlineMarkdown(label, false)}
              </a>,
            );
            i = closeParen + 1;
            continue;
          }
          buffer += text.slice(i, closeParen + 1);
          i = closeParen + 1;
          continue;
        }
      }
    }

    if (text.startsWith("**", i)) {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        flushBuffer();
        nodes.push(
          <strong key={`b-${keyIdx++}`} className="font-semibold">
            {renderInlineMarkdown(text.slice(i + 2, end), allowLinks)}
          </strong>,
        );
        i = end + 2;
        continue;
      }
    }

    if (text[i] === "*" && !text.startsWith("**", i)) {
      const end = text.indexOf("*", i + 1);
      if (end > i + 1 && text[i + 1] !== " " && text[end - 1] !== " ") {
        flushBuffer();
        nodes.push(
          <em key={`em-${keyIdx++}`}>
            {renderInlineMarkdown(text.slice(i + 1, end), allowLinks)}
          </em>,
        );
        i = end + 1;
        continue;
      }
    }

    if (text[i] === "_" && (i === 0 || !/[A-Za-z0-9_]/.test(text[i - 1]))) {
      const end = text.indexOf("_", i + 1);
      if (
        end > i + 1 &&
        text[i + 1] !== " " &&
        text[end - 1] !== " " &&
        (end + 1 === text.length || !/[A-Za-z0-9_]/.test(text[end + 1]))
      ) {
        flushBuffer();
        nodes.push(
          <em key={`em-${keyIdx++}`}>
            {renderInlineMarkdown(text.slice(i + 1, end), allowLinks)}
          </em>,
        );
        i = end + 1;
        continue;
      }
    }

    buffer += text[i];
    i += 1;
  }

  flushBuffer();
  return nodes;
}

export function renderSimpleMarkdownPreview(markdown: string) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyBase: number) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`ul-${keyBase}`} className="list-disc pl-5 my-1.5 space-y-0.5 text-sm">
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInlineMarkdown(item)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList(idx);
      return;
    }
    const bulletMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      return;
    }
    flushList(idx);
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      blocks.push(
        <p
          key={`h-${idx}`}
          className={
            level <= 2
              ? "text-base font-bold text-[var(--tb-ink)] mt-3 mb-1"
              : "text-sm font-semibold text-[var(--tb-ink)] mt-2.5 mb-1"
          }
        >
          {renderInlineMarkdown(text)}
        </p>,
      );
      return;
    }
    blocks.push(
      <p key={`p-${idx}`} className="text-sm text-[var(--tb-ink)] my-1.5 leading-relaxed">
        {renderInlineMarkdown(trimmed)}
      </p>,
    );
  });
  flushList(lines.length);
  return blocks;
}

export function OptionalOverridesPanel({
  categoryNames,
  submitCopy,
  sharedCopy,
  showClassificationFields,
  expanded,
  onExpandedChange,
  invalidFieldIds,
  changelogEditRequestNonce = 0,
  slugOverride,
  onSlugChange,
  slugError = false,
  existingCatalogSlug,
  categoryOverride,
  onCategoryChange,
  tagsInput,
  onTagsInputChange,
  authorProfile,
  userLogin,
  onOpenAuthorProfile,
  homepageUrl,
  onHomepageUrlChange,
  supportUrl,
  onSupportUrlChange,
  summaryOverrides,
  onSummaryOverridesChange,
  mediaManifest,
  onMediaManifestChange,
  draftRestored = false,
  hasDraftContent = false,
  draftClearedNotice = false,
  onClearDraft,
  disabled = false,
  changelogInput = "",
  onChangelogChange,
  changelogLocale = "en",
  onChangelogLocaleChange,
  changelogPrefilledFromRelease = false,
}: {
  categoryNames: Copy["categoryNames"];
  submitCopy: SubmitWizardCopy;
  sharedCopy: PublisherSharedCopy;
  showClassificationFields: boolean;
  expanded?: boolean;
  onExpandedChange?: (nextExpanded: boolean) => void;
  invalidFieldIds?: ReadonlySet<string>;
  changelogEditRequestNonce?: number;
  slugOverride: string;
  onSlugChange: (val: string) => void;
  slugError?: boolean;
  existingCatalogSlug?: string;
  categoryOverride: string;
  onCategoryChange: (val: string) => void;
  tagsInput: string;
  onTagsInputChange: (val: string) => void;
  authorProfile?: AuthorProfilePayload | null;
  userLogin?: string | null;
  onOpenAuthorProfile?: (trigger?: HTMLElement | null) => void;
  homepageUrl: string;
  onHomepageUrlChange: (val: string) => void;
  supportUrl: string;
  onSupportUrlChange: (val: string) => void;
  summaryOverrides: Record<PublisherSummaryLocale, string>;
  onSummaryOverridesChange: React.Dispatch<
    React.SetStateAction<Record<PublisherSummaryLocale, string>>
  >;
  mediaManifest: PluginMediaManifest;
  onMediaManifestChange: (next: PluginMediaManifest) => void;
  draftRestored?: boolean;
  hasDraftContent?: boolean;
  draftClearedNotice?: boolean;
  onClearDraft?: () => void;
  disabled?: boolean;
  changelogInput?: string;
  onChangelogChange?: (val: string) => void;
  changelogLocale?: PublisherSummaryLocale;
  onChangelogLocaleChange?: (locale: PublisherSummaryLocale) => void;
  changelogPrefilledFromRelease?: boolean;
}) {
  const hasInvalidOverrideFields = Boolean(invalidFieldIds && invalidFieldIds.size > 0);
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState<boolean>(() =>
    Boolean(
      draftRestored || changelogPrefilledFromRelease || slugError || hasInvalidOverrideFields,
    ),
  );
  const isExpanded = expanded ?? uncontrolledExpanded;
  const setExpanded = (next: boolean) => {
    if (onExpandedChange) {
      onExpandedChange(next);
    } else {
      setUncontrolledExpanded(next);
    }
  };
  const [changelogTab, setChangelogTab] = useState<"edit" | "preview">("edit");
  const editAuthorButtonRef = useRef<HTMLButtonElement | null>(null);
  const lastChangelogEditNonceRef = useRef(changelogEditRequestNonce);
  useEffect(() => {
    if (changelogEditRequestNonce !== lastChangelogEditNonceRef.current) {
      lastChangelogEditNonceRef.current = changelogEditRequestNonce;
      const timer = window.setTimeout(() => setChangelogTab("edit"), 0);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [changelogEditRequestNonce]);

  const configuredCount = useMemo(
    () =>
      countConfiguredOptionalOverrides({
        slugOverride,
        categoryOverride,
        tagsInput,
        homepageUrl,
        supportUrl,
        summaryOverrides,
        mediaManifest,
        changelogInput,
      }),
    [
      slugOverride,
      categoryOverride,
      tagsInput,
      homepageUrl,
      supportUrl,
      summaryOverrides,
      mediaManifest,
      changelogInput,
    ],
  );
  const panelContentId = "submit-optional-overrides-content";
  const changelogBytes = useMemo(
    () => new TextEncoder().encode(changelogInput).byteLength,
    [changelogInput],
  );
  const changelogPreviewNodes = useMemo(
    () =>
      changelogTab === "preview" && changelogInput.trim().length > 0
        ? renderSimpleMarkdownPreview(changelogInput)
        : null,
    [changelogTab, changelogInput],
  );

  const isFieldInvalid = (fieldId: string) => Boolean(invalidFieldIds?.has(fieldId));
  const slugInvalid = slugError || isFieldInvalid("submit-slug-override");
  const categoryInvalid = isFieldInvalid("submit-category-override");
  const tagsInvalid = isFieldInvalid("submit-tags-override");
  const homepageInvalid = isFieldInvalid("submit-homepage-url");
  const supportInvalid = isFieldInvalid("submit-support-url");
  const changelogInvalid = changelogBytes > 64 * 1024 || isFieldInvalid("submit-changelog-input");
  const trimmedNickname = authorProfile?.nickname?.trim() ?? "";
  const effectiveUserLogin = userLogin?.trim() ?? "";
  const publicAuthorDisplay =
    trimmedNickname || (effectiveUserLogin ? `@${effectiveUserLogin}` : "");
  const isLoginFallback = trimmedNickname.length === 0 && effectiveUserLogin.length > 0;

  const slugDescribedBy = [
    "submit-slug-override-hint",
    slugInvalid ? "submit-preflight-error" : null,
  ]
    .filter(Boolean)
    .join(" ");
  const changelogDescribedBy = [
    "submit-changelog-hint",
    isFieldInvalid("submit-changelog-input") ? "submit-preflight-error" : null,
  ]
    .filter(Boolean)
    .join(" ");

  const inputStateClassName = (invalid: boolean) =>
    invalid
      ? "tb-form-control tb-form-control-error bg-rose-50/40 ring-2 ring-rose-200 transition-colors"
      : "tb-form-control bg-white transition-colors";

  return (
    <div
      data-testid="optional-overrides-panel"
      className={`rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-4 md:p-5 ${
        isExpanded ? "space-y-4" : "space-y-2"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-muted)]">
            {submitCopy.optionalFieldsTitle}
          </h3>
          <span
            data-testid="optional-overrides-count-badge"
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
              configuredCount > 0
                ? "border-[var(--tb-violet)]/35 bg-[var(--tb-soft)] text-[var(--tb-violet)]"
                : "border-[var(--tb-border)] bg-white text-[var(--tb-muted)]"
            }`}
          >
            {submitCopy.optionalFieldsConfiguredBadge.replace("{count}", String(configuredCount))}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onClearDraft && (draftRestored || hasDraftContent) && (
            <button
              type="button"
              disabled={disabled}
              onClick={onClearDraft}
              className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-white px-3 py-1 text-xs font-medium text-[var(--tb-muted)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <X size={12} aria-hidden="true" />
              {submitCopy.clearDraftButton}
            </button>
          )}
          <button
            type="button"
            aria-expanded={isExpanded}
            aria-controls={panelContentId}
            onClick={() => setExpanded(!isExpanded)}
            className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3 py-1 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
          >
            {isExpanded
              ? submitCopy.collapseOptionalFieldsButton
              : submitCopy.expandOptionalFieldsButton}
            {isExpanded ? (
              <ChevronUp size={14} aria-hidden="true" />
            ) : (
              <ChevronDown size={14} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {!isExpanded && (
        <p className="text-xs text-[var(--tb-muted)] leading-relaxed">
          {submitCopy.optionalFieldsCollapsedHint}
        </p>
      )}

      {draftClearedNotice && !draftRestored && (
        <StatusBanner tone="info" className="text-xs">
          {submitCopy.draftClearedNotice}
        </StatusBanner>
      )}

      <div
        id={panelContentId}
        hidden={!isExpanded}
        className={isExpanded ? "space-y-4 pt-3 border-t border-[var(--tb-border)]" : "hidden"}
      >
        {draftRestored && (
          <StatusBanner tone="info" className="text-xs">
            {submitCopy.draftRestoredNotice}
          </StatusBanner>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span
              className={`text-xs font-medium ${slugInvalid ? "text-rose-800 font-semibold" : "text-[var(--tb-ink)]"}`}
            >
              {submitCopy.slugOverrideLabel}
            </span>
            <input
              id="submit-slug-override"
              type="text"
              maxLength={64}
              disabled={disabled}
              value={slugOverride}
              onChange={(event) => onSlugChange(event.target.value)}
              placeholder={submitCopy.slugOverridePlaceholder}
              aria-invalid={slugInvalid}
              aria-describedby={slugDescribedBy}
              className={`tb-focus-ring w-full rounded-xl border px-3 py-2 text-sm font-mono text-[var(--tb-ink)] disabled:opacity-60 disabled:cursor-not-allowed ${inputStateClassName(slugInvalid)}`}
            />
            <p
              id="submit-slug-override-hint"
              className={`text-[11px] leading-relaxed ${slugInvalid ? "text-rose-700 font-medium" : "text-[var(--tb-muted)]"}`}
            >
              {existingCatalogSlug
                ? submitCopy.slugExistingLockedHint.replace("{slug}", existingCatalogSlug)
                : submitCopy.slugOverrideHint}
            </p>
          </label>

          <div className="rounded-xl border border-[var(--tb-border)] bg-white p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-medium text-[var(--tb-muted)]">
                  {sharedCopy.publicAuthorLabel}
                </p>
                <p
                  data-testid="submit-public-author-preview"
                  className={`flex items-center gap-1.5 text-sm font-semibold text-[var(--tb-ink)] break-words ${isLoginFallback ? "font-mono" : ""}`}
                >
                  <User size={14} aria-hidden="true" className="shrink-0 text-[var(--tb-violet)]" />
                  <span>{publicAuthorDisplay || "—"}</span>
                </p>
              </div>
              {onOpenAuthorProfile && (
                <button
                  ref={editAuthorButtonRef}
                  type="button"
                  aria-haspopup="dialog"
                  disabled={disabled}
                  onClick={() => onOpenAuthorProfile(editAuthorButtonRef.current)}
                  className="tb-focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Pencil size={12} aria-hidden="true" />
                  {sharedCopy.editAuthorProfileButton}
                </button>
              )}
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--tb-muted)]">
              {submitCopy.authorOverrideHint}
            </p>
          </div>

          {showClassificationFields && (
            <>
              <label className="block space-y-1.5">
                <span
                  className={`text-xs font-medium ${categoryInvalid ? "text-rose-800 font-semibold" : "text-[var(--tb-ink)]"}`}
                >
                  {sharedCopy.categorySelectLabel}
                </span>
                <select
                  id="submit-category-override"
                  disabled={disabled}
                  value={categoryOverride}
                  onChange={(event) => onCategoryChange(event.target.value)}
                  aria-invalid={categoryInvalid}
                  aria-describedby={categoryInvalid ? "submit-preflight-error" : undefined}
                  className={`tb-focus-ring w-full rounded-xl border px-3 py-2 text-sm text-[var(--tb-ink)] disabled:opacity-60 disabled:cursor-not-allowed ${inputStateClassName(categoryInvalid)}`}
                >
                  <option value="">{submitCopy.categoryFromManifestOption}</option>
                  {OFFICIAL_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {categoryNames[cat] ?? cat} ({cat})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span
                  className={`text-xs font-medium ${tagsInvalid ? "text-rose-800 font-semibold" : "text-[var(--tb-ink)]"}`}
                >
                  {sharedCopy.tagsInputLabel}
                </span>
                <input
                  id="submit-tags-override"
                  type="text"
                  disabled={disabled}
                  value={tagsInput}
                  onChange={(event) => onTagsInputChange(event.target.value)}
                  placeholder={sharedCopy.tagsInputPlaceholder}
                  aria-invalid={tagsInvalid}
                  aria-describedby={tagsInvalid ? "submit-preflight-error" : undefined}
                  className={`tb-focus-ring w-full rounded-xl border px-3 py-2 text-sm font-mono text-[var(--tb-ink)] disabled:opacity-60 disabled:cursor-not-allowed ${inputStateClassName(tagsInvalid)}`}
                />
              </label>
            </>
          )}

          <label className="block space-y-1.5">
            <span
              className={`text-xs font-medium ${homepageInvalid ? "text-rose-800 font-semibold" : "text-[var(--tb-ink)]"}`}
            >
              {sharedCopy.homepageUrlLabel}
            </span>
            <input
              id="submit-homepage-url"
              type="url"
              disabled={disabled}
              value={homepageUrl}
              onChange={(event) => onHomepageUrlChange(event.target.value)}
              placeholder={sharedCopy.homepageUrlPlaceholder}
              aria-invalid={homepageInvalid}
              aria-describedby={homepageInvalid ? "submit-preflight-error" : undefined}
              className={`tb-focus-ring w-full rounded-xl border px-3 py-2 text-sm font-mono text-[var(--tb-ink)] disabled:opacity-60 disabled:cursor-not-allowed ${inputStateClassName(homepageInvalid)}`}
            />
          </label>

          <label className="block space-y-1.5">
            <span
              className={`text-xs font-medium ${supportInvalid ? "text-rose-800 font-semibold" : "text-[var(--tb-ink)]"}`}
            >
              {sharedCopy.supportUrlLabel}
            </span>
            <input
              id="submit-support-url"
              type="url"
              disabled={disabled}
              value={supportUrl}
              onChange={(event) => onSupportUrlChange(event.target.value)}
              placeholder="https://..."
              aria-invalid={supportInvalid}
              aria-describedby={supportInvalid ? "submit-preflight-error" : undefined}
              className={`tb-focus-ring w-full rounded-xl border px-3 py-2 text-sm font-mono text-[var(--tb-ink)] disabled:opacity-60 disabled:cursor-not-allowed ${inputStateClassName(supportInvalid)}`}
            />
          </label>
        </div>

        <fieldset disabled={disabled} className="border-0 p-0 m-0">
          <legend className="block text-xs font-medium text-[var(--tb-ink)] mb-2.5">
            {sharedCopy.summaryOverridesLabel}
          </legend>
          <div className="space-y-2.5">
            {PUBLISHER_SUMMARY_LOCALES.map((loc) => {
              const summaryFieldId = `submit-summary-override-${loc}`;
              const summaryInvalid = isFieldInvalid(summaryFieldId);
              return (
                <label key={loc} className="flex items-center gap-3">
                  <span
                    className={`w-16 shrink-0 text-xs font-medium ${summaryInvalid ? "text-rose-800 font-semibold" : "text-[var(--tb-ink)]"}`}
                  >
                    {sharedCopy.summaryLocaleLabels[loc]}
                  </span>
                  <input
                    id={summaryFieldId}
                    type="text"
                    maxLength={500}
                    disabled={disabled}
                    value={summaryOverrides[loc]}
                    onChange={(event) =>
                      onSummaryOverridesChange((prev) => ({
                        ...prev,
                        [loc]: event.target.value,
                      }))
                    }
                    placeholder={sharedCopy.summaryLocalePlaceholders[loc]}
                    aria-invalid={summaryInvalid}
                    aria-describedby={summaryInvalid ? "submit-preflight-error" : undefined}
                    className={`tb-focus-ring flex-1 rounded-xl border px-3 py-2 text-sm text-[var(--tb-ink)] disabled:opacity-60 disabled:cursor-not-allowed ${inputStateClassName(summaryInvalid)}`}
                  />
                </label>
              );
            })}
          </div>
        </fieldset>

        <PluginMediaManager
          value={mediaManifest}
          onChange={onMediaManifestChange}
          disabled={disabled}
        />
        {onChangelogChange && (
          <div className="space-y-2 pt-2 border-t border-[var(--tb-border)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="submit-changelog-input"
                className={`text-xs font-medium ${changelogInvalid ? "text-rose-800 font-semibold" : "text-[var(--tb-ink)]"}`}
              >
                {submitCopy.changelogFieldLabel}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {onChangelogLocaleChange && (
                  <select
                    id="submit-changelog-locale"
                    aria-label={submitCopy.changelogFieldLabel}
                    value={changelogLocale}
                    disabled={disabled}
                    onChange={(event) =>
                      onChangelogLocaleChange(event.target.value as PublisherSummaryLocale)
                    }
                    className="tb-focus-ring tb-form-control rounded-lg border bg-white px-2 py-0.5 text-[11px] font-medium text-[var(--tb-ink)] transition-colors disabled:opacity-50"
                  >
                    {PUBLISHER_SUMMARY_LOCALES.map((loc) => (
                      <option key={loc} value={loc}>
                        {sharedCopy.summaryLocaleLabels[loc]}
                      </option>
                    ))}
                  </select>
                )}
                <span
                  className={`font-mono text-[11px] ${
                    changelogBytes > 64 * 1024
                      ? "text-rose-700 font-semibold"
                      : "text-[var(--tb-muted)]"
                  }`}
                >
                  {formatByteSize(changelogBytes)} / 64 KiB
                </span>
                <div className="inline-flex rounded-lg border border-[var(--tb-border)] bg-white p-0.5">
                  <button
                    type="button"
                    aria-pressed={changelogTab === "edit"}
                    onClick={() => setChangelogTab("edit")}
                    className={`tb-focus-ring rounded-md px-2.5 py-0.5 text-[11px] font-medium cursor-pointer ${
                      changelogTab === "edit"
                        ? "bg-[var(--tb-soft)] text-[var(--tb-violet)] font-semibold"
                        : "text-[var(--tb-muted)] hover:text-[var(--tb-ink)]"
                    }`}
                  >
                    {submitCopy.changelogEditTab}
                  </button>
                  <button
                    type="button"
                    aria-pressed={changelogTab === "preview"}
                    onClick={() => setChangelogTab("preview")}
                    className={`tb-focus-ring rounded-md px-2.5 py-0.5 text-[11px] font-medium cursor-pointer ${
                      changelogTab === "preview"
                        ? "bg-[var(--tb-soft)] text-[var(--tb-violet)] font-semibold"
                        : "text-[var(--tb-muted)] hover:text-[var(--tb-ink)]"
                    }`}
                  >
                    {submitCopy.changelogPreviewTab}
                  </button>
                </div>
              </div>
            </div>

            <p
              id="submit-changelog-hint"
              className="text-[11px] text-[var(--tb-muted)] leading-relaxed"
            >
              {submitCopy.changelogFieldHint}
            </p>

            {changelogPrefilledFromRelease && (
              <p className="text-[11px] font-medium text-[var(--tb-violet)]">
                {submitCopy.changelogPrefilledNotice}
              </p>
            )}

            {changelogTab === "edit" ? (
              <textarea
                id="submit-changelog-input"
                rows={5}
                disabled={disabled}
                value={changelogInput}
                onChange={(event) => onChangelogChange(event.target.value)}
                placeholder={submitCopy.changelogPlaceholder}
                aria-describedby={changelogDescribedBy}
                aria-invalid={changelogInvalid}
                className={`tb-focus-ring w-full rounded-xl border px-3 py-2 text-sm font-mono text-[var(--tb-ink)] disabled:opacity-60 disabled:cursor-not-allowed ${inputStateClassName(changelogInvalid)}`}
              />
            ) : changelogPreviewNodes ? (
              <div className="rounded-xl border border-[var(--tb-border)] bg-white p-4 text-[var(--tb-ink)] max-h-64 overflow-y-auto">
                {changelogPreviewNodes}
              </div>
            ) : (
              <p className="rounded-xl border border-[var(--tb-border)] bg-white p-4 text-xs text-[var(--tb-muted)]">
                {submitCopy.changelogEmptyPreview}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function countConfiguredOptionalOverrides(params: {
  slugOverride?: string;
  categoryOverride?: string;
  tagsInput?: string;
  homepageUrl?: string;
  supportUrl?: string;
  summaryOverrides?: Partial<Record<PublisherSummaryLocale, string>>;
  mediaManifest?: PluginMediaManifest | null;
  changelogInput?: string;
}): number {
  let count = 0;
  if (params.slugOverride?.trim()) count += 1;
  if (params.categoryOverride?.trim()) count += 1;
  if (params.tagsInput?.trim()) count += 1;
  if (params.homepageUrl?.trim()) count += 1;
  if (params.supportUrl?.trim()) count += 1;
  if (params.summaryOverrides) {
    for (const loc of PUBLISHER_SUMMARY_LOCALES) {
      if (params.summaryOverrides[loc]?.trim()) {
        count += 1;
      }
    }
  }
  if (params.mediaManifest?.cover) count += 1;
  if (Array.isArray(params.mediaManifest?.screenshots)) {
    count += params.mediaManifest.screenshots.length;
  }
  if (params.changelogInput?.trim()) count += 1;
  return count;
}

export function resolveOverrideFieldId(issuePath: string, errorCode?: string): string | null {
  if (issuePath === "overrides.slug") return "submit-slug-override";
  if (issuePath === "overrides.category") return "submit-category-override";
  if (issuePath === "overrides.tags" || issuePath.startsWith("overrides.tags[")) {
    return "submit-tags-override";
  }
  if (issuePath === "overrides.homepageUrl") return "submit-homepage-url";
  if (issuePath === "overrides.supportUrl") return "submit-support-url";
  if (issuePath === "overrides.summaryOverrides") return "submit-summary-override-en";
  if (issuePath.startsWith("overrides.summaryOverrides.")) {
    const rawLocale = issuePath.slice("overrides.summaryOverrides.".length).toLowerCase();
    if ((PUBLISHER_SUMMARY_LOCALES as readonly string[]).includes(rawLocale)) {
      return `submit-summary-override-${rawLocale}`;
    }
    return "submit-summary-override-en";
  }
  if (issuePath === "overrides.changelogs" || issuePath.startsWith("overrides.changelogs.")) {
    return "submit-changelog-input";
  }
  if (issuePath === "overrides") return "submit-slug-override";
  if (errorCode === "slug_collision") return "submit-slug-override";
  return null;
}

export function hasOverridePreflightIssue(
  preflightError: { code?: string; issues?: PreflightIssue[] } | null | undefined,
): boolean {
  if (!preflightError) return false;
  if (
    preflightError.code === "slug_collision" ||
    preflightError.code === "invalid_preview_overrides"
  ) {
    return true;
  }
  return Array.isArray(preflightError.issues)
    ? preflightError.issues.some(
        (issue) => issue.path === "overrides" || issue.path.startsWith("overrides."),
      )
    : false;
}

export function collectInvalidOverrideFieldIds(
  preflightError: { code?: string; issues?: PreflightIssue[] } | null | undefined,
): Set<string> {
  const ids = new Set<string>();
  if (!preflightError) return ids;
  if (preflightError.code === "slug_collision") {
    ids.add("submit-slug-override");
  }
  if (Array.isArray(preflightError.issues)) {
    for (const issue of preflightError.issues) {
      const targetId = resolveOverrideFieldId(issue.path, preflightError.code);
      if (targetId) {
        ids.add(targetId);
      }
    }
  }
  return ids;
}

export type PreflightErrorCategory = "overrides" | "descriptor" | "packaging";

export interface ClassifiedPreflightIssue {
  issue: PreflightIssue;
  category: PreflightErrorCategory;
  targetFieldId: string | null;
}

const DESCRIPTOR_ERROR_CODES = new Set([
  "missing_plugin_descriptor",
  "artifact_hash_conflict",
  "python_script_not_standalone_plugin",
]);

const PACKAGING_ERROR_CODES = new Set([
  "uncompiled_java_source",
  "unsupported_rar_archive",
  "unsupported_7z_archive",
  "unsupported_tar_gz_archive",
  "invalid_archive_format",
  "ambiguous_nested_jars",
  "package_too_large",
  "empty_package",
  "unsafe_entry_path",
  "artifact_size_invalid",
]);

export function classifyPreflightError(preflightError: {
  code?: string;
  message: string;
  issues: PreflightIssue[];
}): {
  primaryCategory: PreflightErrorCategory | null;
  categories: PreflightErrorCategory[];
  classifiedIssues: ClassifiedPreflightIssue[];
  showManifestExample: boolean;
  showPackagingHint: boolean;
  topLevelLocateFieldId: string | null;
} {
  const code = preflightError.code;
  const classifiedIssues: ClassifiedPreflightIssue[] = (preflightError.issues ?? []).map(
    (issue) => {
      if (issue.path === "overrides" || issue.path.startsWith("overrides.")) {
        return {
          issue,
          category: "overrides",
          targetFieldId: resolveOverrideFieldId(issue.path, code),
        };
      }
      if (
        issue.path === "descriptor" ||
        issue.path.startsWith("descriptor.") ||
        issue.path === "cubismVersions"
      ) {
        return {
          issue,
          category: "descriptor",
          targetFieldId: null,
        };
      }
      if (issue.path === "jar" || issue.path.startsWith("jar.")) {
        return {
          issue,
          category: "packaging",
          targetFieldId: null,
        };
      }
      if (code === "slug_collision" || code === "invalid_preview_overrides") {
        return {
          issue,
          category: "overrides",
          targetFieldId: resolveOverrideFieldId(issue.path, code),
        };
      }
      if (code && DESCRIPTOR_ERROR_CODES.has(code)) {
        return { issue, category: "descriptor", targetFieldId: null };
      }
      return { issue, category: "packaging", targetFieldId: null };
    },
  );

  const categorySet = new Set<PreflightErrorCategory>();
  if (code === "slug_collision" || code === "invalid_preview_overrides") {
    categorySet.add("overrides");
  } else if (code && DESCRIPTOR_ERROR_CODES.has(code)) {
    categorySet.add("descriptor");
  } else if (code && (PACKAGING_ERROR_CODES.has(code) || code.startsWith("unsupported_"))) {
    categorySet.add("packaging");
  }
  for (const item of classifiedIssues) {
    categorySet.add(item.category);
  }

  const orderedCategories: PreflightErrorCategory[] = (
    ["overrides", "descriptor", "packaging"] as const
  ).filter((cat) => categorySet.has(cat));

  const topLevelLocateFieldId =
    code === "slug_collision" &&
    !classifiedIssues.some((item) => item.targetFieldId === "submit-slug-override")
      ? "submit-slug-override"
      : null;

  return {
    primaryCategory: orderedCategories[0] ?? null,
    categories: orderedCategories,
    classifiedIssues,
    showManifestExample: categorySet.has("descriptor"),
    showPackagingHint: categorySet.has("packaging"),
    topLevelLocateFieldId,
  };
}

export function buildManifestRemediationSnippet(runtime: "java" | "python"): {
  filePath: string;
  json: string;
} {
  if (runtime === "python") {
    return {
      filePath: "plugin.json",
      json: JSON.stringify(
        {
          format: "turboism.plugin.meta",
          schemaVersion: 5,
          id: "com.example.my-python-plugin",
          name: "My Python Plugin",
          version: "1.0.0",
          description: "Concise summary of what this plugin does.",
          category: "workflow",
          language: "python",
          entry: "main.py",
          turboismApi: "[0.70.0,1.0.0)",
          authors: [{ name: "Your Name" }],
          license: "MIT",
          environment: { requiresCubism: false },
          permissions: [
            {
              id: "turboism.network.fetch",
              reason: "Explain why your plugin needs this permission.",
            },
          ],
        },
        null,
        2,
      ),
    };
  }
  return {
    filePath: "META-INF/turboism/plugin.json",
    json: JSON.stringify(
      {
        format: "turboism.plugin.meta",
        schemaVersion: 5,
        id: "com.example.my-plugin",
        name: "My Plugin",
        version: "1.0.0",
        description: "Concise summary of what this plugin does.",
        category: "workflow",
        turboismApi: "[0.70.0,1.0.0)",
        entrypoints: { main: "com.example.MyPlugin" },
        authors: [{ name: "Your Name" }],
        license: "MIT",
        permissions: [
          {
            id: "turboism.network.fetch",
            reason: "Explain why your plugin needs this permission.",
          },
        ],
      },
      null,
      2,
    ),
  };
}

const CAPABILITY_TO_PERMISSIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  process_execution: ["turboism.process.run"],
  network_io: ["turboism.network.fetch"],
  filesystem_io: ["turboism.file.read", "turboism.file.write"],
  native_or_unsafe: ["turboism.host.unsafe"],
  dynamic_loading_or_reflection: ["turboism.host.unsafe"],
});

export interface UndeclaredCapabilityItem {
  category: string;
  label: string;
  hint: string;
  permissionIds: readonly string[];
}

export function buildUndeclaredCapabilitiesRemediation(
  undeclaredCapabilities: readonly string[],
  isPython: boolean,
  submitCopy: SubmitWizardCopy,
): {
  manifestFilePath: string;
  items: UndeclaredCapabilityItem[];
  requiredPermissionIds: string[];
  snippetJson: string;
} {
  const manifestFilePath = isPython ? "plugin.json" : "META-INF/turboism/plugin.json";
  const uniqueCategories = [...new Set(undeclaredCapabilities)];
  const requiredPermissionSet = new Set<string>();

  const items: UndeclaredCapabilityItem[] = uniqueCategories.map((category) => {
    const permissionIds = CAPABILITY_TO_PERMISSIONS[category] ?? [];
    for (const permId of permissionIds) {
      requiredPermissionSet.add(permId);
    }
    return {
      category,
      label: submitCopy.capabilityCategoryLabels[category] ?? category,
      hint: submitCopy.capabilityCategoryHints[category] ?? "",
      permissionIds,
    };
  });

  const requiredPermissionIds = [...requiredPermissionSet];
  const permissionsArray = requiredPermissionIds.map((id) => ({
    id,
    reason:
      submitCopy.capabilityPermissionReasons[id] ??
      "Explain why your plugin requires this capability.",
  }));

  const snippetJson = JSON.stringify({ permissions: permissionsArray }, null, 2);

  return {
    manifestFilePath,
    items,
    requiredPermissionIds,
    snippetJson,
  };
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  if (typeof document !== "undefined") {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

export function PreflightErrorAlert({
  id,
  submitCopy,
  preflightError,
  detectedRuntime = "java",
  onLocateField,
}: {
  id?: string;
  submitCopy: SubmitWizardCopy;
  preflightError: { code?: string; message: string; issues: PreflightIssue[] };
  detectedRuntime?: "java" | "python";
  onLocateField?: (fieldId: string, issuePath: string) => void;
}) {
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const classified = useMemo(() => classifyPreflightError(preflightError), [preflightError]);
  const manifestSnippet = useMemo(
    () => buildManifestRemediationSnippet(detectedRuntime),
    [detectedRuntime],
  );

  const handleCopyManifestSnippet = async () => {
    const ok = await copyTextToClipboard(manifestSnippet.json);
    if (ok) {
      setCopiedSnippet(true);
      window.setTimeout(() => setCopiedSnippet(false), 2500);
    }
  };

  return (
    <StatusBanner tone="error" id={id} className="p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2 text-sm font-semibold text-rose-900">
          <ShieldAlert size={18} className="text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <span>
              {submitCopy.preflightIssuesTitle}: {preflightError.message}
            </span>
            {classified.categories.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {classified.categories.map((category) => (
                  <span
                    key={category}
                    className="inline-flex items-center rounded-full border border-rose-300 bg-white px-2.5 py-0.5 font-mono text-[11px] font-medium text-rose-800"
                  >
                    {submitCopy.preflightCategoryLabels[category]}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        {classified.topLevelLocateFieldId && onLocateField && (
          <button
            type="button"
            onClick={() =>
              onLocateField(classified.topLevelLocateFieldId!, preflightError.code ?? "overrides")
            }
            className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-rose-300 bg-white px-3 py-1 text-xs font-medium text-rose-900 hover:border-rose-500 hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
          >
            <Crosshair size={12} aria-hidden="true" />
            {submitCopy.preflightLocateFieldButton}
          </button>
        )}
      </div>

      {classified.classifiedIssues.length > 0 && (
        <ul className="ml-6 space-y-1.5 text-xs text-rose-900 list-disc">
          {classified.classifiedIssues.map(({ issue, targetFieldId }, idx) => (
            <li key={`${issue.path}-${idx}`} className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono break-all">
                  <span className="font-semibold">{issue.path}</span>: {issue.message}
                </span>
                {targetFieldId && onLocateField && (
                  <button
                    type="button"
                    onClick={() => onLocateField(targetFieldId, issue.path)}
                    className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-rose-300 bg-white px-2.5 py-0.5 text-[11px] font-medium text-rose-900 hover:border-rose-500 hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                  >
                    <Crosshair size={11} aria-hidden="true" />
                    {submitCopy.preflightLocateFieldButton}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {classified.showPackagingHint && (
        <p className="ml-6 text-xs text-rose-900 leading-relaxed">
          {submitCopy.preflightPackagingHint}
        </p>
      )}

      {classified.showManifestExample && (
        <div className="ml-0 md:ml-6 rounded-xl border border-rose-200 bg-white p-3.5 space-y-2.5 text-xs text-[var(--tb-ink)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <p className="font-semibold text-rose-950">
                {submitCopy.preflightManifestExampleTitle.replace(
                  "{file}",
                  manifestSnippet.filePath,
                )}
              </p>
              <p className="text-[11px] text-[var(--tb-muted)] leading-relaxed">
                {submitCopy.preflightManifestExampleHint.replace(
                  "{file}",
                  manifestSnippet.filePath,
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyManifestSnippet()}
              className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-1 text-[11px] font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer shrink-0"
            >
              {copiedSnippet ? (
                <Check size={12} className="text-emerald-600" aria-hidden="true" />
              ) : (
                <CopyIcon size={12} aria-hidden="true" />
              )}
              {submitCopy.copySnippetButton}
            </button>
          </div>
          <span className="sr-only" role="status" aria-live="polite">
            {copiedSnippet ? submitCopy.copiedSnippetStatus : ""}
          </span>
          <pre className="overflow-x-auto rounded-lg border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3 font-mono text-[11px] leading-relaxed text-[var(--tb-ink)]">
            <code>{manifestSnippet.json}</code>
          </pre>
        </div>
      )}
    </StatusBanner>
  );
}

export function Step2PreflightAndSubmit({
  preflightResult,
  coverMedia = null,
  activeReadmeLocale,
  onSelectReadmeLocale,
  acknowledged,
  onToggleAcknowledged,
  submittingPr,
  submitError,
  submitResult,
  slugOverride = "",
  onSlugChange,
  onRetryAfterSlugCollision,
  onBack,
  onSubmit,
  onReset,
  catalogLocale,
  authorProfile,
  onOpenAuthorProfile,
  step2HeadingRef,
  submitSuccessHeadingRef,
}: {
  preflightResult: PreflightSuccessResponse;
  coverMedia?: PluginMediaItem | null;
  activeReadmeLocale: string;
  onSelectReadmeLocale: (locale: string) => void;
  acknowledged: boolean;
  onToggleAcknowledged: (checked: boolean) => void;
  submittingPr: boolean;
  submitError: { code?: string; message: string } | null;
  submitResult: SubmitPrSuccessResponse | null;
  slugOverride?: string;
  onSlugChange?: (val: string) => void;
  onRetryAfterSlugCollision?: () => void;
  onBack: () => void;
  onSubmit: () => void;
  onReset: () => void;
  catalogLocale: string;
  authorProfile?: AuthorProfilePayload | null;
  onOpenAuthorProfile?: (trigger?: HTMLElement | null) => void;
  step2HeadingRef?: RefObject<HTMLHeadingElement | null>;
  submitSuccessHeadingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const { copy, language } = useLanguage();
  const submitCopy = getSubmitWizardCopy(language);
  const sharedCopy = getPublisherSharedCopy(language);
  const editAuthorStep2ButtonRef = useRef<HTMLButtonElement | null>(null);
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);
  const showCoverImage = Boolean(coverMedia?.url) && failedCoverUrl !== coverMedia?.url;
  const { manifest, preview, isFirstClaim } = preflightResult;
  const resolvedPublicAuthor =
    authorProfile?.nickname?.trim() || manifest.submitter.login.trim() || preview.card.author;
  const isDirectUpload = manifest.submitter.verificationReason === "direct_package_upload";
  const releaseSummary = useMemo(
    () => readManifestReleaseSummary(manifest.release),
    [manifest.release],
  );
  const localizedPreview = useMemo(
    () =>
      resolveLocalizedPlugin(
        {
          name: preview.card.name,
          summary: preview.card.summary,
          localizations: preview.localizations,
        },
        catalogLocale,
      ),
    [preview.card.name, preview.card.summary, preview.localizations, catalogLocale],
  );

  const readmeLocales = Object.keys(preview.readmesHtml);
  const activeHtml = preview.readmesHtml[activeReadmeLocale] ?? "";
  const changelogsHtml = preview.changelogsHtml ?? {};
  const changelogLocales = Object.keys(changelogsHtml);
  const defaultChangelogLocale = changelogLocales.includes(language)
    ? language
    : changelogLocales.includes("en")
      ? "en"
      : (changelogLocales[0] ?? "en");
  const [selectedChangelogLocale, setSelectedChangelogLocale] = useState<string>("");
  const activeChangelogLocale =
    selectedChangelogLocale && changelogsHtml[selectedChangelogLocale]
      ? selectedChangelogLocale
      : defaultChangelogLocale;
  const activeChangelogHtml = changelogsHtml[activeChangelogLocale] ?? "";
  const { bytecodeAudit: rawBytecodeAudit, packageNormalization } = preview;
  const bytecodeAudit = {
    status: rawBytecodeAudit?.status,
    scannedClassCount: rawBytecodeAudit?.scannedClassCount ?? 0,
    vendoredFileCount: rawBytecodeAudit?.vendoredFileCount,
    nativeExtensionFiles: Array.isArray(rawBytecodeAudit?.nativeExtensionFiles)
      ? rawBytecodeAudit.nativeExtensionFiles
      : [],
    riskLevel: rawBytecodeAudit?.riskLevel ?? "none",
    undeclaredCapabilities: rawBytecodeAudit?.undeclaredCapabilities ?? [],
    findings: rawBytecodeAudit?.findings ?? [],
  };
  const isPythonAst = bytecodeAudit.status === "python-ast";
  const isSkippedPython = bytecodeAudit.status === "skipped-python";
  const isPythonPackage =
    isPythonAst ||
    isSkippedPython ||
    packageNormalization?.mode === "passthrough-zip" ||
    packageNormalization?.mode === "repacked-zip";
  const [copiedCapabilitiesSnippet, setCopiedCapabilitiesSnippet] = useState(false);
  const undeclaredRemediation = useMemo(
    () =>
      bytecodeAudit.undeclaredCapabilities.length > 0
        ? buildUndeclaredCapabilitiesRemediation(
            bytecodeAudit.undeclaredCapabilities,
            isPythonPackage,
            submitCopy,
          )
        : null,
    [bytecodeAudit.undeclaredCapabilities, isPythonPackage, submitCopy],
  );
  const handleCopyCapabilitiesSnippet = async () => {
    if (!undeclaredRemediation) return;
    const ok = await copyTextToClipboard(undeclaredRemediation.snippetJson);
    if (ok) {
      setCopiedCapabilitiesSnippet(true);
      window.setTimeout(() => setCopiedCapabilitiesSnippet(false), 2500);
    }
  };
  const hasVendoredFiles =
    isPythonAst &&
    typeof bytecodeAudit.vendoredFileCount === "number" &&
    bytecodeAudit.vendoredFileCount > 0;
  const hasNativeExtensionFiles = bytecodeAudit.nativeExtensionFiles.length > 0;
  const preflightAutoMergeGate = useMemo(
    () => evaluateAutoMergeEligibility({ bytecodeAudit: rawBytecodeAudit }),
    [rawBytecodeAudit],
  );
  const requiresManualSecurityReview = !preflightAutoMergeGate.eligible;
  const manualReviewReasons =
    submitResult && !submitResult.simulated && Array.isArray(submitResult.pr.manualReviewReasons)
      ? submitResult.pr.manualReviewReasons
      : [];
  const isManualReviewPending =
    Boolean(submitResult && !submitResult.simulated) &&
    submitResult?.simulated === false &&
    (submitResult.pr.autoMerged === false || manualReviewReasons.length > 0);

  return (
    <div className="space-y-6">
      {!submitResult && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--tb-muted)] hover:text-[var(--tb-violet)] cursor-pointer"
        >
          <ArrowLeft size={15} />
          {submitCopy.backToStep1}
        </button>
      )}

      {submitResult ? (
        (() => {
          const bannerContent = (
            <>
              <div className="flex items-start gap-3">
                {isManualReviewPending ? (
                  <ShieldAlert
                    size={24}
                    className="text-amber-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : (
                  <CheckCircle2
                    size={24}
                    className="text-emerald-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                )}
                <div>
                  <h2
                    ref={submitSuccessHeadingRef}
                    tabIndex={-1}
                    className="tb-focus-ring text-xl font-bold text-[var(--tb-ink)]"
                  >
                    {isManualReviewPending
                      ? submitCopy.submitManualReviewTitle
                      : submitCopy.submitSuccessTitle}
                  </h2>
                  {isManualReviewPending && (
                    <p className="text-sm text-[var(--tb-ink)] mt-1">
                      {submitCopy.submitManualReviewBody}
                    </p>
                  )}
                  {!submitResult.simulated && (
                    <p className="text-sm text-[var(--tb-muted)] mt-1">
                      #{submitResult.pr.prNumber} ·{" "}
                      {submitCopy.submitActionLabels[submitResult.pr.action] ??
                        submitResult.pr.action}
                    </p>
                  )}
                  {isManualReviewPending && !submitResult.simulated && (
                    <p className="text-xs text-[var(--tb-muted)] mt-1">
                      {submitCopy.submitManualReviewNextStepsHint}
                    </p>
                  )}
                </div>
              </div>

              {isManualReviewPending && manualReviewReasons.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-2">
                  <p className="font-semibold">{submitCopy.manualReviewReasonsTitle}</p>
                  <ul className="list-disc pl-5 space-y-1 text-xs">
                    {manualReviewReasons.map((reason, index) => (
                      <li key={`${reason.code}-${index}`}>
                        <span className="font-medium">
                          {submitCopy.manualReviewReasonLabels[reason.code] ?? reason.message}
                        </span>
                        {Array.isArray(reason.details) && reason.details.length > 0 && (
                          <span className="font-mono ml-1.5 text-amber-900">
                            ({reason.details.join(", ")})
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {!submitResult.simulated ? (
                <div className="flex flex-wrap items-center gap-3">
                  <a
                    href={submitResult.pr.prUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-5 py-2.5 text-sm font-medium text-white hover:bg-[var(--tb-deep)] transition-colors"
                  >
                    <GitPullRequest size={16} />
                    {submitCopy.submitSuccessPrLink}
                    <ArrowUpRight size={15} />
                  </a>
                  <Link
                    href="/dashboard"
                    className="inline-flex items-center gap-2 rounded-full border border-[var(--tb-border)] bg-white px-5 py-2.5 text-sm font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors"
                  >
                    {submitCopy.goToDashboard}
                  </Link>
                  <button
                    type="button"
                    onClick={onReset}
                    className="text-sm text-[var(--tb-muted)] hover:text-[var(--tb-ink)] underline ml-2 cursor-pointer"
                  >
                    {submitCopy.submitAnother}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-1">
                    <p className="font-semibold">{submitCopy.simulatedPrBannerTitle}</p>
                    <p className="text-amber-900">{submitCopy.simulatedPrBannerBody}</p>
                  </div>

                  <dl className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-4 text-xs">
                    <div className="md:col-span-2">
                      <dt className="font-mono uppercase text-[var(--tb-muted)] mb-1">
                        {submitCopy.prTitleLabel}
                      </dt>
                      <dd className="font-semibold text-sm text-[var(--tb-ink)]">
                        {submitResult.mockSimulatedPr.title}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-mono uppercase text-[var(--tb-muted)] mb-1">
                        {submitCopy.prBranchLabel}
                      </dt>
                      <dd className="font-mono text-[var(--tb-ink)]">
                        {submitResult.mockSimulatedPr.branchName}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-mono uppercase text-[var(--tb-muted)] mb-1">
                        {submitCopy.prFileLabel}
                      </dt>
                      <dd className="font-mono text-[var(--tb-ink)]">
                        {submitResult.mockSimulatedPr.filePath}
                      </dd>
                    </div>
                    <div className="md:col-span-2">
                      <dt className="font-mono uppercase text-[var(--tb-muted)] mb-1">
                        {submitCopy.prBodyLabel}
                      </dt>
                      <dd>
                        <pre className="whitespace-pre-wrap rounded-lg border border-[var(--tb-border)] bg-white p-3 font-mono text-xs text-[var(--tb-ink)] max-h-80 overflow-y-auto">
                          {submitResult.mockSimulatedPr.body}
                        </pre>
                      </dd>
                    </div>
                  </dl>

                  <div className="flex flex-wrap items-center gap-3">
                    <Link
                      href="/dashboard"
                      className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-5 py-2.5 text-sm font-medium text-white hover:bg-[var(--tb-deep)] transition-colors"
                    >
                      {submitCopy.goToDashboard}
                    </Link>
                    <button
                      type="button"
                      onClick={onReset}
                      className="text-sm text-[var(--tb-muted)] hover:text-[var(--tb-ink)] underline cursor-pointer"
                    >
                      {submitCopy.submitAnother}
                    </button>
                  </div>
                </div>
              )}
            </>
          );

          return isManualReviewPending ? (
            <StatusBanner
              tone="warning"
              layout="custom"
              className="rounded-2xl border border-amber-300 bg-white p-6 md:p-8 shadow-sm space-y-6"
            >
              {bannerContent}
            </StatusBanner>
          ) : (
            <StatusBanner
              tone="success"
              layout="custom"
              className="rounded-2xl border border-emerald-300 bg-white p-6 md:p-8 shadow-sm space-y-6"
            >
              {bannerContent}
            </StatusBanner>
          );
        })()
      ) : (
        <>
          <div className="rounded-2xl border border-[var(--tb-border)] bg-white p-6 md:p-8 shadow-sm space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                ref={step2HeadingRef}
                tabIndex={-1}
                className="tb-focus-ring text-lg font-bold text-[var(--tb-ink)] flex items-center gap-2"
              >
                <ShieldCheck size={20} className="text-emerald-600" aria-hidden="true" />
                {submitCopy.l1ContractTitle}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {packageNormalization && (
                  <span className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 font-mono text-xs font-medium text-emerald-800">
                    {submitCopy.normalizationModeLabels[packageNormalization.mode] ??
                      packageNormalization.mode}
                  </span>
                )}
                <span className="rounded-full border border-[var(--tb-border)] bg-[var(--tb-soft)] px-3 py-1 font-mono text-xs font-semibold text-[var(--tb-violet)]">
                  {isFirstClaim ? submitCopy.firstClaimBadge : submitCopy.updateReleaseBadge}
                </span>
              </div>
            </div>

            <dl className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5">
                <dt className="text-xs font-mono uppercase text-[var(--tb-muted)] mb-1">
                  {sharedCopy.pluginIdLabel}
                </dt>
                <dd className="font-mono text-xs font-semibold text-[var(--tb-ink)]">
                  {preview.card.id}
                </dd>
              </div>

              <div className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5">
                <dt className="text-xs font-mono uppercase text-[var(--tb-muted)] mb-1">
                  {submitCopy.slugLabel}
                </dt>
                <dd className="font-mono text-xs font-semibold text-[var(--tb-ink)]">
                  /plugins
                  {resolvePluginPublicRoutePath(
                    { slug: preview.card.slug, trust: preview.card.trust },
                    manifest.submitter.login,
                  )}
                </dd>
              </div>

              <div className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5">
                <dt className="text-xs font-mono uppercase text-[var(--tb-muted)] mb-1">
                  {submitCopy.publicAuthorLabel}
                </dt>
                <dd className="text-xs font-semibold text-[var(--tb-ink)] flex flex-wrap items-center gap-2">
                  <span>{resolvedPublicAuthor}</span>
                  <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-800">
                    @{manifest.submitter.login}
                  </span>
                  {onOpenAuthorProfile && (
                    <button
                      ref={editAuthorStep2ButtonRef}
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => onOpenAuthorProfile(editAuthorStep2ButtonRef.current)}
                      className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
                    >
                      <Pencil size={11} aria-hidden="true" />
                      {sharedCopy.editAuthorProfileButton}
                    </button>
                  )}
                </dd>
              </div>

              <div className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5">
                <dt className="text-xs font-mono uppercase text-[var(--tb-muted)] mb-1">
                  {submitCopy.versionLabel}
                </dt>
                <dd className="font-mono text-xs text-[var(--tb-ink)]">
                  v{releaseSummary.version} ({releaseSummary.channel})
                </dd>
              </div>

              <div className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5">
                <dt className="text-xs font-mono uppercase text-[var(--tb-muted)] mb-1">
                  {submitCopy.projectUrlLabel}
                </dt>
                <dd className="font-mono text-xs text-[var(--tb-violet)] break-all">
                  <a
                    href={preview.card.repository}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:underline"
                  >
                    {preview.card.repository}
                  </a>
                </dd>
              </div>

              <div className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5">
                <dt className="text-xs font-mono uppercase text-[var(--tb-muted)] mb-1">
                  {copy.supportLabel}
                </dt>
                <dd className="font-mono text-xs text-[var(--tb-violet)] break-all">
                  <a
                    href={preview.card.support}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:underline"
                  >
                    {preview.card.support}
                  </a>
                </dd>
              </div>

              <div className="md:col-span-2 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5">
                <dt className="text-xs font-mono uppercase text-[var(--tb-muted)] mb-1">
                  {copy.turboismApiLabel} · {copy.cubismVersionsLabel}
                </dt>
                <dd className="font-mono text-xs text-[var(--tb-ink)]">
                  {releaseSummary.turboismApi} ·{" "}
                  {releaseSummary.requiresCubism && releaseSummary.cubismVersions.length > 0
                    ? releaseSummary.cubismVersions.join(", ")
                    : copy.cubismIndependent}
                </dd>
              </div>

              <div className="md:col-span-2 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5">
                <dt className="text-xs font-mono uppercase text-[var(--tb-muted)] mb-1">
                  {submitCopy.artifactSizeLabel} ({releaseSummary.artifact.fileName})
                </dt>
                <dd className="font-mono text-xs text-[var(--tb-ink)] break-all">
                  {formatByteSize(releaseSummary.artifact.size)} · SHA-256:{" "}
                  {releaseSummary.artifact.sha256}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-2xl border border-[var(--tb-border)] bg-white p-6 md:p-8 shadow-sm space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-bold text-[var(--tb-ink)]">
                {isPythonAst ? submitCopy.l2PythonAuditTitle : submitCopy.l2AuditTitle}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {!isSkippedPython && (
                  <>
                    <span className="rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-1 font-mono text-xs text-[var(--tb-ink)]">
                      {isPythonAst
                        ? submitCopy.scannedPythonFilesLabel
                        : submitCopy.scannedClassesLabel}
                      : {bytecodeAudit.scannedClassCount}
                    </span>
                    {hasVendoredFiles && (
                      <span className="rounded-full border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3 py-1 font-mono text-xs text-[var(--tb-ink)]">
                        {submitCopy.vendoredPythonFilesLabel}: {bytecodeAudit.vendoredFileCount}
                      </span>
                    )}
                    {hasNativeExtensionFiles && (
                      <span className="rounded-full border border-rose-300 bg-rose-50 px-3 py-1 font-mono text-xs font-semibold text-rose-800">
                        {submitCopy.nativeExtensionFilesLabel}:{" "}
                        {bytecodeAudit.nativeExtensionFiles.length}
                      </span>
                    )}
                    <span
                      className={`rounded-full border px-3 py-1 font-mono text-xs font-semibold ${riskBadgeClassName(bytecodeAudit.riskLevel)}`}
                    >
                      {submitCopy.riskLevelLabel}:{" "}
                      {submitCopy.riskLevelLabels[bytecodeAudit.riskLevel] ??
                        bytecodeAudit.riskLevel}
                    </span>
                  </>
                )}
              </div>
            </div>

            {(isPythonAst || isSkippedPython) && (
              <p className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-4 py-3 text-sm text-[var(--tb-ink)]">
                {submitCopy.pythonAuditNotice}
              </p>
            )}

            {requiresManualSecurityReview && (
              <div
                data-testid="preflight-manual-review-banner"
                className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <ShieldAlert
                    size={16}
                    className="text-amber-700 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-semibold">{submitCopy.preflightManualReviewBannerTitle}</p>
                    <p className="text-xs text-amber-900 leading-relaxed">
                      {submitCopy.preflightManualReviewBannerBody}
                    </p>
                  </div>
                </div>
                {preflightAutoMergeGate.manualReviewReasons.length > 0 && (
                  <ul className="list-disc pl-6 space-y-1 text-xs">
                    {preflightAutoMergeGate.manualReviewReasons.map((reason, index) => (
                      <li key={`${reason.code}-${index}`}>
                        <span className="font-medium">
                          {submitCopy.manualReviewReasonLabels[reason.code] ?? reason.message}
                        </span>
                        {Array.isArray(reason.details) && reason.details.length > 0 && (
                          <span className="font-mono ml-1.5 text-amber-900">
                            ({reason.details.join(", ")})
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {undeclaredRemediation && (
              <div
                data-testid="undeclared-capabilities-card"
                className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-3"
              >
                <div className="flex items-start gap-2">
                  <ShieldAlert
                    size={16}
                    className="text-amber-700 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-semibold">{submitCopy.undeclaredCapabilitiesWarning}</p>
                    <p className="text-xs text-amber-900 leading-relaxed">
                      {submitCopy.undeclaredCapabilitiesReviewHint}
                    </p>
                  </div>
                </div>

                <ul className="space-y-2 pl-0 md:pl-6">
                  {undeclaredRemediation.items.map((item) => (
                    <li
                      key={item.category}
                      className="rounded-lg border border-amber-200 bg-white/90 px-3 py-2 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-amber-950">{item.label}</span>
                          <code className="rounded bg-amber-100/80 px-1.5 py-0.5 font-mono text-[11px] text-amber-900">
                            {item.category}
                          </code>
                        </div>
                        {item.permissionIds.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[11px] text-amber-900">
                              {submitCopy.undeclaredCapabilitiesRequiredPermissionsLabel}:
                            </span>
                            {item.permissionIds.map((permId) => (
                              <code
                                key={permId}
                                className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-950"
                              >
                                {permId}
                              </code>
                            ))}
                          </div>
                        )}
                      </div>
                      {item.hint && (
                        <p className="text-[11px] text-[var(--tb-muted)] leading-relaxed">
                          {item.hint}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>

                {undeclaredRemediation.requiredPermissionIds.length > 0 && (
                  <div className="ml-0 md:ml-6 rounded-lg border border-amber-200 bg-white p-3 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <p className="font-semibold text-amber-950">
                          {submitCopy.undeclaredCapabilitiesSnippetTitle.replace(
                            "{file}",
                            undeclaredRemediation.manifestFilePath,
                          )}
                        </p>
                        <p className="text-[11px] text-[var(--tb-muted)]">
                          {submitCopy.undeclaredCapabilitiesManifestHint.replace(
                            "{file}",
                            undeclaredRemediation.manifestFilePath,
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyCapabilitiesSnippet()}
                        className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-[11px] font-medium text-amber-950 hover:border-amber-500 hover:bg-amber-100 transition-colors cursor-pointer shrink-0"
                      >
                        {copiedCapabilitiesSnippet ? (
                          <Check size={12} className="text-emerald-700" aria-hidden="true" />
                        ) : (
                          <CopyIcon size={12} aria-hidden="true" />
                        )}
                        {submitCopy.copySnippetButton}
                      </button>
                    </div>
                    <span className="sr-only" role="status" aria-live="polite">
                      {copiedCapabilitiesSnippet ? submitCopy.copiedSnippetStatus : ""}
                    </span>
                    <pre className="overflow-x-auto rounded-lg border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3 font-mono text-[11px] leading-relaxed text-[var(--tb-ink)]">
                      <code>{undeclaredRemediation.snippetJson}</code>
                    </pre>
                  </div>
                )}
              </div>
            )}

            {hasNativeExtensionFiles && (
              <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-950 space-y-2">
                <div className="flex items-start gap-2">
                  <ShieldAlert
                    size={16}
                    className="text-rose-700 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-semibold">{submitCopy.nativeExtensionFilesWarningTitle}</p>
                    <p className="text-xs text-rose-900">
                      {submitCopy.nativeExtensionFilesReviewHint}
                    </p>
                  </div>
                </div>
                <ul className="list-disc pl-6 space-y-1 font-mono text-xs text-rose-900">
                  {bytecodeAudit.nativeExtensionFiles.map((filePath) => (
                    <li key={filePath} className="break-all">
                      {filePath}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className={`grid grid-cols-1 gap-5 ${isSkippedPython ? "" : "md:grid-cols-2"}`}>
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-muted)]">
                    {submitCopy.declaredPermissionsTitle}
                  </h3>
                  {preview.permissions.length > 0 && (
                    <PermissionRiskSummaryStrip
                      summary={summarizePermissionRisks(preview.permissions)}
                      copy={copy}
                    />
                  )}
                </div>
                {preview.permissions.length === 0 ? (
                  <p className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-4 py-3 text-xs text-[var(--tb-muted)]">
                    {submitCopy.noPermissionsDeclared}
                  </p>
                ) : (
                  <PermissionTieredList permissions={preview.permissions} copy={copy} compact />
                )}
              </div>

              {!isSkippedPython && (
                <div className="space-y-2">
                  <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-muted)]">
                    {isPythonAst
                      ? submitCopy.pythonFindingsTitle
                      : submitCopy.bytecodeFindingsTitle}
                  </h3>
                  {bytecodeAudit.findings.length === 0 ? (
                    <p className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-4 py-3 text-xs text-[var(--tb-muted)]">
                      {isPythonAst
                        ? submitCopy.noPythonSensitiveCallsDetected
                        : submitCopy.noSensitiveCallsDetected}
                    </p>
                  ) : (
                    <ul className="space-y-2 max-h-64 overflow-y-auto pr-1">
                      {bytecodeAudit.findings.map((finding, index) => (
                        <li
                          key={`${finding.className}-${finding.symbol}-${index}`}
                          className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3.5 py-2.5 text-xs space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--tb-ink)]">
                              {submitCopy.capabilityCategoryLabels[finding.category] ??
                                finding.category}
                            </span>
                            <span
                              className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                                finding.declaredPermissionMatched
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-amber-100 text-amber-900"
                              }`}
                            >
                              {finding.declaredPermissionMatched
                                ? submitCopy.matchedPermissionLabel
                                : submitCopy.unmatchedCapabilityLabel}
                            </span>
                          </div>
                          <p className="font-mono text-[11px] text-[var(--tb-muted)] break-all">
                            {finding.className} → {finding.symbol}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--tb-border)] bg-white p-6 md:p-8 shadow-sm space-y-5">
            <h2 className="text-lg font-bold text-[var(--tb-ink)]">
              {submitCopy.previewSectionTitle}
            </h2>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="space-y-2">
                <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-muted)]">
                  {submitCopy.cardPreviewLabel}
                </h3>
                <article className="flex flex-col p-5 rounded-2xl border border-[var(--tb-border)] bg-[var(--tb-paper)]">
                  {showCoverImage && coverMedia && (
                    <div className="mb-4 block aspect-video w-full overflow-hidden rounded-xl border border-[var(--tb-border)] bg-white">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={coverMedia.url}
                        alt={coverMedia.altText || localizedPreview.name}
                        width={coverMedia.width || undefined}
                        height={coverMedia.height || undefined}
                        loading="lazy"
                        decoding="async"
                        onError={() => setFailedCoverUrl(coverMedia.url)}
                        className="h-full w-full object-cover"
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider ${trustBadgeClassName("reviewed-third-party")}`}
                    >
                      {copy.reviewed}
                    </span>
                    <span className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--tb-muted)]">
                      {copy.categoryNames[preview.card.category] ?? preview.card.category}
                    </span>
                  </div>
                  <h4 className="text-lg font-bold text-[var(--tb-ink)] mb-1">
                    {localizedPreview.name}
                  </h4>
                  <p className="text-xs font-medium text-[var(--tb-muted)] mb-2">
                    {copy.authorFilterLabel}:{" "}
                    <span className="text-[var(--tb-ink)]">{resolvedPublicAuthor}</span>
                  </p>
                  <p className="text-sm text-[var(--tb-muted)] leading-relaxed mb-4">
                    {localizedPreview.summary}
                  </p>
                  <div className="flex flex-wrap gap-1.5 mb-4">
                    {preview.card.tags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="px-2 py-0.5 rounded text-[11px] font-medium bg-[var(--tb-soft)] text-[var(--tb-ink)] border border-[var(--tb-border)]"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                  <div className="pt-3 border-t border-[var(--tb-border)] flex items-center justify-between text-xs font-mono text-[var(--tb-muted)]">
                    <span>v{preview.card.latestVersion}</span>
                    <span>{preview.card.license}</span>
                  </div>
                </article>
              </div>

              <div className="lg:col-span-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3
                    id="submit-readme-preview-heading"
                    className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-muted)]"
                  >
                    {submitCopy.readmePreviewLabel}
                  </h3>
                  {readmeLocales.length > 0 && (
                    <div
                      role="group"
                      aria-labelledby="submit-readme-preview-heading"
                      className="flex items-center gap-1"
                    >
                      {readmeLocales.map((loc) => (
                        <button
                          key={loc}
                          type="button"
                          aria-pressed={activeReadmeLocale === loc}
                          onClick={() => onSelectReadmeLocale(loc)}
                          className={`tb-focus-ring rounded-md border px-2.5 py-1 font-mono text-xs uppercase cursor-pointer ${
                            activeReadmeLocale === loc
                              ? "border-[var(--tb-violet)] bg-[var(--tb-soft)] text-[var(--tb-violet)] font-semibold"
                              : "border-[var(--tb-border)] bg-white text-[var(--tb-muted)]"
                          }`}
                        >
                          {loc}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {activeHtml ? (
                  <div
                    className="prose prose-sm max-w-none rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-5 text-[var(--tb-ink)] max-h-96 overflow-y-auto [&>h2]:text-xl [&>h2]:font-bold [&>h2]:mt-4 [&>h2]:mb-2 [&>h2]:scroll-mt-4 [&>h3]:text-lg [&>h3]:font-semibold [&>h3]:mt-4 [&>h3]:mb-1.5 [&>h3]:scroll-mt-4 [&>h4]:text-base [&>h4]:font-semibold [&>h4]:mt-3 [&>h4]:mb-1 [&>h4]:scroll-mt-4 [&>h5]:text-sm [&>h5]:font-semibold [&>h5]:mt-3 [&>h5]:mb-1 [&>h5]:scroll-mt-4 [&>h6]:text-xs [&>h6]:font-semibold [&>h6]:uppercase [&>h6]:tracking-wider [&>h6]:text-[var(--tb-muted)] [&>h6]:mt-3 [&>h6]:mb-1 [&>h6]:scroll-mt-4 [&>p]:my-2 [&>ul]:list-disc [&>ul]:pl-5 [&_table]:w-full [&_table]:my-0 [&_table]:border-collapse [&_table]:text-xs [&_th]:border-b [&_th]:border-r [&_th:last-child]:border-r-0 [&_th]:border-[var(--tb-border)] [&_th]:bg-[var(--tb-soft)] [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold [&_td]:border-b [&_td]:border-r [&_td:last-child]:border-r-0 [&_td]:border-[var(--tb-border)] [&_td]:px-3 [&_td]:py-2 [&_tbody_tr:last-child_td]:border-b-0 [&_code]:font-mono [&_code]:text-xs [&_pre]:bg-slate-900 [&_pre]:text-slate-100 [&_pre]:p-3 [&_pre]:rounded-lg [&_pre]:overflow-x-auto [&_pre]:focus-visible:outline-none [&_pre]:focus-visible:ring-2 [&_pre]:focus-visible:ring-[var(--tb-violet)] [&_pre]:focus-visible:ring-offset-2 [&_pre]:focus-visible:ring-offset-[var(--tb-paper)]"
                    dangerouslySetInnerHTML={{ __html: activeHtml }}
                  />
                ) : (
                  <p className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-5 text-sm text-[var(--tb-muted)]">
                    {submitCopy.noReadmeAvailable}
                  </p>
                )}

                <div className="pt-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3
                      id="submit-changelog-preview-heading"
                      className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-muted)]"
                    >
                      {submitCopy.changelogPreviewLabel}
                    </h3>
                    {changelogLocales.length > 1 && (
                      <div
                        role="group"
                        aria-labelledby="submit-changelog-preview-heading"
                        className="flex items-center gap-1"
                      >
                        {changelogLocales.map((loc) => (
                          <button
                            key={loc}
                            type="button"
                            aria-pressed={activeChangelogLocale === loc}
                            onClick={() => setSelectedChangelogLocale(loc)}
                            className={`tb-focus-ring rounded-md border px-2.5 py-1 font-mono text-xs uppercase cursor-pointer ${
                              activeChangelogLocale === loc
                                ? "border-[var(--tb-violet)] bg-[var(--tb-soft)] text-[var(--tb-violet)] font-semibold"
                                : "border-[var(--tb-border)] bg-white text-[var(--tb-muted)]"
                            }`}
                          >
                            {loc}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {activeChangelogHtml ? (
                    <div
                      className="prose prose-sm max-w-none rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-5 text-[var(--tb-ink)] max-h-64 overflow-y-auto [&>h2]:text-lg [&>h2]:font-bold [&>h2]:mt-3 [&>h2]:mb-1.5 [&>h3]:text-base [&>h3]:font-semibold [&>h3]:mt-3 [&>h3]:mb-1 [&>p]:my-2 [&>ul]:list-disc [&>ul]:pl-5 [&_code]:font-mono [&_code]:text-xs"
                      dangerouslySetInnerHTML={{ __html: activeChangelogHtml }}
                    />
                  ) : (
                    <p className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-4 text-xs text-[var(--tb-muted)]">
                      {submitCopy.noChangelogAvailable}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--tb-border)] bg-white p-6 md:p-8 shadow-sm space-y-5">
            <h2 className="text-base font-bold text-[var(--tb-ink)]">
              {submitCopy.acknowledgementTitle}
            </h2>

            <label className="flex items-start gap-3 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-4 cursor-pointer">
              <input
                type="checkbox"
                aria-required="true"
                aria-invalid={Boolean(submitError)}
                aria-describedby={submitError ? "submit-pr-error" : undefined}
                checked={acknowledged}
                onChange={(event) => onToggleAcknowledged(event.target.checked)}
                className="tb-focus-ring mt-1 h-4 w-4 accent-[var(--tb-violet)] shrink-0"
              />
              <span className="text-sm text-[var(--tb-ink)] leading-relaxed">
                {isDirectUpload
                  ? submitCopy.acknowledgementDirectUploadText
                  : submitCopy.acknowledgementText}
              </span>
            </label>

            {submitError && (
              <div className="space-y-3">
                <StatusBanner tone="error" id="submit-pr-error">
                  {submitError.message}
                </StatusBanner>

                {submitError.code === "slug_collision" &&
                  onSlugChange &&
                  onRetryAfterSlugCollision && (
                    <div className="rounded-xl border border-rose-200 bg-[var(--tb-paper)] p-4 space-y-3">
                      <p className="text-xs font-semibold text-[var(--tb-ink)]">
                        {submitCopy.slugCollisionRecoveryTitle}
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2.5 sm:items-start">
                        <div className="flex-1 space-y-1">
                          <label htmlFor="step2-slug-recovery-input" className="sr-only">
                            {submitCopy.slugOverrideLabel}
                          </label>
                          <input
                            id="step2-slug-recovery-input"
                            type="text"
                            maxLength={64}
                            value={slugOverride}
                            onChange={(event) => onSlugChange(event.target.value)}
                            placeholder={submitCopy.slugOverridePlaceholder}
                            aria-invalid="true"
                            aria-describedby="submit-pr-error step2-slug-recovery-hint"
                            className="tb-focus-ring tb-form-control w-full rounded-xl border bg-white px-3.5 py-2 text-sm font-mono text-[var(--tb-ink)] transition-colors"
                          />
                          <p
                            id="step2-slug-recovery-hint"
                            className="text-[11px] text-[var(--tb-muted)]"
                          >
                            {submitCopy.slugOverrideHint}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={onRetryAfterSlugCollision}
                          disabled={!acknowledged || submittingPr || !slugOverride.trim()}
                          className="inline-flex items-center justify-center gap-2 rounded-full bg-[var(--tb-violet)] px-5 py-2 text-xs font-medium text-white shadow-sm hover:bg-[var(--tb-deep)] disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          {submittingPr ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <RefreshCw size={14} />
                          )}
                          {submittingPr
                            ? submitCopy.slugCollisionRetrying
                            : submitCopy.slugCollisionRetryButton}
                        </button>
                      </div>
                    </div>
                  )}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onSubmit}
                disabled={!acknowledged || submittingPr}
                className="inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-6 py-3 text-sm font-medium text-white shadow-sm hover:bg-[var(--tb-deep)] disabled:opacity-50 cursor-pointer"
              >
                {submittingPr ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <GitPullRequest size={16} />
                )}
                {submittingPr
                  ? requiresManualSecurityReview
                    ? submitCopy.submittingManualReviewPr
                    : submitCopy.submittingPr
                  : requiresManualSecurityReview
                    ? submitCopy.submitManualReviewButton
                    : submitCopy.submitPrButton}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
