"use client";

import { Loader2, Pencil, User, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useAuthorProfile,
  type OpenAuthorProfileModalOptions,
} from "@/components/author-profile-provider";
import { useLanguage } from "@/components/language-provider";
import { getDashboardCopy, type MetadataEditorCopy } from "@/lib/i18n/publisher-dashboard";
import { getSubmissionErrors } from "@/lib/i18n/submission-errors";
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
import { PluginMediaManager } from "@/components/plugin-media-manager";
import {
  createEmptyMediaManifest,
  isMediaManifestEqual,
  type PluginMediaManifest,
} from "@/lib/media/media-manifest.mjs";
import {
  type AuthorCatalogedPlugin,
  type PluginMetadataUpdateResponse,
  type SubmissionApiErrorPayload,
  resolveSubmissionErrorMessage,
} from "@/lib/auth/client";
import { withBasePath } from "@/lib/base-path.mjs";
import { OFFICIAL_CATEGORIES } from "@/lib/catalog-v2/categories.mjs";
import type { AuthorProfilePayload } from "@/lib/profile/constants.mjs";
import {
  MAX_SUMMARY_CODE_POINTS,
  METADATA_SUMMARY_LOCALES,
  buildInitialMetadataFormValues,
  isMetadataFormDirty,
  parseNormalizedTags,
  validateMetadataEditorForm,
  type MetadataEditorFormValues,
  type MetadataSummaryLocale,
  type StructuredMetadataIssue,
} from "@/lib/submissions/metadata-form.mjs";

type MetadataFieldKey =
  | "category"
  | "tags"
  | "homepageUrl"
  | "supportUrl"
  | "summary.en"
  | "summary.zh"
  | "summary.ja"
  | "summary.ko";

const METADATA_FIELD_ORDER: readonly MetadataFieldKey[] = [
  "category",
  "tags",
  "homepageUrl",
  "supportUrl",
  "summary.en",
  "summary.zh",
  "summary.ja",
  "summary.ko",
];

function findFirstErrorField(
  fieldErrors: Partial<Record<MetadataFieldKey, string>>,
): MetadataFieldKey | null {
  for (const key of METADATA_FIELD_ORDER) {
    if (fieldErrors[key]) {
      return key;
    }
  }
  return null;
}

type ErrorState = {
  pluginId: string;
  bannerMessage: string | null;
  formMessages: string[];
  fieldErrors: Partial<Record<MetadataFieldKey, string>>;
};

export interface PluginMetadataEditorModalProps {
  plugin: AuthorCatalogedPlugin | null;
  authorProfile?: AuthorProfilePayload | null;
  userLogin?: string | null;
  isAuthorProfileModalOpen?: boolean;
  onOpenAuthorProfile?: (
    trigger?: HTMLElement | null,
    options?: OpenAuthorProfileModalOptions,
  ) => void;
  finalFocus?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onSaveStart?: () => void;
  onSaved: (pluginId: string, payload: PluginMetadataUpdateResponse) => void;
}

function resolveFieldKeyFromPath(path: string | undefined): MetadataFieldKey | "form" {
  if (!path) return "form";
  if (path === "category") return "category";
  if (path === "tags" || /^tags\[\d+\]$/.test(path)) return "tags";
  if (path === "homepageUrl") return "homepageUrl";
  if (path === "supportUrl") return "supportUrl";
  if (path === "summaryOverrides.en") return "summary.en";
  if (path === "summaryOverrides.zh" || path === "summaryOverrides.zh-Hans") return "summary.zh";
  if (path === "summaryOverrides.ja") return "summary.ja";
  if (path === "summaryOverrides.ko") return "summary.ko";
  return "form";
}

function interpolateTemplate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    const value = params[key];
    return value !== undefined ? String(value) : match;
  });
}

function localizeMetadataIssue(
  issue: StructuredMetadataIssue,
  editorCopy: MetadataEditorCopy,
): string {
  const code = issue.code;
  if (code && code in editorCopy.errors) {
    const template = editorCopy.errors[code as keyof MetadataEditorCopy["errors"]];
    return interpolateTemplate(template, issue.params);
  }
  return editorCopy.errors.generic;
}

