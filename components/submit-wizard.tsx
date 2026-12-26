"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  FileArchive,
  FileCheck2,
  FolderOpen,
  GitBranch,
  GitPullRequest,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
import { createEmptyMediaManifest, type PluginMediaManifest } from "@/lib/media/media-manifest.mjs";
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
import { resolvePluginPublicRoutePath } from "@/lib/submissions/slug-namespace.mjs";
import {
  CHUNK_BYTE_SIZE,
  CHUNK_UPLOAD_CONCURRENCY,
  CHUNK_UPLOAD_THRESHOLD_BYTES,
  EMPTY_SUBMIT_OVERRIDES_DRAFT,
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

type SubmissionMode = "upload" | "github";

type SelectedUploadTarget =
  | {
      kind: "archive";
      file: File;
      displayName: string;
      totalBytes: number;
    }
  | {
      kind: "directory";
      folderName: string;
      entries: Array<{ file: File; relativePath: string }>;
      displayName: string;
      totalBytes: number;
    };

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

export interface UploadProgressState {
  phase: "packing" | "uploading" | "verifying";
  totalBytes: number;
  uploadedBytes: number;
  completedChunks: number;
  totalChunks: number;
  resumedChunks: number;
  retryingInfo?: {
    chunkNumber: number;
    attempt: number;
    maxRetries: number;
  } | null;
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

  const [mode, setMode] = useState<SubmissionMode>(initialMode);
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

  const [repos, setRepos] = useState<PublicRepositorySummary[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);

  const [repoInput, setRepoInput] = useState(repoQueryParam);
  const [releasesLoading, setReleasesLoading] = useState(false);
  const [releasesError, setReleasesError] = useState<{ code?: string; message: string } | null>(
    null,
  );
  const [releasesData, setReleasesData] = useState<ReleasesLookupResponse | null>(null);

  const [selectedTag, setSelectedTag] = useState("");
  const [selectedAssetName, setSelectedAssetName] = useState("");

  // Direct Upload state
  const [uploadTarget, setUploadTarget] = useState<SelectedUploadTarget | null>(null);
  const [stagedChunkedUpload, setStagedChunkedUpload] = useState<ChunkedUploadDescriptor | null>(
    null,
  );
  const [uploadProgressText, setUploadProgressText] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [uploadCancelledNotice, setUploadCancelledNotice] = useState(false);
  const [uploadStatusAnnouncement, setUploadStatusAnnouncement] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const archiveInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const preflightAbortRef = useRef<AbortController | null>(null);
  const preflightRunIdRef = useRef(0);
  const activeChunkFingerprintRef = useRef<ChunkSessionFingerprint | null>(null);

  // Shared optional overrides (persisted in catalog & local draft!)
  const [slugOverride, setSlugOverride] = useState(slugQueryParam);
  const [categoryOverride, setCategoryOverride] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [authorOverride, setAuthorOverride] = useState("");
  const [homepageUrl, setHomepageUrl] = useState("");
  const [supportUrl, setSupportUrl] = useState("");
  const [summaryOverrides, setSummaryOverrides] = useState<Record<PublisherSummaryLocale, string>>({
    en: "",
    zh: "",
    ja: "",
    ko: "",
  });
  const [draftRestored, setDraftRestored] = useState(false);
  const [draftClearedNotice, setDraftClearedNotice] = useState(false);
  const draftHydratedRef = useRef(false);
  const [mediaManifest, setMediaManifest] = useState<PluginMediaManifest>(
    createEmptyMediaManifest(),
  );
  const [changelogInput, setChangelogInput] = useState("");
  const [changelogPrefilledFromRelease, setChangelogPrefilledFromRelease] = useState(false);

  const [step, setStep] = useState<1 | 2>(1);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [preflightError, setPreflightError] = useState<{
    code?: string;
    message: string;
    issues: PreflightIssue[];
  } | null>(null);
  const [preflightResult, setPreflightResult] = useState<PreflightSuccessResponse | null>(null);

  const [activeReadmeLocale, setActiveReadmeLocale] = useState<string>("en");
  const [acknowledged, setAcknowledged] = useState(false);
  const [submittingPr, setSubmittingPr] = useState(false);
  const [submitError, setSubmitError] = useState<{ code?: string; message: string } | null>(null);
  const [submitResult, setSubmitResult] = useState<SubmitPrSuccessResponse | null>(null);

  const autoLoadedRepoRef = useRef<string>("");
  const step1ContainerRef = useRef<HTMLDivElement | null>(null);
  const step2HeadingRef = useRef<HTMLHeadingElement | null>(null);
  const submitSuccessHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const uploadTabRef = useRef<HTMLButtonElement | null>(null);
  const githubTabRef = useRef<HTMLButtonElement | null>(null);
  const prevStepRef = useRef<1 | 2>(1);
  const prevHasSubmitResultRef = useRef(false);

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
      if (!slugQueryParam && saved.slugOverride) {
        setSlugOverride(saved.slugOverride);
      }
      if (saved.categoryOverride) setCategoryOverride(saved.categoryOverride);
      if (saved.tagsInput) setTagsInput(saved.tagsInput);
      if (saved.authorOverride) setAuthorOverride(saved.authorOverride);
      if (saved.homepageUrl) setHomepageUrl(saved.homepageUrl);
      if (saved.supportUrl) setSupportUrl(saved.supportUrl);
      setSummaryOverrides(saved.summaryOverrides);
      setDraftRestored(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [slugQueryParam]);

  useEffect(() => {
    if (!draftHydratedRef.current) return;
    const timer = window.setTimeout(() => {
      saveSubmitOverridesDraft({
        slugOverride,
        categoryOverride,
        tagsInput,
        authorOverride,
        homepageUrl,
        supportUrl,
        summaryOverrides,
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    slugOverride,
    categoryOverride,
    tagsInput,
    authorOverride,
    homepageUrl,
    supportUrl,
    summaryOverrides,
  ]);

  const hasDraftContent = useMemo(
    () =>
      hasSubmitOverridesDraftContent({
        slugOverride,
        categoryOverride,
        tagsInput,
        authorOverride,
        homepageUrl,
        supportUrl,
        summaryOverrides,
      }),
    [
      slugOverride,
      categoryOverride,
      tagsInput,
      authorOverride,
      homepageUrl,
      supportUrl,
      summaryOverrides,
    ],
  );

  const handleClearDraft = useCallback(() => {
    clearSubmitOverridesDraft();
    setSlugOverride(EMPTY_SUBMIT_OVERRIDES_DRAFT.slugOverride);
    setCategoryOverride(EMPTY_SUBMIT_OVERRIDES_DRAFT.categoryOverride);
    setTagsInput(EMPTY_SUBMIT_OVERRIDES_DRAFT.tagsInput);
    setAuthorOverride(EMPTY_SUBMIT_OVERRIDES_DRAFT.authorOverride);
    setHomepageUrl(EMPTY_SUBMIT_OVERRIDES_DRAFT.homepageUrl);
    setSupportUrl(EMPTY_SUBMIT_OVERRIDES_DRAFT.supportUrl);
    setSummaryOverrides({ ...EMPTY_SUBMIT_OVERRIDES_DRAFT.summaryOverrides });
    setDraftRestored(false);
    setDraftClearedNotice(true);
    setUploadStatusAnnouncement(submitCopy.draftClearedNotice);
  }, [submitCopy.draftClearedNotice]);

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
    setMode(nextMode);
    setPreflightError(null);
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
    setReposLoading(true);
    setReposError(null);
    try {
      const response = await fetch(withBasePath("/api/submissions/repos"), {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        const errPayload = (await response.json().catch(() => ({}))) as SubmissionApiErrorPayload;
        setReposError(
          resolveSubmissionErrorMessage(
            submissionErrors,
            errPayload.error?.code,
            errPayload.error?.message,
          ),
        );
        return;
      }
      const data = (await response.json()) as { repositories?: PublicRepositorySummary[] };
      setRepos(Array.isArray(data.repositories) ? data.repositories : []);
    } catch {
      setReposError(submissionErrors.unknown);
    } finally {
      setReposLoading(false);
    }
  }, [submissionErrors]);

  const loadReleasesForRepo = useCallback(
    async (targetRepo: string) => {
      const trimmed = targetRepo.trim();
      if (!trimmed) return;
      setReleasesLoading(true);
      setReleasesError(null);
      setReleasesData(null);
      setPreflightError(null);
      setPreflightResult(null);
      setSubmitResult(null);
      setStep(1);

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
          setReleasesError({
            code,
            message: resolveSubmissionErrorMessage(
              submissionErrors,
              code,
              errPayload.error?.message,
            ),
          });
          return;
        }
        const data = (await response.json()) as ReleasesLookupResponse;
        setReleasesData(data);
        if (data.catalogedPlugin?.slug) {
          setSlugOverride(data.catalogedPlugin.slug);
        } else {
          setSlugOverride("");
        }
        const firstRelease = data.releases[0];
        if (firstRelease) {
          setSelectedTag(firstRelease.tagName);
          setSelectedAssetName(firstRelease.assets[0]?.name ?? "");
          const releaseBody = typeof firstRelease.body === "string" ? firstRelease.body : "";
          setChangelogInput(releaseBody);
          setChangelogPrefilledFromRelease(releaseBody.trim().length > 0);
        } else {
          setSelectedTag("");
          setSelectedAssetName("");
          setChangelogInput("");
          setChangelogPrefilledFromRelease(false);
        }
      } catch {
        setReleasesError({ message: submissionErrors.unknown });
      } finally {
        setReleasesLoading(false);
      }
    },
    [submissionErrors],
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
      setMode("github");
      setRepoInput(repoQueryParam);
      void loadReleasesForRepo(repoQueryParam);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [session?.authenticated, isGitHubAccount, repoQueryParam, loadReleasesForRepo]);

  const selectedRelease: EligibleRepositoryRelease | null = useMemo(
    () => releasesData?.releases.find((item) => item.tagName === selectedTag) ?? null,
    [releasesData, selectedTag],
  );

  const handleReleaseChange = (nextTag: string) => {
    setSelectedTag(nextTag);
    const matched = releasesData?.releases.find((item) => item.tagName === nextTag);
    setSelectedAssetName(matched?.assets[0]?.name ?? "");
    const releaseBody = typeof matched?.body === "string" ? matched.body : "";
    setChangelogInput(releaseBody);
    setChangelogPrefilledFromRelease(releaseBody.trim().length > 0);
    setPreflightError(null);
  };

  const handleArchiveFileSelected = (fileList: FileList | null) => {
    if (preflightLoading) return;
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    setStagedChunkedUpload(null);
    activeChunkFingerprintRef.current = null;
    setUploadCancelledNotice(false);
    setUploadTarget({
      kind: "archive",
      file,
      displayName: file.name,
      totalBytes: file.size,
    });
    setPreflightError(null);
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
    setStagedChunkedUpload(null);
    activeChunkFingerprintRef.current = null;
    setUploadCancelledNotice(false);
    setUploadTarget({
      kind: "directory",
      folderName,
      entries,
      displayName: `${folderName}/ (${entries.length})`,
      totalBytes,
    });
    setPreflightError(null);
  };

  const handleDropZoneDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (preflightLoading) return;
    setPreflightError(null);
    setUploadCancelledNotice(false);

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
          setStagedChunkedUpload(null);
          setUploadTarget({
            kind: "directory",
            folderName: entry.name,
            entries: dirEntries,
            displayName: `${entry.name}/ (${dirEntries.length})`,
            totalBytes,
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
      setStagedChunkedUpload(null);
      setUploadTarget({
        kind: "directory",
        folderName: "plugin",
        entries,
        displayName: `plugin/ (${entries.length})`,
        totalBytes,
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
      authorOverride: authorOverride.trim() || undefined,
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
      changelogs: trimmedChangelog.length > 0 ? { en: trimmedChangelog } : undefined,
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
        setUploadProgress({
          phase: "verifying",
          totalBytes: stagedChunkedUpload.totalSize,
          uploadedBytes: stagedChunkedUpload.totalSize,
          completedChunks: stagedChunkedUpload.receipts.length,
          totalChunks: stagedChunkedUpload.receipts.length,
          resumedChunks: stagedChunkedUpload.receipts.length,
          retryingInfo: null,
        });
        setUploadProgressText(submitCopy.verifyingChunksProgress);
        setUploadStatusAnnouncement(submitCopy.verifyingChunksProgress);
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
        setUploadProgressText(submitCopy.packingDirectoryProgress);
        setUploadProgress({
          phase: "packing",
          totalBytes: uploadTarget.totalBytes,
          uploadedBytes: 0,
          completedChunks: 0,
          totalChunks: 0,
          resumedChunks: 0,
          retryingInfo: null,
        });
        setUploadStatusAnnouncement(submitCopy.packingDirectoryProgress);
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
        setStagedChunkedUpload(null);
        activeChunkFingerprintRef.current = null;
        setUploadProgressText(submitCopy.runningPreflight);
        setUploadProgress({
          phase: "verifying",
          totalBytes: archiveBytes.byteLength,
          uploadedBytes: archiveBytes.byteLength,
          completedChunks: 1,
          totalChunks: 1,
          resumedChunks: 0,
          retryingInfo: null,
        });
        setUploadStatusAnnouncement(submitCopy.runningPreflight);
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
      setUploadProgressText(initialProgressLabel);
      setUploadProgress({
        phase: "uploading",
        totalBytes: archiveBytes.byteLength,
        uploadedBytes,
        completedChunks: resumedCount,
        totalChunks: slices.length,
        resumedChunks: resumedCount,
        retryingInfo: null,
      });
      setUploadStatusAnnouncement(
        resumedCount > 0
          ? submitCopy.uploadProgressResumedNotice.replace("{count}", String(resumedCount))
          : initialProgressLabel,
      );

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
          setUploadProgressText(
            submitCopy.uploadingChunksProgress
              .replace("{current}", String(completed))
              .replace("{total}", String(total)),
          );
          setUploadProgress((prev) => ({
            phase: "uploading",
            totalBytes: archiveBytes.byteLength,
            uploadedBytes: Math.min(archiveBytes.byteLength, uploadedBytes),
            completedChunks: completed,
            totalChunks: total,
            resumedChunks: prev?.resumedChunks ?? resumedCount,
            retryingInfo: null,
          }));
        },
        onChunkRetry: ({ chunkIndex, attempt, maxRetries }) => {
          setUploadProgress((prev) =>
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
          );
        },
      });

      const descriptor: ChunkedUploadDescriptor = {
        fileName: archiveFileName,
        totalSize: archiveBytes.byteLength,
        totalSha256,
        receipts,
      };
      setStagedChunkedUpload(descriptor);
      setUploadProgressText(submitCopy.verifyingChunksProgress);
      setUploadProgress({
        phase: "verifying",
        totalBytes: archiveBytes.byteLength,
        uploadedBytes: archiveBytes.byteLength,
        completedChunks: slices.length,
        totalChunks: slices.length,
        resumedChunks: resumedCount,
        retryingInfo: null,
      });
      setUploadStatusAnnouncement(submitCopy.verifyingChunksProgress);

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

    setUploadProgress({
      phase: "verifying",
      totalBytes: 0,
      uploadedBytes: 0,
      completedChunks: 0,
      totalChunks: 0,
      resumedChunks: 0,
      retryingInfo: null,
    });
    setUploadStatusAnnouncement(submitCopy.runningPreflight);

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

    setPreflightLoading(true);
    setUploadProgressText(null);
    setUploadProgress(null);
    setUploadCancelledNotice(false);
    setPreflightError(null);
    setSubmitError(null);
    setSubmitResult(null);
    setAcknowledged(false);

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
          setStagedChunkedUpload(null);
          if (prepared.chunkFingerprint) {
            clearChunkSession(prepared.chunkFingerprint);
          }
          if (!forceFreshChunkUpload && prepared.usedCachedReceipts && !controller.signal.aborted) {
            await runAttempt(true);
            return;
          }
        }
        setPreflightError({
          code: errObj?.code,
          message: resolveSubmissionErrorMessage(submissionErrors, errObj?.code, errObj?.message),
          issues: Array.isArray(errObj?.details?.issues) ? errObj.details.issues : [],
        });
        return;
      }

      setPreflightResult(payload);
      const availableLocales = Object.keys(payload.preview.readmesHtml);
      if (availableLocales.includes(language)) {
        setActiveReadmeLocale(language);
      } else if (availableLocales.includes("en")) {
        setActiveReadmeLocale("en");
      } else if (availableLocales[0]) {
        setActiveReadmeLocale(availableLocales[0]);
      }
      setStep(2);
    };

    try {
      await runAttempt(false);
    } catch (error) {
      if (preflightRunIdRef.current !== runId) {
        return;
      }
      if (isAbortError(error) || controller.signal.aborted) {
        setUploadCancelledNotice(true);
        setUploadStatusAnnouncement(submitCopy.uploadCancelledNotice);
        return;
      }
      const errWithCode = error as Error & { apiCode?: string };
      if (errWithCode?.message === "PACKAGE_TOO_LARGE") {
        setPreflightError({
          code: "package_too_large",
          message: resolveSubmissionErrorMessage(submissionErrors, "package_too_large"),
          issues: [],
        });
      } else if (errWithCode?.apiCode) {
        setPreflightError({
          code: errWithCode.apiCode,
          message: resolveSubmissionErrorMessage(
            submissionErrors,
            errWithCode.apiCode,
            errWithCode.message,
          ),
          issues: [],
        });
      } else {
        setPreflightError({ message: submissionErrors.unknown, issues: [] });
      }
    } finally {
      if (preflightRunIdRef.current === runId) {
        preflightAbortRef.current = null;
        setPreflightLoading(false);
        setUploadProgressText(null);
        setUploadProgress(null);
      }
    }
  };

  const clearPersistedStateAfterSubmitSuccess = () => {
    clearSubmitOverridesDraft();
    setDraftRestored(false);
    setDraftClearedNotice(false);
    if (activeChunkFingerprintRef.current) {
      clearChunkSession(activeChunkFingerprintRef.current);
      activeChunkFingerprintRef.current = null;
    }
  };

  const handleSubmitPr = async () => {
    if (!acknowledged || !preflightResult) return;

    setSubmittingPr(true);
    setSubmitError(null);

    try {
      const prepared = await prepareRequestInitForMode({ reuseStagedChunks: true });
      const response = await fetch(withBasePath("/api/submissions/submit"), prepared.init);
      const payload = (await response.json().catch(() => ({}))) as
        SubmitPrSuccessResponse | SubmissionApiErrorPayload;

      if (!response.ok || !("ok" in payload) || !payload.ok) {
        const errObj = "error" in payload ? payload.error : undefined;
        if (errObj?.code === "invalid_chunk_receipt") {
          setStagedChunkedUpload(null);
          if (prepared.chunkFingerprint) {
            clearChunkSession(prepared.chunkFingerprint);
          }
        }
        if (errObj?.code === "slug_collision" && !slugOverride.trim()) {
          setSlugOverride(preflightResult.preview.card.slug);
        }
        setSubmitError({
          code: errObj?.code,
          message: resolveSubmissionErrorMessage(submissionErrors, errObj?.code, errObj?.message),
        });
        return;
      }

      clearPersistedStateAfterSubmitSuccess();
      setSubmitResult(payload);
    } catch (error) {
      const errWithCode = error as Error & { apiCode?: string };
      if (errWithCode?.apiCode) {
        setSubmitError({
          code: errWithCode.apiCode,
          message: resolveSubmissionErrorMessage(
            submissionErrors,
            errWithCode.apiCode,
            errWithCode.message,
          ),
        });
      } else {
        setSubmitError({ message: submissionErrors.unknown });
      }
    } finally {
      setSubmittingPr(false);
      setUploadProgressText(null);
      setUploadProgress(null);
    }
  };

  const handleRetryAfterSlugCollision = async () => {
    if (!acknowledged || !preflightResult || !slugOverride.trim()) return;

    setSubmittingPr(true);
    setSubmitError(null);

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
          setStagedChunkedUpload(null);
          if (preflightPrepared.chunkFingerprint) {
            clearChunkSession(preflightPrepared.chunkFingerprint);
          }
        }
        setSubmitError({
          code: errObj?.code,
          message: resolveSubmissionErrorMessage(submissionErrors, errObj?.code, errObj?.message),
        });
        return;
      }

      setPreflightResult(preflightPayload);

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
          setStagedChunkedUpload(null);
          if (submitPrepared.chunkFingerprint) {
            clearChunkSession(submitPrepared.chunkFingerprint);
          }
        }
        setSubmitError({
          code: errObj?.code,
          message: resolveSubmissionErrorMessage(submissionErrors, errObj?.code, errObj?.message),
        });
        return;
      }

      clearPersistedStateAfterSubmitSuccess();
      setSubmitResult(submitPayload);
    } catch (error) {
      const errWithCode = error as Error & { apiCode?: string };
      if (errWithCode?.apiCode) {
        setSubmitError({
          code: errWithCode.apiCode,
          message: resolveSubmissionErrorMessage(
            submissionErrors,
            errWithCode.apiCode,
            errWithCode.message,
          ),
        });
      } else {
        setSubmitError({ message: submissionErrors.unknown });
      }
    } finally {
      setSubmittingPr(false);
      setUploadProgressText(null);
      setUploadProgress(null);
    }
  };

  const resetWizardForAnother = () => {
    setStep(1);
    setStagedChunkedUpload(null);
    activeChunkFingerprintRef.current = null;
    setUploadProgressText(null);
    setUploadProgress(null);
    setUploadCancelledNotice(false);
    setPreflightResult(null);
    setPreflightError(null);
    setSubmitResult(null);
    setSubmitError(null);
    setAcknowledged(false);
    setSlugOverride(EMPTY_SUBMIT_OVERRIDES_DRAFT.slugOverride);
    setCategoryOverride(EMPTY_SUBMIT_OVERRIDES_DRAFT.categoryOverride);
    setTagsInput(EMPTY_SUBMIT_OVERRIDES_DRAFT.tagsInput);
    setAuthorOverride(EMPTY_SUBMIT_OVERRIDES_DRAFT.authorOverride);
    setHomepageUrl(EMPTY_SUBMIT_OVERRIDES_DRAFT.homepageUrl);
    setSupportUrl(EMPTY_SUBMIT_OVERRIDES_DRAFT.supportUrl);
    setSummaryOverrides({ ...EMPTY_SUBMIT_OVERRIDES_DRAFT.summaryOverrides });
    setDraftRestored(false);
    setDraftClearedNotice(false);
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
                      setMode("upload");
                      setPreflightError(null);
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
                      setMode("github");
                      setPreflightError(null);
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
                    onSubmit={(event) => void handleRunPreflight(event)}
                    className="space-y-6 pt-2 border-t border-[var(--tb-border)]"
                  >
                    <div
                      aria-disabled={preflightLoading}
                      onDragOver={(event) => {
                        event.preventDefault();
                        if (preflightLoading) return;
                        setDragActive(true);
                      }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={(event) => {
                        event.preventDefault();
                        setDragActive(false);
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
                            setUploadTarget(null);
                            setStagedChunkedUpload(null);
                            activeChunkFingerprintRef.current = null;
                            setUploadCancelledNotice(false);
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
                      slugOverride={slugOverride}
                      onSlugChange={setSlugOverride}
                      slugError={preflightError?.code === "slug_collision"}
                      categoryOverride={categoryOverride}
                      onCategoryChange={setCategoryOverride}
                      tagsInput={tagsInput}
                      onTagsInputChange={setTagsInput}
                      authorOverride={authorOverride}
                      onAuthorChange={setAuthorOverride}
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
                      onChangelogChange={(val) => {
                        setChangelogInput(val);
                        setChangelogPrefilledFromRelease(false);
                      }}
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
                            setRepoInput(val);
                            void loadReleasesForRepo(val);
                          }}
                          disabled={reposLoading}
                          className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3.5 py-2.5 text-sm text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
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
                            onChange={(event) => setRepoInput(event.target.value)}
                            placeholder={submitCopy.manualRepoPlaceholder}
                            className="tb-focus-ring flex-1 min-w-0 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3.5 py-2.5 text-sm font-mono text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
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
                        <StatusBanner tone="info">
                          {submitCopy.existingPluginNotice
                            .replace("{pluginId}", releasesData.catalogedPlugin.pluginId)
                            .replace("{slug}", releasesData.catalogedPlugin.slug)}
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
                                className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3.5 py-2.5 text-sm font-mono text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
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
                                onChange={(event) => setSelectedAssetName(event.target.value)}
                                className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3.5 py-2.5 text-sm font-mono text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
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
                            slugOverride={slugOverride}
                            onSlugChange={setSlugOverride}
                            slugError={preflightError?.code === "slug_collision"}
                            existingCatalogSlug={releasesData?.catalogedPlugin?.slug}
                            categoryOverride={categoryOverride}
                            onCategoryChange={setCategoryOverride}
                            tagsInput={tagsInput}
                            onTagsInputChange={setTagsInput}
                            authorOverride={authorOverride}
                            onAuthorChange={setAuthorOverride}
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
                            onChangelogChange={(val) => {
                              setChangelogInput(val);
                              setChangelogPrefilledFromRelease(false);
                            }}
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
              activeReadmeLocale={activeReadmeLocale}
              onSelectReadmeLocale={setActiveReadmeLocale}
              acknowledged={acknowledged}
              onToggleAcknowledged={setAcknowledged}
              submittingPr={submittingPr}
              submitError={submitError}
              submitResult={submitResult}
              slugOverride={slugOverride}
              onSlugChange={setSlugOverride}
              onRetryAfterSlugCollision={() => void handleRetryAfterSlugCollision()}
              onBack={() => setStep(1)}
              onSubmit={() => void handleSubmitPr()}
              onReset={resetWizardForAnother}
              catalogLocale={catalogLocale}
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

function renderSimpleMarkdownPreview(markdown: string) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyBase: number) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`ul-${keyBase}`} className="list-disc pl-5 my-1.5 space-y-0.5 text-sm">
        {listItems.map((item, idx) => (
          <li key={idx}>{item}</li>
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
          {text}
        </p>,
      );
      return;
    }
    blocks.push(
      <p key={`p-${idx}`} className="text-sm text-[var(--tb-ink)] my-1.5 leading-relaxed">
        {trimmed}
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
  slugOverride,
  onSlugChange,
  slugError = false,
  existingCatalogSlug,
  categoryOverride,
  onCategoryChange,
  tagsInput,
  onTagsInputChange,
  authorOverride,
  onAuthorChange,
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
  changelogPrefilledFromRelease = false,
}: {
  categoryNames: Copy["categoryNames"];
  submitCopy: SubmitWizardCopy;
  sharedCopy: PublisherSharedCopy;
  showClassificationFields: boolean;
  slugOverride: string;
  onSlugChange: (val: string) => void;
  slugError?: boolean;
  existingCatalogSlug?: string;
  categoryOverride: string;
  onCategoryChange: (val: string) => void;
  tagsInput: string;
  onTagsInputChange: (val: string) => void;
  authorOverride: string;
  onAuthorChange: (val: string) => void;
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
  changelogPrefilledFromRelease?: boolean;
}) {
  const [changelogTab, setChangelogTab] = useState<"edit" | "preview">("edit");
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
  const slugDescribedBy = ["submit-slug-override-hint", slugError ? "submit-preflight-error" : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-muted)]">
          {submitCopy.optionalFieldsTitle}
        </h3>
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
      </div>

      {draftRestored && (
        <StatusBanner tone="info" className="text-xs">
          {submitCopy.draftRestoredNotice}
        </StatusBanner>
      )}

      {draftClearedNotice && !draftRestored && (
        <StatusBanner tone="info" className="text-xs">
          {submitCopy.draftClearedNotice}
        </StatusBanner>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label className="block space-y-1.5">
          <span
            className={`text-xs font-medium ${slugError ? "text-rose-800 font-semibold" : "text-[var(--tb-ink)]"}`}
          >
            {submitCopy.slugOverrideLabel}
          </span>
          <input
            id="submit-slug-override"
            type="text"
            maxLength={64}
            value={slugOverride}
            onChange={(event) => onSlugChange(event.target.value)}
            placeholder={submitCopy.slugOverridePlaceholder}
            aria-invalid={slugError}
            aria-describedby={slugDescribedBy}
            className={`tb-focus-ring w-full rounded-xl border px-3 py-2 text-sm font-mono text-[var(--tb-ink)] ${
              slugError
                ? "border-rose-400 bg-rose-50/40 ring-2 ring-rose-200 focus:border-rose-500"
                : "border-[var(--tb-border)] bg-white focus:border-[var(--tb-violet)]"
            }`}
          />
          <p
            id="submit-slug-override-hint"
            className={`text-[11px] leading-relaxed ${slugError ? "text-rose-700 font-medium" : "text-[var(--tb-muted)]"}`}
          >
            {existingCatalogSlug
              ? submitCopy.slugExistingLockedHint.replace("{slug}", existingCatalogSlug)
              : submitCopy.slugOverrideHint}
          </p>
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-[var(--tb-ink)]">
            {sharedCopy.authorOverrideLabel}
          </span>
          <input
            type="text"
            maxLength={120}
            value={authorOverride}
            onChange={(event) => onAuthorChange(event.target.value)}
            placeholder={sharedCopy.authorOverridePlaceholder}
            className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-white px-3 py-2 text-sm text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
          />
        </label>

        {showClassificationFields && (
          <>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--tb-ink)]">
                {sharedCopy.categorySelectLabel}
              </span>
              <select
                value={categoryOverride}
                onChange={(event) => onCategoryChange(event.target.value)}
                className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-white px-3 py-2 text-sm text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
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
              <span className="text-xs font-medium text-[var(--tb-ink)]">
                {sharedCopy.tagsInputLabel}
              </span>
              <input
                type="text"
                value={tagsInput}
                onChange={(event) => onTagsInputChange(event.target.value)}
                placeholder={sharedCopy.tagsInputPlaceholder}
                className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-white px-3 py-2 text-sm font-mono text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
              />
            </label>
          </>
        )}

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-[var(--tb-ink)]">
            {sharedCopy.homepageUrlLabel}
          </span>
          <input
            type="url"
            value={homepageUrl}
            onChange={(event) => onHomepageUrlChange(event.target.value)}
            placeholder={sharedCopy.homepageUrlPlaceholder}
            className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-white px-3 py-2 text-sm font-mono text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-[var(--tb-ink)]">
            {sharedCopy.supportUrlLabel}
          </span>
          <input
            type="url"
            value={supportUrl}
            onChange={(event) => onSupportUrlChange(event.target.value)}
            placeholder="https://..."
            className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-white px-3 py-2 text-sm font-mono text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
          />
        </label>
      </div>

      <fieldset className="border-0 p-0 m-0">
        <legend className="block text-xs font-medium text-[var(--tb-ink)] mb-2.5">
          {sharedCopy.summaryOverridesLabel}
        </legend>
        <div className="space-y-2.5">
          {PUBLISHER_SUMMARY_LOCALES.map((loc) => (
            <label key={loc} className="flex items-center gap-3">
              <span className="w-16 shrink-0 text-xs font-medium text-[var(--tb-ink)]">
                {sharedCopy.summaryLocaleLabels[loc]}
              </span>
              <input
                type="text"
                maxLength={500}
                value={summaryOverrides[loc]}
                onChange={(event) =>
                  onSummaryOverridesChange((prev) => ({
                    ...prev,
                    [loc]: event.target.value,
                  }))
                }
                placeholder={sharedCopy.summaryLocalePlaceholders[loc]}
                className="tb-focus-ring flex-1 rounded-xl border border-[var(--tb-border)] bg-white px-3 py-2 text-sm text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
              />
            </label>
          ))}
        </div>
      </fieldset>

      <PluginMediaManager value={mediaManifest} onChange={onMediaManifestChange} />
      {onChangelogChange && (
        <div className="space-y-2 pt-2 border-t border-[var(--tb-border)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="submit-changelog-input"
              className="text-xs font-medium text-[var(--tb-ink)]"
            >
              {submitCopy.changelogFieldLabel}
            </label>
            <div className="flex items-center gap-2">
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
              value={changelogInput}
              onChange={(event) => onChangelogChange(event.target.value)}
              placeholder={submitCopy.changelogPlaceholder}
              aria-describedby="submit-changelog-hint"
              aria-invalid={changelogBytes > 64 * 1024}
              className={`tb-focus-ring w-full rounded-xl border bg-white px-3 py-2 text-sm font-mono text-[var(--tb-ink)] ${
                changelogBytes > 64 * 1024
                  ? "border-rose-400 focus:border-rose-500"
                  : "border-[var(--tb-border)] focus:border-[var(--tb-violet)]"
              }`}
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
  );
}

