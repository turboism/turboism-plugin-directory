// Centralized pure state machine for the /submit plugin submission wizard.
// Keeps text overrides, media manifest, changelog, upload target, chunk session,
// step transitions, and preflight/submit lifecycle under a single source of truth.

import { createEmptyMediaManifest, type PluginMediaManifest } from "../media/media-manifest.mjs";
import type {
  PreflightIssue,
  PreflightSuccessResponse,
  PublicRepositorySummary,
  PublisherSummaryLocale,
  ReleasesLookupResponse,
  SubmitPrSuccessResponse,
} from "../auth/client";
import type { ChunkedUploadDescriptor } from "./chunk-staging.d.mts";
import type { SubmitOverridesDraft } from "./client-chunk-packer";

export type SubmissionMode = "upload" | "github";

export type SelectedUploadTarget =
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

export interface PreflightErrorState {
  code?: string;
  message: string;
  issues: PreflightIssue[];
}

export interface SubmitApiErrorState {
  code?: string;
  message: string;
}

export interface SubmitWizardState {
  mode: SubmissionMode;
  step: 1 | 2;

  // GitHub Release import state
  repos: PublicRepositorySummary[];
  reposLoading: boolean;
  reposError: string | null;
  repoInput: string;
  releasesLoading: boolean;
  releasesError: SubmitApiErrorState | null;
  releasesData: ReleasesLookupResponse | null;
  selectedTag: string;
  selectedAssetName: string;

  // Direct package upload & chunk session state
  uploadTarget: SelectedUploadTarget | null;
  stagedChunkedUpload: ChunkedUploadDescriptor | null;
  uploadProgressText: string | null;
  uploadProgress: UploadProgressState | null;
  uploadCancelledNotice: boolean;
  uploadStatusAnnouncement: string;
  dragActive: boolean;

  // Shared draft overrides (single source of truth matching SubmitOverridesDraft)
  draft: SubmitOverridesDraft;
  draftRestored: boolean;
  draftClearedNotice: boolean;
  changelogPrefilledFromRelease: boolean;

  // Preflight & PR submission state
  preflightLoading: boolean;
  preflightError: PreflightErrorState | null;
  preflightResult: PreflightSuccessResponse | null;
  activeReadmeLocale: string;
  acknowledged: boolean;
  submittingPr: boolean;
  submitError: SubmitApiErrorState | null;
  submitResult: SubmitPrSuccessResponse | null;
}

export type SubmitWizardTextDraftField =
  | "slugOverride"
  | "categoryOverride"
  | "tagsInput"
  | "authorOverride"
  | "homepageUrl"
  | "supportUrl";

export type SubmitWizardAction =
  | {
      type: "HYDRATE_DRAFT";
      draft: SubmitOverridesDraft;
      preserveSlugOverride?: boolean;
    }
  | {
      type: "CLEAR_DRAFT";
      announcement?: string;
    }
  | {
      type: "RESET_FOR_ANOTHER";
    }
  | {
      type: "SET_UPLOAD_TARGET";
      target: SelectedUploadTarget | null;
    }
  | {
      type: "PREFLIGHT_START";
    }
  | {
      type: "PREFLIGHT_FINISH";
      result?: PreflightSuccessResponse;
      activeReadmeLocale?: string;
      error?: PreflightErrorState | null;
      cancelled?: boolean;
      announcement?: string;
    }
  | {
      type: "SET_MODE";
      mode: SubmissionMode;
      clearPreflightError?: boolean;
    }
  | {
      type: "SET_STEP";
      step: 1 | 2;
    }
  | {
      type: "SET_DRAG_ACTIVE";
      active: boolean;
    }
  | {
      type: "SET_STAGED_CHUNKED_UPLOAD";
      descriptor: ChunkedUploadDescriptor | null;
    }
  | {
      type: "SET_UPLOAD_PROGRESS";
      progress:
        | UploadProgressState
        | null
        | ((prev: UploadProgressState | null) => UploadProgressState | null);
      text?: string | null;
      announcement?: string;
    }
  | {
      type: "SET_UPLOAD_STATUS_ANNOUNCEMENT";
      announcement: string;
    }
  | {
      type: "SET_DRAFT_FIELD";
      field: SubmitWizardTextDraftField;
      value: string;
    }
  | {
      type: "SET_SUMMARY_OVERRIDES";
      updater:
        | Record<PublisherSummaryLocale, string>
        | ((
            prev: Record<PublisherSummaryLocale, string>,
          ) => Record<PublisherSummaryLocale, string>);
    }
  | {
      type: "SET_MEDIA_MANIFEST";
      mediaManifest: PluginMediaManifest;
    }
  | {
      type: "SET_CHANGELOG_INPUT";
      value: string;
    }
  | {
      type: "CLEAR_DRAFT_NOTICES";
    }
  | {
      type: "SET_REPOS_LOADING";
      loading: boolean;
      clearError?: boolean;
    }
  | {
      type: "SET_REPOS_SUCCESS";
      repos: PublicRepositorySummary[];
    }
  | {
      type: "SET_REPOS_ERROR";
      error: string | null;
    }
  | {
      type: "SET_REPO_INPUT";
      repoInput: string;
    }
  | {
      type: "LOAD_RELEASES_START";
    }
  | {
      type: "LOAD_RELEASES_SUCCESS";
      data: ReleasesLookupResponse;
    }
  | {
      type: "LOAD_RELEASES_ERROR";
      error: SubmitApiErrorState | null;
    }
  | {
      type: "SELECT_RELEASE";
      tagName: string;
    }
  | {
      type: "SET_SELECTED_ASSET_NAME";
      assetName: string;
    }
  | {
      type: "SET_PREFLIGHT_ERROR";
      error: PreflightErrorState | null;
    }
  | {
      type: "SET_PREFLIGHT_RESULT";
      result: PreflightSuccessResponse | null;
    }
  | {
      type: "SET_ACTIVE_README_LOCALE";
      locale: string;
    }
  | {
      type: "SET_ACKNOWLEDGED";
      acknowledged: boolean;
    }
  | {
      type: "SUBMIT_PR_START";
    }
  | {
      type: "SUBMIT_PR_SUCCESS";
      result: SubmitPrSuccessResponse;
    }
  | {
      type: "SUBMIT_PR_ERROR";
      error: SubmitApiErrorState | null;
      fallbackSlugOverride?: string;
    }
  | {
      type: "SUBMIT_PR_FINISH";
    };