function mapIssuesToLocalizedErrors(
  issues: StructuredMetadataIssue[],
  editorCopy: MetadataEditorCopy,
): {
  fieldErrors: Partial<Record<MetadataFieldKey, string>>;
  formMessages: string[];
} {
  const fieldErrors: Partial<Record<MetadataFieldKey, string>> = {};
  const formMessages: string[] = [];

  for (const issue of issues) {
    const localized = localizeMetadataIssue(issue, editorCopy);
    const fieldKey = resolveFieldKeyFromPath(issue.path);
    if (fieldKey === "form") {
      if (!formMessages.includes(localized)) {
        formMessages.push(localized);
      }
    } else if (!fieldErrors[fieldKey]) {
      fieldErrors[fieldKey] = localized;
    }
  }

  return { fieldErrors, formMessages };
}

function RequiredMarker({ label }: { label: string }) {
  return (
    <>
      <span
        className="ml-0.5 font-semibold text-[var(--tb-violet)]"
        aria-hidden="true"
        title={label}
      >
        *
      </span>
      <span className="sr-only"> ({label})</span>
    </>
  );
}

const BASE_INPUT_CLASS =
  "tb-focus-ring w-full rounded-xl border px-3 py-2 text-sm text-[var(--tb-ink)] transition-colors";
const VALID_INPUT_CLASS =
  "border-[var(--tb-border)] bg-[var(--tb-paper)] focus:border-[var(--tb-violet)]";
const INVALID_INPUT_CLASS = "border-rose-400 bg-rose-50/40 focus:border-rose-500";