function PreflightErrorAlert({
  id,
  submitCopy,
  preflightError,
}: {
  id?: string;
  submitCopy: SubmitWizardCopy;
  preflightError: { message: string; issues: PreflightIssue[] };
}) {
  return (
    <StatusBanner tone="error" id={id} className="p-4 space-y-2">
      <div className="flex items-start gap-2 text-sm font-semibold text-rose-900">
        <ShieldAlert size={18} className="text-rose-600 shrink-0 mt-0.5" />
        <span>
          {submitCopy.preflightIssuesTitle}: {preflightError.message}
        </span>
      </div>
      {preflightError.issues.length > 0 && (
        <ul className="ml-6 space-y-1 text-xs font-mono text-rose-800 list-disc">
          {preflightError.issues.map((issue, idx) => (
            <li key={`${issue.path}-${idx}`}>
              <span className="font-semibold">{issue.path}</span>: {issue.message}
            </li>
          ))}
        </ul>
      )}
    </StatusBanner>
  );
}

export function Step2PreflightAndSubmit({
  preflightResult,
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
  step2HeadingRef,
  submitSuccessHeadingRef,
}: {
  preflightResult: PreflightSuccessResponse;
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
  step2HeadingRef?: RefObject<HTMLHeadingElement | null>;
  submitSuccessHeadingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const { copy, language } = useLanguage();
  const submitCopy = getSubmitWizardCopy(language);
  const sharedCopy = getPublisherSharedCopy(language);
  const { manifest, preview, isFirstClaim } = preflightResult;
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
  const hasVendoredFiles =
    isPythonAst &&
    typeof bytecodeAudit.vendoredFileCount === "number" &&
    bytecodeAudit.vendoredFileCount > 0;
  const hasNativeExtensionFiles = bytecodeAudit.nativeExtensionFiles.length > 0;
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
                        submitResult.pr.action}{" "}
                      · <code className="font-mono text-xs">{submitResult.pr.filePath}</code>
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
                  <span>{preview.card.author}</span>
                  <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-800">
                    @{manifest.submitter.login}
                  </span>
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

            {bytecodeAudit.undeclaredCapabilities.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                <span className="font-semibold">{submitCopy.undeclaredCapabilitiesWarning} </span>
                <span className="font-mono text-xs">
                  {bytecodeAudit.undeclaredCapabilities.join(", ")}
                </span>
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
                            <span className="font-mono font-semibold text-[var(--tb-ink)]">
                              {finding.category}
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
                    <span className="text-[var(--tb-ink)]">{preview.card.author}</span>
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
                            className="tb-focus-ring w-full rounded-xl border border-rose-300 bg-white px-3.5 py-2 text-sm font-mono text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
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
                {submittingPr ? submitCopy.submittingPr : submitCopy.submitPrButton}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