function createEmptyDraftState(slugOverride = ""): SubmitOverridesDraft {
  return {
    slugOverride,
    categoryOverride: "",
    tagsInput: "",
    authorOverride: "",
    homepageUrl: "",
    supportUrl: "",
    summaryOverrides: {
      en: "",
      zh: "",
      ja: "",
      ko: "",
    },
    mediaManifest: createEmptyMediaManifest(),
    changelogInput: "",
  };
}

/**
 * Applies GitHub Release body auto-prefill to changelog state without silently
 * overwriting changelog text that the publisher manually wrote or restored from a draft.
 */
function resolveReleaseChangelogPrefill(
  currentChangelog: string,
  wasPrefilledFromRelease: boolean,
  releaseBody: string,
): { changelogInput: string; changelogPrefilledFromRelease: boolean } {
  const hasManualDraftChangelog = currentChangelog.trim().length > 0 && !wasPrefilledFromRelease;
  if (hasManualDraftChangelog) {
    return {
      changelogInput: currentChangelog,
      changelogPrefilledFromRelease: false,
    };
  }
  return {
    changelogInput: releaseBody,
    changelogPrefilledFromRelease: releaseBody.trim().length > 0,
  };
}

export function createInitialSubmitWizardState(options?: {
  initialMode?: SubmissionMode;
  initialRepoInput?: string;
  initialSlugOverride?: string;
}): SubmitWizardState {
  return {
    mode: options?.initialMode ?? "upload",
    step: 1,

    repos: [],
    reposLoading: false,
    reposError: null,
    repoInput: options?.initialRepoInput ?? "",
    releasesLoading: false,
    releasesError: null,
    releasesData: null,
    selectedTag: "",
    selectedAssetName: "",

    uploadTarget: null,
    stagedChunkedUpload: null,
    uploadProgressText: null,
    uploadProgress: null,
    uploadCancelledNotice: false,
    uploadStatusAnnouncement: "",
    dragActive: false,

    draft: createEmptyDraftState(options?.initialSlugOverride ?? ""),
    draftRestored: false,
    draftClearedNotice: false,
    changelogPrefilledFromRelease: false,

    preflightLoading: false,
    preflightError: null,
    preflightResult: null,
    activeReadmeLocale: "en",
    acknowledged: false,
    submittingPr: false,
    submitError: null,
    submitResult: null,
  };
}

