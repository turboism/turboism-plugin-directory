"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FolderGit2, LogIn, LogOut, PlusCircle, User, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import {
  AUTH_CHANGED_EVENT,
  type AuthSessionState,
  buildDiscordLoginHref,
  buildGitHubLoginHref,
  buildGoogleLoginHref,
  fetchAuthSession,
  isSafeAvatarUrl,
  logoutAuthSession,
} from "@/lib/auth/client";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Renders the global Directory Publisher Bar with a unified Sign-In button
 * that opens a provider selection modal (GitHub / Discord / Google).
 */
export function PublisherAuthBar() {
  const { copy } = useLanguage();
  const pathname = usePathname() || "/";
  const [session, setSession] = useState<AuthSessionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const modalTitleId = useId();
  const signInButtonRef = useRef<HTMLButtonElement | null>(null);
  const modalDialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const syncSession = (signal?: AbortSignal) => {
      void fetchAuthSession(signal)
        .then((nextSession) => {
          if (!signal?.aborted) {
            setSession(nextSession);
          }
        })
        .catch(() => {
          if (!signal?.aborted) {
            setSession(null);
          }
        })
        .finally(() => {
          if (!signal?.aborted) {
            setLoading(false);
          }
        });
    };

    syncSession(controller.signal);

    const handleRefresh = () => syncSession();
    window.addEventListener(AUTH_CHANGED_EVENT, handleRefresh);
    window.addEventListener("pageshow", handleRefresh);
    return () => {
      controller.abort();
      window.removeEventListener(AUTH_CHANGED_EVENT, handleRefresh);
      window.removeEventListener("pageshow", handleRefresh);
    };
  }, []);

  useEffect(() => {
    if (!modalOpen) return;

    const previousFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const container = modalDialogRef.current;
    if (closeButtonRef.current) {
      closeButtonRef.current.focus();
    } else if (container) {
      const firstFocusable = container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      firstFocusable?.focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setModalOpen(false);
        return;
      }
      if (event.key !== "Tab") return;

      const dialog = modalDialogRef.current;
      if (!dialog) return;

      const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => !el.hasAttribute("disabled") && el.tabIndex !== -1,
      );
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;

      if (event.shiftKey) {
        if (!active || active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      const restoreTarget =
        signInButtonRef.current && document.contains(signInButtonRef.current)
          ? signInButtonRef.current
          : previousFocused && document.contains(previousFocused)
            ? previousFocused
            : null;
      restoreTarget?.focus();
    };
  }, [modalOpen]);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logoutAuthSession();
      const nextSession = await fetchAuthSession().catch(() => null);
      setSession(nextSession);
    } finally {
      setSigningOut(false);
    }
  };

  const returnPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const githubHref = buildGitHubLoginHref(returnPath);
  const discordHref = buildDiscordLoginHref(returnPath);
  const googleHref = buildGoogleLoginHref(returnPath);
  const githubConfigured = Boolean(session?.capabilities.oauthConfigured);
  const discordConfigured = Boolean(session?.capabilities.discordOauthConfigured);
  const googleConfigured = Boolean(session?.capabilities.googleOauthConfigured);

  return (
    <div className="tb-page-tools" role="region" aria-label={copy.auth.submitPluginAction}>
      {loading ? (
        <div
          className="inline-flex min-h-[42px] min-w-[160px] items-center justify-center rounded-[5px] border border-[var(--tb-border)] bg-[var(--tb-soft)] px-3 text-xs text-[var(--tb-muted)]"
          aria-busy="true"
        >
          {copy.auth.loadingSession}
        </div>
      ) : session?.authenticated && session.user ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex min-h-[42px] items-center gap-2 rounded-[5px] border border-[var(--tb-border)] bg-white px-3 text-xs font-medium text-[var(--tb-ink)]">
            {isSafeAvatarUrl(session.user.avatarUrl) ? (
              <Image
                src={session.user.avatarUrl}
                alt={session.user.login}
                width={20}
                height={20}
                unoptimized
                className="h-5 w-5 rounded-full border border-[var(--tb-border)] object-cover"
              />
            ) : (
              <User size={14} className="text-[var(--tb-violet)]" />
            )}
            <span className="font-mono">@{session.user.login}</span>
          </span>

          <Link
            href="/dashboard"
            className={`tb-action ${pathname === "/dashboard" ? "bg-[var(--tb-soft)] border-[var(--tb-violet)] font-semibold" : ""}`}
          >
            <FolderGit2 size={14} />
            {copy.auth.mySubmissions}
          </Link>

          <Link
            href="/submit"
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-[5px] border border-[var(--tb-violet)] bg-[var(--tb-violet)] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--tb-deep)]"
          >
            <PlusCircle size={14} />
            {copy.auth.submitPluginAction}
          </Link>

          <button
            type="button"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
            className="tb-action disabled:opacity-60"
          >
            <LogOut size={14} />
            {signingOut ? copy.auth.signingOut : copy.auth.signOut}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/submit" className="tb-action">
            <PlusCircle size={14} />
            {copy.nominate}
          </Link>
          <button
            ref={signInButtonRef}
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-[5px] border border-[var(--tb-violet)] bg-[var(--tb-violet)] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--tb-deep)]"
          >
            <LogIn size={14} />
            {copy.auth.signInButton}
          </button>
        </div>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby={modalTitleId}
        >
          <div
            ref={modalDialogRef}
            className="w-full max-w-sm rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 id={modalTitleId} className="text-base font-semibold text-[var(--tb-ink)]">
                {copy.auth.signInModalTitle}
              </h2>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-md p-1 text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)]"
                aria-label={copy.auth.closeModal}
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex flex-col gap-2.5">
              {githubConfigured ? (
                <a
                  href={githubHref}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--tb-violet)] bg-[var(--tb-violet)] px-4 text-sm font-medium text-white transition-colors hover:bg-[var(--tb-deep)]"
                >
                  <LogIn size={15} />
                  {copy.auth.signInWithGitHub}
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex min-h-[44px] w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-[var(--tb-violet)] bg-[var(--tb-violet)] px-4 text-sm font-medium text-white opacity-50"
                >
                  <LogIn size={15} />
                  {copy.auth.signInWithGitHub}
                </button>
              )}
              {discordConfigured ? (
                <a
                  href={discordHref}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:bg-[var(--tb-soft)]"
                >
                  <LogIn size={15} />
                  {copy.auth.signInWithDiscord}
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex min-h-[44px] w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] opacity-50"
                >
                  <LogIn size={15} />
                  {copy.auth.signInWithDiscord}
                </button>
              )}
              {googleConfigured ? (
                <a
                  href={googleHref}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:bg-[var(--tb-soft)]"
                >
                  <LogIn size={15} />
                  {copy.auth.signInWithGoogle}
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex min-h-[44px] w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] opacity-50"
                >
                  <LogIn size={15} />
                  {copy.auth.signInWithGoogle}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
