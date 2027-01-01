"use client";

import { useRouter } from "next/navigation";
import { Globe, Loader2, Mail, User, X } from "lucide-react";
import { type FormEvent, type RefObject, useEffect, useReducer, useRef, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusBanner } from "@/components/ui/status-banner";
import { withBasePath } from "@/lib/base-path.mjs";
import { getAuthorProfileCopy } from "@/lib/i18n/author-profile";
import {
  authorProfileModalReducer,
  createInitialAuthorProfileModalState,
  evaluateAuthorProfileCloseRequest,
  isAuthorProfileDirty,
  resolveProfileErrorMessage,
} from "@/lib/profile/author-profile-modal-state";
import {
  type AuthorProfilePayload,
  MAX_EMAIL_LENGTH,
  MAX_NICKNAME_LENGTH,
  MAX_WEBSITE_LENGTH,
} from "@/lib/profile/constants.mjs";

const PROFILE_API_PATH = "/api/profile";
const NICKNAME_HINT_ID = "author-profile-nickname-hint";
const FORM_ERROR_ID = "author-profile-form-error";

type ProfileErrorField = "nickname" | "website" | "email";

function resolveProfileErrorField(code: string | undefined): ProfileErrorField | null {
  if (code === "invalid_nickname") return "nickname";
  if (code === "invalid_website") return "website";
  if (code === "invalid_email") return "email";
  return null;
}

/**
 * Modal editor allowing signed-in authors to configure their public nickname,
 * personal website, and contact email.
 */
