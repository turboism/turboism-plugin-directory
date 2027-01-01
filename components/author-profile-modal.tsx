"use client";

import { useRouter } from "next/navigation";
import { Globe, Loader2, Mail, User, X } from "lucide-react";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusBanner } from "@/components/ui/status-banner";
import { withBasePath } from "@/lib/base-path.mjs";
import { getAuthorProfileCopy } from "@/lib/i18n/author-profile";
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

function resolveProfileErrorMessage(
  code: string | undefined,
  fallbackMessage: string | undefined,
  copy: ReturnType<typeof getAuthorProfileCopy>,
): string {
  if (code === "invalid_nickname") return copy.invalidNicknameError;
  if (code === "invalid_website") return copy.invalidWebsiteError;
  if (code === "invalid_email") return copy.invalidEmailError;
  return fallbackMessage || copy.saveFailedError;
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

  const [nickname, setNickname] = useState(initialProfile?.nickname ?? "");
  const [website, setWebsite] = useState(initialProfile?.website ?? "");
  const [email, setEmail] = useState(initialProfile?.email ?? "");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<ProfileErrorField | null>(null);
  const [saved, setSaved] = useState(false);

  const nicknameInputRef = useRef<HTMLInputElement | null>(null);
  const websiteInputRef = useRef<HTMLInputElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const initialProfileRef = useRef<AuthorProfilePayload | null | undefined>(initialProfile);

  useEffect(() => {
    initialProfileRef.current = initialProfile;
  }, [initialProfile]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();

    void (async () => {
      setError(null);
      setErrorField(null);
      setSaved(false);
      setLoading(true);
      const snapshot = initialProfileRef.current;
      if (snapshot) {
        setNickname(snapshot.nickname);
        setWebsite(snapshot.website);
        setEmail(snapshot.email);
      }

      try {
        const response = await fetch(withBasePath(PROFILE_API_PATH), {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(profileCopy.loadFailedError);
        }
        const payload = (await response.json()) as { ok?: boolean; profile?: AuthorProfilePayload };
        if (!controller.signal.aborted && payload.profile) {
          setNickname(payload.profile.nickname);
          setWebsite(payload.profile.website);
          setEmail(payload.profile.email);
          setError(null);
          setErrorField(null);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : profileCopy.loadFailedError);
        setErrorField(null);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();

    return () => controller.abort();
  }, [open, profileCopy.loadFailedError]);

  useEffect(() => {
    if (!open || loading || saving || !errorField) return;
    const targetInput =
      errorField === "nickname"
        ? nicknameInputRef.current
        : errorField === "website"
          ? websiteInputRef.current
          : emailInputRef.current;
    targetInput?.focus();
  }, [open, loading, saving, errorField]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setErrorField(null);
    setSaved(false);
    setSaving(true);
    try {
      const response = await fetch(withBasePath(PROFILE_API_PATH), {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nickname, website, email }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        profile?: AuthorProfilePayload;
        error?: { code?: string; message?: string };
      };
      if (!response.ok || !payload.profile) {
        setErrorField(resolveProfileErrorField(payload.error?.code));
        setError(
          resolveProfileErrorMessage(payload.error?.code, payload.error?.message, profileCopy),
        );
        return;
      }
      setNickname(payload.profile.nickname);
      setWebsite(payload.profile.website);
      setEmail(payload.profile.email);
      setSaved(true);
      onSaved?.(payload.profile);
      router.refresh();
    } catch {
      setErrorField(null);
      setError(profileCopy.saveFailedError);
    } finally {
      setSaving(false);
    }
  };

  const nicknameDescribedBy =
    errorField === "nickname" ? `${NICKNAME_HINT_ID} ${FORM_ERROR_ID}` : NICKNAME_HINT_ID;
  const websiteDescribedBy = errorField === "website" ? FORM_ERROR_ID : undefined;
  const emailDescribedBy = errorField === "email" ? FORM_ERROR_ID : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
            className="rounded-md p-1 text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-violet)]"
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
              value={nickname}
              disabled={loading || saving}
              aria-invalid={errorField === "nickname" ? "true" : undefined}
              aria-describedby={nicknameDescribedBy}
              onChange={(e) => {
                setNickname(e.target.value);
                if (errorField === "nickname") setErrorField(null);
              }}
              placeholder={profileCopy.nicknamePlaceholder.replace("{login}", userLogin)}
              className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3.5 py-2 text-sm text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] disabled:opacity-60"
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
              value={website}
              disabled={loading || saving}
              aria-invalid={errorField === "website" ? "true" : undefined}
              aria-describedby={websiteDescribedBy}
              onChange={(e) => {
                setWebsite(e.target.value);
                if (errorField === "website") setErrorField(null);
              }}
              placeholder={profileCopy.websitePlaceholder}
              className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3.5 py-2 text-sm text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] disabled:opacity-60"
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
              value={email}
              disabled={loading || saving}
              aria-invalid={errorField === "email" ? "true" : undefined}
              aria-describedby={emailDescribedBy}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errorField === "email") setErrorField(null);
              }}
              placeholder={profileCopy.emailPlaceholder}
              className="tb-focus-ring w-full rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] px-3.5 py-2 text-sm text-[var(--tb-ink)] placeholder:text-[var(--tb-muted)] disabled:opacity-60"
            />
          </div>

          {error && (
            <StatusBanner id={FORM_ERROR_ID} tone="error" density="compact">
              <span>{error}</span>
            </StatusBanner>
          )}
          {saved && (
            <StatusBanner tone="success" density="compact">
              <span>{profileCopy.savedNotice}</span>
            </StatusBanner>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              disabled={saving}
              className="tb-focus-ring rounded-full border border-[var(--tb-border)] bg-white px-4 py-2 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-60"
            >
              {profileCopy.cancelAction}
            </button>
            <button
              type="submit"
              disabled={loading || saving}
              className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full bg-[var(--tb-violet)] px-5 py-2 text-xs font-semibold text-white hover:bg-[var(--tb-deep)] transition-colors cursor-pointer disabled:opacity-60"
            >
              {(loading || saving) && (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              )}
              <span>{saving ? profileCopy.savingAction : profileCopy.saveAction}</span>
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