export function PluginMetadataEditorModal({
  plugin,
  authorProfile: authorProfileProp,
  userLogin: userLoginProp,
  isAuthorProfileModalOpen: isAuthorProfileModalOpenProp,
  onOpenAuthorProfile: onOpenAuthorProfileProp,
  finalFocus,
  onClose,
  onSaveStart,
  onSaved,
}: PluginMetadataEditorModalProps) {
  const { copy, language } = useLanguage();
  const sharedAuthorProfile = useAuthorProfile();
  const authorProfile =
    authorProfileProp !== undefined ? authorProfileProp : sharedAuthorProfile.authorProfile;
  const userLogin = userLoginProp !== undefined ? userLoginProp : sharedAuthorProfile.userLogin;
  const authorProfileModalOpen =
    isAuthorProfileModalOpenProp !== undefined
      ? isAuthorProfileModalOpenProp
      : sharedAuthorProfile.isProfileModalOpen;
  const openAuthorProfile = onOpenAuthorProfileProp ?? sharedAuthorProfile.openAuthorProfileModal;
  const editorCopy = getDashboardCopy(language).metadataEditor;
  const dashboardCopy = getDashboardCopy(language);
  const submissionErrors = getSubmissionErrors(language);

  const initialValues = useMemo(() => buildInitialMetadataFormValues(plugin), [plugin]);
  const initialMedia = useMemo<PluginMediaManifest>(
    () => plugin?.media ?? createEmptyMediaManifest(),
    [plugin],
  );

  const [draft, setDraft] = useState<{
    pluginId: string;
    values: MetadataEditorFormValues;
  } | null>(null);
  const [mediaDraft, setMediaDraft] = useState<{
    pluginId: string;
    media: PluginMediaManifest;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [discardConfirmPluginId, setDiscardConfirmPluginId] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<ErrorState | null>(null);
  const [errorFocusRequest, setErrorFocusRequest] = useState<{
    seq: number;
    pluginId: string;
    firstErrorField: MetadataFieldKey | null;
  } | null>(null);

  const fieldRefs = useRef<
    Partial<Record<MetadataFieldKey, HTMLInputElement | HTMLSelectElement | null>>
  >({});
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const editAuthorButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreAuthorButtonFocusRef = useRef(false);
  const keepEditingButtonRef = useRef<HTMLButtonElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const prevShowDiscardConfirmRef = useRef(false);
  const restoreCancelFocusRef = useRef(false);

  const activePluginId = plugin?.pluginId ?? null;

  const values = plugin && draft?.pluginId === plugin.pluginId ? draft.values : initialValues;
  const media =
    plugin && mediaDraft?.pluginId === plugin.pluginId ? mediaDraft.media : initialMedia;

  const isTextDirty = useMemo(
    () => (plugin ? isMetadataFormDirty(initialValues, values) : false),
    [plugin, initialValues, values],
  );
  const isMediaDirty = useMemo(
    () => (plugin ? !isMediaManifestEqual(initialMedia, media) : false),
    [plugin, initialMedia, media],
  );
  const isDirty = isTextDirty || isMediaDirty;

  const showDiscardConfirm = Boolean(
    plugin && discardConfirmPluginId === plugin.pluginId && isDirty,
  );
  const activeError = plugin && errorState?.pluginId === plugin.pluginId ? errorState : null;
  const fieldErrors = activeError?.fieldErrors ?? {};

  const resetLocalState = useCallback(() => {
    setDraft(null);
    setMediaDraft(null);
    setDiscardConfirmPluginId(null);
    setErrorState(null);
    setErrorFocusRequest(null);
  }, []);

  useEffect(() => {
    if (!errorFocusRequest || !activePluginId || errorFocusRequest.pluginId !== activePluginId) {
      return;
    }
    const target =
      (errorFocusRequest.firstErrorField
        ? fieldRefs.current[errorFocusRequest.firstErrorField]
        : null) ?? errorBannerRef.current;
    target?.focus();
  }, [activePluginId, errorFocusRequest]);

  useEffect(() => {
    const wasShowing = prevShowDiscardConfirmRef.current;
    prevShowDiscardConfirmRef.current = showDiscardConfirm;

    if (!activePluginId) {
      restoreCancelFocusRef.current = false;
      return;
    }

    if (!wasShowing && showDiscardConfirm) {
      restoreCancelFocusRef.current = false;
      keepEditingButtonRef.current?.focus();
    } else if (wasShowing && !showDiscardConfirm && restoreCancelFocusRef.current) {
      restoreCancelFocusRef.current = false;
      cancelButtonRef.current?.focus();
    }
  }, [activePluginId, showDiscardConfirm]);

  const closeAndReset = useCallback(() => {
    resetLocalState();
    onClose();
  }, [onClose, resetLocalState]);

  const requestClose = useCallback(() => {
    if (saving) return;
    if (plugin && isDirty) {
      setDiscardConfirmPluginId(plugin.pluginId);
      return;
    }
    closeAndReset();
  }, [closeAndReset, isDirty, plugin, saving]);

  const clearFieldError = useCallback(
    (fieldKey: MetadataFieldKey) => {
      if (!plugin) return;
      setErrorState((prev) => {
        if (!prev || prev.pluginId !== plugin.pluginId) return prev;
        if (!prev.fieldErrors[fieldKey] && prev.formMessages.length === 0) return prev;
        const nextFieldErrors = { ...prev.fieldErrors };
        delete nextFieldErrors[fieldKey];
        const hasRemainingFieldErrors = Object.keys(nextFieldErrors).length > 0;
        if (!hasRemainingFieldErrors && prev.formMessages.length === 0) {
          return null;
        }
        return {
          ...prev,
          fieldErrors: nextFieldErrors,
        };
      });
    },
    [plugin],
  );

  const updateField = useCallback(
    <K extends keyof Omit<MetadataEditorFormValues, "summaries">>(
      field: K,
      value: MetadataEditorFormValues[K],
      errorKey: MetadataFieldKey,
    ) => {
      if (!plugin) return;
      setDraft((prev) => {
        const base = prev?.pluginId === plugin.pluginId ? prev.values : initialValues;
        return {
          pluginId: plugin.pluginId,
          values: {
            ...base,
            [field]: value,
          },
        };
      });
      clearFieldError(errorKey);
    },
    [clearFieldError, initialValues, plugin],
  );

  const updateSummary = useCallback(
    (locale: MetadataSummaryLocale, value: string) => {
      if (!plugin) return;
      setDraft((prev) => {
        const base = prev?.pluginId === plugin.pluginId ? prev.values : initialValues;
        return {
          pluginId: plugin.pluginId,
          values: {
            ...base,
            summaries: {
              ...base.summaries,
              [locale]: value,
            },
          },
        };
      });
      clearFieldError(`summary.${locale}`);
    },
    [clearFieldError, initialValues, plugin],
  );

  const updateMedia = useCallback(
    (nextMedia: PluginMediaManifest) => {
      if (!plugin) return;
      setMediaDraft({ pluginId: plugin.pluginId, media: nextMedia });
    },
    [plugin],
  );

  const handleSubmit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (!plugin || saving || !isDirty) return;

      if (isTextDirty) {
        const clientIssues = validateMetadataEditorForm(values);
        if (clientIssues.length > 0) {
          const mapped = mapIssuesToLocalizedErrors(clientIssues, editorCopy);
          setErrorState({
            pluginId: plugin.pluginId,
            bannerMessage: null,
            formMessages: mapped.formMessages,
            fieldErrors: mapped.fieldErrors,
          });
          setErrorFocusRequest((prev) => ({
            seq: (prev?.seq ?? 0) + 1,
            pluginId: plugin.pluginId,
            firstErrorField: findFirstErrorField(mapped.fieldErrors),
          }));
          return;
        }
      }

      setSaving(true);
      setErrorState(null);
      setDiscardConfirmPluginId(null);
      onSaveStart?.();

      const parsedTags = parseNormalizedTags(values.tagsInput);
      const requestBody: Record<string, unknown> = {
        pluginId: plugin.pluginId,
      };
      if (isTextDirty) {
        requestBody.category = values.category;
        requestBody.tags = parsedTags;
        requestBody.homepageUrl = values.homepageUrl.trim();
        requestBody.supportUrl = values.supportUrl.trim();
        requestBody.summaryOverrides = {
          en: values.summaries.en,
          zh: values.summaries.zh,
          ja: values.summaries.ja,
          ko: values.summaries.ko,
        };
      }
      if (isMediaDirty) {
        requestBody.media = {
          cover: media.cover
            ? { mediaId: media.cover.mediaId, altText: media.cover.altText }
            : null,
          screenshots: media.screenshots.map((shot) => ({
            mediaId: shot.mediaId,
            altText: shot.altText,
          })),
        };
      }

      try {
        const response = await fetch(withBasePath("/api/submissions/metadata"), {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
          const errPayload = (await response.json().catch(() => ({}))) as SubmissionApiErrorPayload;
          const issues = Array.isArray(errPayload.error?.details?.issues)
            ? errPayload.error.details.issues
            : [];
          const mapped = mapIssuesToLocalizedErrors(issues, editorCopy);
          setErrorState({
            pluginId: plugin.pluginId,
            bannerMessage: resolveSubmissionErrorMessage(
              submissionErrors,
              errPayload.error?.code,
              errPayload.error?.message,
            ),
            formMessages: mapped.formMessages,
            fieldErrors: mapped.fieldErrors,
          });
          setErrorFocusRequest((prev) => ({
            seq: (prev?.seq ?? 0) + 1,
            pluginId: plugin.pluginId,
            firstErrorField: findFirstErrorField(mapped.fieldErrors),
          }));
          return;
        }

        const payload = (await response.json()) as PluginMetadataUpdateResponse;
        resetLocalState();
        onSaved(plugin.pluginId, payload);
      } catch {
        setErrorState({
          pluginId: plugin.pluginId,
          bannerMessage: submissionErrors.unknown,
          formMessages: [],
          fieldErrors: {},
        });
        setErrorFocusRequest((prev) => ({
          seq: (prev?.seq ?? 0) + 1,
          pluginId: plugin.pluginId,
          firstErrorField: null,
        }));
      } finally {
        setSaving(false);
      }
    },
    [
      editorCopy,
      isDirty,
      isMediaDirty,
      isTextDirty,
      media,
      onSaveStart,
      onSaved,
      plugin,
      resetLocalState,
      saving,
      submissionErrors,
      values,
    ],
  );

  const trimmedNickname = authorProfile?.nickname?.trim() ?? "";
  const publicAuthorDisplay =
    trimmedNickname || (userLogin ? `@${userLogin}` : (plugin?.author ?? ""));
  const isLoginFallback = trimmedNickname.length === 0 && Boolean(userLogin);

  return (
    <Dialog
      open={plugin !== null && !authorProfileModalOpen}
      onOpenChange={(open) => {
        if (!open) {
          requestClose();
        }
      }}
    >
      <DialogContent
        className="sm:max-w-2xl max-h-[90vh] overflow-y-auto p-6"
        initialFocus={() => {
          if (restoreAuthorButtonFocusRef.current) {
            restoreAuthorButtonFocusRef.current = false;
            return editAuthorButtonRef.current;
          }
          return undefined;
        }}
        finalFocus={authorProfileModalOpen ? false : finalFocus}
      >
        <div className="flex items-start justify-between gap-4 mb-4">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-[var(--tb-ink)]">
              {dashboardCopy.editMetadataTitle}
              {plugin ? ` · ${plugin.name}` : ""}
            </DialogTitle>
            <DialogDescription className="text-xs text-[var(--tb-muted)]">
              {dashboardCopy.editMetadataSubtitle}
            </DialogDescription>
          </DialogHeader>
          <DialogClose
            aria-label={copy.auth.closeModal}
            disabled={saving}
            className="tb-focus-ring rounded-lg p-1.5 text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)] transition-colors cursor-pointer disabled:opacity-50"
          >
            <X size={16} aria-hidden="true" />
          </DialogClose>
        </div>

        <form noValidate onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
          {activeError && (activeError.bannerMessage || activeError.formMessages.length > 0) && (
            <StatusBanner
              ref={errorBannerRef}
              tabIndex={-1}
              tone="error"
              className="tb-focus-ring p-3.5 space-y-1.5 text-xs"
            >
              {activeError.bannerMessage && (
                <p className="font-semibold text-rose-900">{activeError.bannerMessage}</p>
              )}
              {activeError.formMessages.length > 0 && (
                <ul className="ml-4 list-disc space-y-0.5 text-rose-800">
                  {activeError.formMessages.map((msg, idx) => (
                    <li key={`${msg}-${idx}`}>{msg}</li>
                  ))}
                </ul>
              )}
            </StatusBanner>
          )}

          <div className="rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-medium text-[var(--tb-muted)]">
                  {editorCopy.publicAuthorLabel}
                </p>
                <p
                  data-testid="metadata-editor-public-author"
                  className={`flex items-center gap-1.5 text-sm font-semibold text-[var(--tb-ink)] break-words ${isLoginFallback ? "font-mono" : ""}`}
                >
                  <User size={14} aria-hidden="true" className="shrink-0 text-[var(--tb-violet)]" />
                  <span>{publicAuthorDisplay}</span>
                </p>
              </div>
              <button
                ref={editAuthorButtonRef}
                type="button"
                aria-haspopup="dialog"
                disabled={saving}
                onClick={() => {
                  restoreAuthorButtonFocusRef.current = true;
                  openAuthorProfile(editAuthorButtonRef.current, { deferFocusReturn: true });
                }}
                className="tb-focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Pencil size={12} aria-hidden="true" />
                {editorCopy.editAuthorProfileButton}
              </button>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-[var(--tb-muted)]">
              {editorCopy.publicAuthorHint}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5 md:col-span-2">
              <span className="text-xs font-medium text-[var(--tb-ink)]">
                {editorCopy.categoryLabel}
                <RequiredMarker label={editorCopy.requiredIndicator} />
              </span>
              <select
                ref={(el) => {
                  fieldRefs.current.category = el;
                }}
                required
                aria-required="true"
                aria-invalid={Boolean(fieldErrors.category)}
                aria-describedby={fieldErrors.category ? "metadata-error-category" : undefined}
                value={values.category}
                onChange={(event) => updateField("category", event.target.value, "category")}
                className={`${BASE_INPUT_CLASS} ${fieldErrors.category ? INVALID_INPUT_CLASS : VALID_INPUT_CLASS}`}
              >
                {(OFFICIAL_CATEGORIES as readonly string[]).includes(values.category) ? null : (
                  <option value={values.category} disabled>
                    {values.category || editorCopy.categoryPlaceholder}
                  </option>
                )}
                {OFFICIAL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {copy.categoryNames[cat] ?? cat}
                  </option>
                ))}
              </select>
              {fieldErrors.category && (
                <p id="metadata-error-category" role="alert" className="text-xs text-rose-700">
                  {fieldErrors.category}
                </p>
              )}
            </label>

            <label className="block space-y-1.5 md:col-span-2">
              <span className="text-xs font-medium text-[var(--tb-ink)]">
                {editorCopy.tagsLabel}
              </span>
              <input
                ref={(el) => {
                  fieldRefs.current.tags = el;
                }}
                type="text"
                aria-invalid={Boolean(fieldErrors.tags)}
                aria-describedby={fieldErrors.tags ? "metadata-error-tags" : undefined}
                value={values.tagsInput}
                onChange={(event) => updateField("tagsInput", event.target.value, "tags")}
                placeholder={editorCopy.tagsPlaceholder}
                className={`${BASE_INPUT_CLASS} font-mono ${fieldErrors.tags ? INVALID_INPUT_CLASS : VALID_INPUT_CLASS}`}
              />
              {fieldErrors.tags && (
                <p id="metadata-error-tags" role="alert" className="text-xs text-rose-700">
                  {fieldErrors.tags}
                </p>
              )}
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--tb-ink)]">
                {editorCopy.homepageUrlLabel}
                <RequiredMarker label={editorCopy.requiredIndicator} />
              </span>
              <input
                ref={(el) => {
                  fieldRefs.current.homepageUrl = el;
                }}
                type="url"
                required
                aria-required="true"
                aria-invalid={Boolean(fieldErrors.homepageUrl)}
                aria-describedby={
                  fieldErrors.homepageUrl ? "metadata-error-homepageUrl" : undefined
                }
                value={values.homepageUrl}
                onChange={(event) => updateField("homepageUrl", event.target.value, "homepageUrl")}
                placeholder={editorCopy.homepageUrlPlaceholder}
                className={`${BASE_INPUT_CLASS} font-mono ${fieldErrors.homepageUrl ? INVALID_INPUT_CLASS : VALID_INPUT_CLASS}`}
              />
              {fieldErrors.homepageUrl && (
                <p id="metadata-error-homepageUrl" role="alert" className="text-xs text-rose-700">
                  {fieldErrors.homepageUrl}
                </p>
              )}
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--tb-ink)]">
                {editorCopy.supportUrlLabel}
                <RequiredMarker label={editorCopy.requiredIndicator} />
              </span>
              <input
                ref={(el) => {
                  fieldRefs.current.supportUrl = el;
                }}
                type="url"
                required
                aria-required="true"
                aria-invalid={Boolean(fieldErrors.supportUrl)}
                aria-describedby={fieldErrors.supportUrl ? "metadata-error-supportUrl" : undefined}
                value={values.supportUrl}
                onChange={(event) => updateField("supportUrl", event.target.value, "supportUrl")}
                placeholder={editorCopy.supportUrlPlaceholder}
                className={`${BASE_INPUT_CLASS} font-mono ${fieldErrors.supportUrl ? INVALID_INPUT_CLASS : VALID_INPUT_CLASS}`}
              />
              {fieldErrors.supportUrl && (
                <p id="metadata-error-supportUrl" role="alert" className="text-xs text-rose-700">
                  {fieldErrors.supportUrl}
                </p>
              )}
            </label>
          </div>

          <fieldset className="border-0 p-0 m-0">
            <legend className="block text-xs font-medium text-[var(--tb-ink)] mb-2.5">
              {editorCopy.summariesLabel}
            </legend>
            <div className="space-y-2.5">
              {METADATA_SUMMARY_LOCALES.map((loc) => {
                const summaryErrorKey = `summary.${loc}` as const;
                const summaryError = fieldErrors[summaryErrorKey];
                const summaryErrorId = `metadata-error-summary-${loc}`;
                const isRequired = loc === "en";
                return (
                  <div key={loc} className="space-y-1">
                    <label className="flex items-center gap-3">
                      <span className="w-20 shrink-0 text-xs font-medium text-[var(--tb-ink)]">
                        {editorCopy.summaryLocaleLabels[loc]}
                        {isRequired && <RequiredMarker label={editorCopy.requiredIndicator} />}
                      </span>
                      <input
                        ref={(el) => {
                          fieldRefs.current[summaryErrorKey] = el;
                        }}
                        type="text"
                        required={isRequired}
                        aria-required={isRequired || undefined}
                        aria-invalid={Boolean(summaryError)}
                        aria-describedby={summaryError ? summaryErrorId : undefined}
                        maxLength={MAX_SUMMARY_CODE_POINTS}
                        value={values.summaries[loc]}
                        onChange={(event) => updateSummary(loc, event.target.value)}
                        placeholder={editorCopy.summaryLocalePlaceholders[loc]}
                        className={`flex-1 ${BASE_INPUT_CLASS} ${summaryError ? INVALID_INPUT_CLASS : VALID_INPUT_CLASS}`}
                      />
                    </label>
                    {summaryError && (
                      <p
                        id={summaryErrorId}
                        role="alert"
                        className="pl-[5.75rem] text-xs text-rose-700"
                      >
                        {summaryError}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </fieldset>

          <PluginMediaManager
            value={media}
            onChange={updateMedia}
            pluginId={plugin?.pluginId}
            disabled={saving}
          />

          <DialogFooter className="pt-4 border-t border-[var(--tb-border)]">
            {showDiscardConfirm ? (
              <div
                role="region"
                aria-live="polite"
                className="flex w-full flex-col gap-3 rounded-xl border border-[var(--tb-violet)]/30 bg-[var(--tb-soft)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-xs font-medium text-[var(--tb-ink)]">
                  {editorCopy.discardConfirmPrompt}
                </p>
                <div className="flex shrink-0 items-center justify-end gap-2">
                  <button
                    ref={keepEditingButtonRef}
                    type="button"
                    onClick={() => {
                      restoreCancelFocusRef.current = true;
                      setDiscardConfirmPluginId(null);
                    }}
                    className="tb-focus-ring inline-flex items-center justify-center rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
                  >
                    {editorCopy.discardConfirmKeepEditingButton}
                  </button>
                  <button
                    type="button"
                    onClick={closeAndReset}
                    className="tb-focus-ring inline-flex items-center justify-center rounded-full bg-[var(--tb-violet)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--tb-deep)] transition-colors cursor-pointer"
                  >
                    {editorCopy.discardConfirmDiscardButton}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <button
                  ref={cancelButtonRef}
                  type="button"
                  disabled={saving}
                  onClick={requestClose}
                  className="tb-focus-ring inline-flex items-center justify-center rounded-full border border-[var(--tb-border)] bg-white px-4 py-2 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {dashboardCopy.editMetadataCancelButton}
                </button>
                <button
                  type="submit"
                  disabled={!isDirty && !saving}
                  aria-disabled={saving || undefined}
                  aria-busy={saving || undefined}
                  className="tb-focus-ring inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--tb-violet)] px-5 py-2 text-xs font-medium text-white hover:bg-[var(--tb-deep)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:cursor-not-allowed"
                >
                  {saving && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
                  {saving
                    ? dashboardCopy.editMetadataSavingLabel
                    : dashboardCopy.editMetadataSaveButton}
                </button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