export function AuthorProfileModal({
  open,
  onOpenChange,
  userLogin,
  initialProfile,
  finalFocus,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userLogin: string;
  initialProfile?: AuthorProfilePayload | null;
  finalFocus?: boolean | RefObject<HTMLElement | null>;
  onSaved?: (profile: AuthorProfilePayload) => void;
}) {
  const { language } = useLanguage();
  const profileCopy = getAuthorProfileCopy(language);
  const router = useRouter();

  const [state, dispatch] = useReducer(authorProfileModalReducer, undefined, () =>
    createInitialAuthorProfileModalState(open, initialProfile),
  );
  const [prevOpen, setPrevOpen] = useState(open);

  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const keepEditingButtonRef = useRef<HTMLButtonElement | null>(null);
  const prevShowDiscardConfirmRef = useRef(false);
  const restoreCancelFocusRef = useRef(false);

  const nicknameInputRef = useRef<HTMLInputElement | null>(null);
  const websiteInputRef = useRef<HTMLInputElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      dispatch({ type: "OPEN", initialProfile });
    } else {
      dispatch({ type: "CLOSE" });
    }
  }

  const isLoading = state.status === "loading";
  const isLoadError = state.status === "load_error";
  const isSaving = state.status === "saving";
  const isEditable = state.status === "ready";
  const isDirty = isAuthorProfileDirty(state.fields, state.baselineProfile);
  const errorMessage = state.error
    ? resolveProfileErrorMessage(state.error.code, profileCopy, state.error.kind)
    : null;
  const errorField: ProfileErrorField | null =
    state.error?.kind === "save" ? resolveProfileErrorField(state.error.code) : null;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();

    void (async () => {
      try {
        const response = await fetch(withBasePath(PROFILE_API_PATH), {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          profile?: AuthorProfilePayload;
          error?: { code?: string; message?: string };
        };
        if (controller.signal.aborted) return;
        if (!response.ok || !payload.profile) {
          dispatch({ type: "LOAD_ERROR", code: payload.error?.code });
          return;
        }
        dispatch({ type: "LOAD_SUCCESS", profile: payload.profile });
      } catch {
        if (controller.signal.aborted) return;
        dispatch({ type: "LOAD_ERROR" });
      }
    })();

    return () => controller.abort();
  }, [open, state.retryCount]);

  useEffect(() => {
    const wasShowing = prevShowDiscardConfirmRef.current;
    prevShowDiscardConfirmRef.current = state.showDiscardConfirm;

    if (!open) {
      restoreCancelFocusRef.current = false;
      return;
    }

    if (!wasShowing && state.showDiscardConfirm) {
      restoreCancelFocusRef.current = false;
      keepEditingButtonRef.current?.focus();
    } else if (wasShowing && !state.showDiscardConfirm && restoreCancelFocusRef.current) {
      restoreCancelFocusRef.current = false;
      cancelButtonRef.current?.focus();
    }
  }, [open, state.showDiscardConfirm]);

  const closeAndReset = () => {
    restoreCancelFocusRef.current = false;
    dispatch({ type: "CLOSE" });
    onOpenChange(false);
  };

  const requestClose = () => {
    const decision = evaluateAuthorProfileCloseRequest(state);
    if (decision === "ignore") return;
    if (decision === "confirm_discard") {
      dispatch({ type: "SHOW_DISCARD_CONFIRM" });
      return;
    }
    closeAndReset();
  };

  useEffect(() => {
    if (!open || !isEditable || !errorField) return;
    const targetInput =
      errorField === "nickname"
        ? nicknameInputRef.current
        : errorField === "website"
          ? websiteInputRef.current
          : emailInputRef.current;
    targetInput?.focus();
  }, [open, isEditable, errorField]);

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      requestClose();
      return;
    }
    onOpenChange(true);
  };

  const handleRetryLoad = () => {
    dispatch({ type: "RETRY_LOAD" });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!isEditable) return;

    dispatch({ type: "SAVE_START" });
    try {
      const response = await fetch(withBasePath(PROFILE_API_PATH), {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nickname: state.fields.nickname,
          website: state.fields.website,
          email: state.fields.email,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        profile?: AuthorProfilePayload;
        error?: { code?: string; message?: string };
      };
      if (!response.ok || !payload.profile) {
        dispatch({ type: "SAVE_ERROR", code: payload.error?.code });
        return;
      }
      dispatch({ type: "SAVE_SUCCESS", profile: payload.profile });
      onSaved?.(payload.profile);
      router.refresh();
    } catch {
      dispatch({ type: "SAVE_ERROR" });
    }
  };

  const nicknameDescribedBy =
    errorField === "nickname" ? `${NICKNAME_HINT_ID} ${FORM_ERROR_ID}` : NICKNAME_HINT_ID;
  const websiteDescribedBy = errorField === "website" ? FORM_ERROR_ID : undefined;
  const emailDescribedBy = errorField === "email" ? FORM_ERROR_ID : undefined;

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        className="w-full max-w-md rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-xl"
        finalFocus={finalFocus}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <DialogTitle className="text-base font-semibold text-[var(--tb-ink)]">
              {profileCopy.modalTitle}
            </DialogTitle>
            <DialogDescription className="mt-1 text-xs leading-relaxed text-[var(--tb-muted)]">
              {profileCopy.modalDescription}
            </DialogDescription>
          </div>
          <DialogClose
            disabled={isSaving}
            className="rounded-md p-1 text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-violet)] disabled:opacity-50"
            aria-label={profileCopy.closeLabel}
          >
            <X size={16} aria-hidden="true" />
          </DialogClose>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label
              htmlFor="author-profile-nickname"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--tb-ink)]"
            >
              <User size={13} aria-hidden="true" className="text-[var(--tb-muted)]" />
              <span>{profileCopy.nicknameLabel}</span>
            </label>
            <input
              ref={nicknameInputRef}
              id="author-profile-nickname"
              type="text"
              autoComplete="nickname"
              maxLength={MAX_NICKNAME_LENGTH}
              value={state.fields.nickname}
              disabled={!isEditable}
              aria-invalid={errorField === "nickname" ? "true" : undefined}
              aria-describedby={nicknameDescribedBy}
              onChange={(e) =>
                dispatch({ type: "UPDATE_FIELD", field: "nickname", value: e.target.value })
              }
              placeholder={profileCopy.nicknamePlaceholder.replace("{login}", userLogin)}
              className="tb-focus-ring tb-form-control w-full rounded-xl border bg-[var(--tb-paper)] px-3.5 py-2 text-sm text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] transition-colors disabled:opacity-60"
            />
            <p id={NICKNAME_HINT_ID} className="mt-1 text-[11px] text-[var(--tb-muted)]">
              {profileCopy.nicknameHint}
            </p>
          </div>

          <div>
            <label
              htmlFor="author-profile-website"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--tb-ink)]"
            >
              <Globe size={13} aria-hidden="true" className="text-[var(--tb-muted)]" />
              <span>{profileCopy.websiteLabel}</span>
            </label>
            <input
              ref={websiteInputRef}
              id="author-profile-website"
              type="url"
              autoComplete="url"
              maxLength={MAX_WEBSITE_LENGTH}
              value={state.fields.website}
              disabled={!isEditable}
              aria-invalid={errorField === "website" ? "true" : undefined}
              aria-describedby={websiteDescribedBy}
              onChange={(e) =>
                dispatch({ type: "UPDATE_FIELD", field: "website", value: e.target.value })
              }
              placeholder={profileCopy.websitePlaceholder}
              className="tb-focus-ring tb-form-control w-full rounded-xl border bg-[var(--tb-paper)] px-3.5 py-2 text-sm text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] transition-colors disabled:opacity-60"
            />
          </div>

          <div>
            <label
              htmlFor="author-profile-email"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--tb-ink)]"
            >
              <Mail size={13} aria-hidden="true" className="text-[var(--tb-muted)]" />
              <span>{profileCopy.emailLabel}</span>
            </label>
            <input
              ref={emailInputRef}
              id="author-profile-email"
              type="email"
              autoComplete="email"
              maxLength={MAX_EMAIL_LENGTH}
              value={state.fields.email}
              disabled={!isEditable}
              aria-invalid={errorField === "email" ? "true" : undefined}
              aria-describedby={emailDescribedBy}
              onChange={(e) =>
                dispatch({ type: "UPDATE_FIELD", field: "email", value: e.target.value })
              }
              placeholder={profileCopy.emailPlaceholder}
              className="tb-focus-ring tb-form-control w-full rounded-xl border bg-[var(--tb-paper)] px-3.5 py-2 text-sm text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] transition-colors disabled:opacity-60"
            />
          </div>

          {errorMessage && (
            <StatusBanner
              id={FORM_ERROR_ID}
              tone="error"
              density="compact"
              actions={
                isLoadError ? (
                  <button
                    type="button"
                    onClick={handleRetryLoad}
                    className="tb-focus-ring rounded-full border border-rose-300 bg-white px-3 py-1 text-xs font-medium text-rose-900 hover:bg-rose-100 transition-colors cursor-pointer"
                  >
                    {profileCopy.retryAction}
                  </button>
                ) : undefined
              }
            >
              <span>{errorMessage}</span>
            </StatusBanner>
          )}
          {state.saved && (
            <StatusBanner tone="success" density="compact">
              <span>{profileCopy.savedNotice}</span>
            </StatusBanner>
          )}

          <DialogFooter className="pt-1">
            {state.showDiscardConfirm ? (
              <div
                role="region"
                aria-live="polite"
                className="flex w-full flex-col gap-2.5 rounded-xl border border-[var(--tb-violet)]/30 bg-[var(--tb-soft)] px-4 py-3"
              >
                <p className="text-xs font-medium text-[var(--tb-ink)]">
                  {profileCopy.discardConfirmPrompt}
                </p>
                <div className="flex shrink-0 items-center justify-end gap-2">
                  <button
                    ref={keepEditingButtonRef}
                    type="button"
                    onClick={() => {
                      restoreCancelFocusRef.current = true;
                      dispatch({ type: "DISMISS_DISCARD_CONFIRM" });
                    }}
                    className="tb-focus-ring inline-flex items-center justify-center rounded-full border border-[var(--tb-border)] bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
                  >
                    {profileCopy.discardConfirmKeepEditingButton}
                  </button>
                  <button
                    type="button"
                    onClick={closeAndReset}
                    className="tb-focus-ring inline-flex items-center justify-center rounded-full bg-[var(--tb-violet)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--tb-deep)] transition-colors cursor-pointer"
                  >
                    {profileCopy.discardConfirmDiscardButton}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  ref={cancelButtonRef}
                  type="button"
                  onClick={requestClose}
                  disabled={isSaving}
                  className="tb-focus-ring rounded-full border border-[var(--tb-border)] bg-white px-4 py-2 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-60"
                >
                  {profileCopy.cancelAction}
                </button>
                <button
                  type="submit"
                  disabled={!isEditable}
                  aria-busy={isLoading || isSaving || undefined}
                  data-dirty={isDirty ? "true" : "false"}
                  className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full bg-[var(--tb-violet)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--tb-deep)] transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {(isLoading || isSaving) && (
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                  )}
                  <span>{isSaving ? profileCopy.savingAction : profileCopy.saveAction}</span>
                </button>
              </div>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