export function submitWizardReducer(
  state: SubmitWizardState,
  action: SubmitWizardAction,
): SubmitWizardState {
  switch (action.type) {
    case "HYDRATE_DRAFT": {
      const nextSlug =
        action.preserveSlugOverride && state.draft.slugOverride.trim().length > 0
          ? state.draft.slugOverride
          : action.draft.slugOverride;
      const hydratedChangelog = action.draft.changelogInput;
      return {
        ...state,
        draft: {
          slugOverride: nextSlug,
          categoryOverride: action.draft.categoryOverride,
          tagsInput: action.draft.tagsInput,
          authorOverride: action.draft.authorOverride,
          homepageUrl: action.draft.homepageUrl,
          supportUrl: action.draft.supportUrl,
          summaryOverrides: { ...action.draft.summaryOverrides },
          mediaManifest: {
            cover: action.draft.mediaManifest.cover
              ? { ...action.draft.mediaManifest.cover }
              : null,
            screenshots: action.draft.mediaManifest.screenshots.map((shot) => ({ ...shot })),
          },
          changelogInput: hydratedChangelog,
        },
        draftRestored: true,
        draftClearedNotice: false,
        changelogPrefilledFromRelease:
          hydratedChangelog.trim().length > 0 ? false : state.changelogPrefilledFromRelease,
      };
    }

    case "CLEAR_DRAFT": {
      return {
        ...state,
        draft: createEmptyDraftState(),
        draftRestored: false,
        draftClearedNotice: true,
        changelogPrefilledFromRelease: false,
        uploadStatusAnnouncement:
          action.announcement !== undefined ? action.announcement : state.uploadStatusAnnouncement,
      };
    }

    case "RESET_FOR_ANOTHER": {
      return {
        ...state,
        step: 1,
        uploadTarget: null,
        stagedChunkedUpload: null,
        uploadProgressText: null,
        uploadProgress: null,
        uploadCancelledNotice: false,
        dragActive: false,
        preflightLoading: false,
        preflightResult: null,
        preflightError: null,
        submitResult: null,
        submitError: null,
        submittingPr: false,
        acknowledged: false,
        draft: createEmptyDraftState(),
        draftRestored: false,
        draftClearedNotice: false,
        changelogPrefilledFromRelease: false,
      };
    }

    case "SET_UPLOAD_TARGET": {
      return {
        ...state,
        uploadTarget: action.target,
        stagedChunkedUpload: null,
        uploadCancelledNotice: false,
        preflightError: null,
      };
    }

    case "PREFLIGHT_START": {
      return {
        ...state,
        preflightLoading: true,
        uploadProgressText: null,
        uploadProgress: null,
        uploadCancelledNotice: false,
        preflightError: null,
        submitError: null,
        submitResult: null,
        acknowledged: false,
      };
    }

    case "PREFLIGHT_FINISH": {
      const hasResult = Boolean(action.result);
      return {
        ...state,
        preflightLoading: false,
        uploadProgressText: null,
        uploadProgress: null,
        preflightResult: hasResult ? (action.result ?? null) : state.preflightResult,
        preflightError:
          action.error !== undefined ? action.error : hasResult ? null : state.preflightError,
        activeReadmeLocale: action.activeReadmeLocale ?? state.activeReadmeLocale,
        step: hasResult ? 2 : state.step,
        uploadCancelledNotice: action.cancelled ? true : state.uploadCancelledNotice,
        uploadStatusAnnouncement:
          action.announcement !== undefined ? action.announcement : state.uploadStatusAnnouncement,
      };
    }

    case "SET_MODE": {
      return {
        ...state,
        mode: action.mode,
        preflightError: action.clearPreflightError ? null : state.preflightError,
      };
    }

    case "SET_STEP": {
      return {
        ...state,
        step: action.step,
      };
    }

    case "SET_DRAG_ACTIVE": {
      return {
        ...state,
        dragActive: action.active,
      };
    }

    case "SET_STAGED_CHUNKED_UPLOAD": {
      return {
        ...state,
        stagedChunkedUpload: action.descriptor,
      };
    }

    case "SET_UPLOAD_PROGRESS": {
      const nextProgress =
        typeof action.progress === "function"
          ? action.progress(state.uploadProgress)
          : action.progress;
      return {
        ...state,
        uploadProgress: nextProgress,
        uploadProgressText: action.text !== undefined ? action.text : state.uploadProgressText,
        uploadStatusAnnouncement:
          action.announcement !== undefined ? action.announcement : state.uploadStatusAnnouncement,
      };
    }

    case "SET_UPLOAD_STATUS_ANNOUNCEMENT": {
      return {
        ...state,
        uploadStatusAnnouncement: action.announcement,
      };
    }

    case "SET_DRAFT_FIELD": {
      return {
        ...state,
        draft: {
          ...state.draft,
          [action.field]: action.value,
        },
      };
    }

    case "SET_SUMMARY_OVERRIDES": {
      const nextSummaries =
        typeof action.updater === "function"
          ? action.updater(state.draft.summaryOverrides)
          : action.updater;
      return {
        ...state,
        draft: {
          ...state.draft,
          summaryOverrides: nextSummaries,
        },
      };
    }

    case "SET_MEDIA_MANIFEST": {
      return {
        ...state,
        draft: {
          ...state.draft,
          mediaManifest: action.mediaManifest,
        },
      };
    }

    case "SET_CHANGELOG_INPUT": {
      return {
        ...state,
        draft: {
          ...state.draft,
          changelogInput: action.value,
        },
        changelogPrefilledFromRelease: false,
      };
    }

    case "CLEAR_DRAFT_NOTICES": {
      return {
        ...state,
        draftRestored: false,
        draftClearedNotice: false,
      };
    }

    case "SET_REPOS_LOADING": {
      return {
        ...state,
        reposLoading: action.loading,
        reposError: action.clearError ? null : state.reposError,
      };
    }

    case "SET_REPOS_SUCCESS": {
      return {
        ...state,
        repos: action.repos,
        reposLoading: false,
        reposError: null,
      };
    }

    case "SET_REPOS_ERROR": {
      return {
        ...state,
        reposLoading: false,
        reposError: action.error,
      };
    }

    case "SET_REPO_INPUT": {
      return {
        ...state,
        repoInput: action.repoInput,
      };
    }

    case "LOAD_RELEASES_START": {
      return {
        ...state,
        releasesLoading: true,
        releasesError: null,
        releasesData: null,
        preflightError: null,
        preflightResult: null,
        submitResult: null,
        step: 1,
      };
    }

    case "LOAD_RELEASES_SUCCESS": {
      const data = action.data;
      const firstRelease = data.releases[0];
      const nextSlug = data.catalogedPlugin?.slug ?? "";
      const releaseBody =
        firstRelease && typeof firstRelease.body === "string" ? firstRelease.body : "";
      const changelogUpdate = resolveReleaseChangelogPrefill(
        state.draft.changelogInput,
        state.changelogPrefilledFromRelease,
        releaseBody,
      );
      return {
        ...state,
        releasesLoading: false,
        releasesError: null,
        releasesData: data,
        selectedTag: firstRelease ? firstRelease.tagName : "",
        selectedAssetName: firstRelease ? (firstRelease.assets[0]?.name ?? "") : "",
        draft: {
          ...state.draft,
          slugOverride: nextSlug,
          changelogInput: changelogUpdate.changelogInput,
        },
        changelogPrefilledFromRelease: changelogUpdate.changelogPrefilledFromRelease,
      };
    }

    case "LOAD_RELEASES_ERROR": {
      return {
        ...state,
        releasesLoading: false,
        releasesError: action.error,
      };
    }

    case "SELECT_RELEASE": {
      const matched = state.releasesData?.releases.find((item) => item.tagName === action.tagName);
      const releaseBody = typeof matched?.body === "string" ? matched.body : "";
      const changelogUpdate = resolveReleaseChangelogPrefill(
        state.draft.changelogInput,
        state.changelogPrefilledFromRelease,
        releaseBody,
      );
      return {
        ...state,
        selectedTag: action.tagName,
        selectedAssetName: matched?.assets[0]?.name ?? "",
        draft: {
          ...state.draft,
          changelogInput: changelogUpdate.changelogInput,
        },
        changelogPrefilledFromRelease: changelogUpdate.changelogPrefilledFromRelease,
        preflightError: null,
      };
    }

    case "SET_SELECTED_ASSET_NAME": {
      return {
        ...state,
        selectedAssetName: action.assetName,
      };
    }

    case "SET_PREFLIGHT_ERROR": {
      return {
        ...state,
        preflightError: action.error,
      };
    }

    case "SET_PREFLIGHT_RESULT": {
      return {
        ...state,
        preflightResult: action.result,
      };
    }

    case "SET_ACTIVE_README_LOCALE": {
      return {
        ...state,
        activeReadmeLocale: action.locale,
      };
    }

    case "SET_ACKNOWLEDGED": {
      return {
        ...state,
        acknowledged: action.acknowledged,
      };
    }

    case "SUBMIT_PR_START": {
      return {
        ...state,
        submittingPr: true,
        submitError: null,
      };
    }

    case "SUBMIT_PR_SUCCESS": {
      return {
        ...state,
        submitResult: action.result,
        submitError: null,
        draftRestored: false,
        draftClearedNotice: false,
      };
    }

    case "SUBMIT_PR_ERROR": {
      const shouldPopulateSlug =
        Boolean(action.fallbackSlugOverride) && state.draft.slugOverride.trim().length === 0;
      return {
        ...state,
        submitError: action.error,
        draft: shouldPopulateSlug
          ? {
              ...state.draft,
              slugOverride: action.fallbackSlugOverride!,
            }
          : state.draft,
      };
    }

    case "SUBMIT_PR_FINISH": {
      return {
        ...state,
        submittingPr: false,
        uploadProgressText: null,
        uploadProgress: null,
      };
    }

    default:
      return state;
  }
}
