"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FolderGit2, LogIn, LogOut, PlusCircle, User, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DiscordIcon, GitHubIcon, GoogleIcon } from "@/components/auth-provider-icons";
import { useLanguage } from "@/components/language-provider";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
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
  const [signInReturnPath, setSignInReturnPath] = useState<string | null>(null);
  const signInButtonRef = useRef<HTMLButtonElement | null>(null);
  const nominateButtonRef = useRef<HTMLButtonElement | null>(null);
  const finalFocusRef = useRef<HTMLButtonElement | null>(null);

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
  const modalReturnPath = signInReturnPath ?? returnPath;
  const githubHref = buildGitHubLoginHref(modalReturnPath);
  const discordHref = buildDiscordLoginHref(modalReturnPath);
  const googleHref = buildGoogleLoginHref(modalReturnPath);

  const openSignInModal = (trigger: HTMLButtonElement | null, returnTo: string | null) => {
    finalFocusRef.current = trigger;
    setSignInReturnPath(returnTo);
    setModalOpen(true);
  };

  return (
    <div className="tb-page-tools" role="region" aria-label={copy.auth.submitPluginAction}>
      {loading ? (
        <div
          className="inline-flex min-h-[42px] min-w-[160px] items-center justify-center rounded-[5px] border border-[var(--tb-border)] bg-[var(--tb-soft)] px-3 text-xs text-[var(--tb-muted-on-soft)]"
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
          <button
            ref={nominateButtonRef}
            type="button"
            aria-haspopup="dialog"
            onClick={() => openSignInModal(nominateButtonRef.current, "/submit")}
            className="tb-action text-xs"
          >
            <PlusCircle size={14} />
            {copy.nominate}
          </button>
          <button
            ref={signInButtonRef}
            type="button"
            aria-haspopup="dialog"
            onClick={() => openSignInModal(signInButtonRef.current, null)}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-[5px] border border-[var(--tb-violet)] bg-[var(--tb-violet)] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--tb-deep)]"
          >
            <LogIn size={14} />
            {copy.auth.signInButton}
          </button>
        </div>
      )}

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent
          className="w-full max-w-sm rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-xl"
          finalFocus={finalFocusRef}
        >
          <div className="mb-4 flex items-center justify-between">
            <DialogTitle className="text-base font-semibold text-[var(--tb-ink)]">
              {copy.auth.signInModalTitle}
            </DialogTitle>
            <DialogClose
              className="rounded-md p-1 text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-violet)]"
              aria-label={copy.auth.closeModal}
            >
              <X size={16} />
            </DialogClose>
          </div>
          <div className="flex flex-col gap-2.5">
            {session?.capabilities.oauthConfigured ? (
              <a
                href={githubHref}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--tb-violet)] bg-[var(--tb-violet)] px-4 text-sm font-medium text-white transition-colors hover:bg-[var(--tb-deep)]"
              >
                <GitHubIcon size={16} />
                {copy.auth.signInWithGitHub}
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex min-h-[44px] w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-[var(--tb-violet)] bg-[var(--tb-violet)] px-4 text-sm font-medium text-white opacity-50"
              >
                <GitHubIcon size={16} />
                {copy.auth.signInWithGitHub}
              </button>
            )}
            {session?.capabilities.discordOauthConfigured ? (
              <a
                href={discordHref}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:bg-[var(--tb-soft)]"
              >
                <DiscordIcon size={16} />
                {copy.auth.signInWithDiscord}
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex min-h-[44px] w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] opacity-50"
              >
                <DiscordIcon size={16} />
                {copy.auth.signInWithDiscord}
              </button>
            )}
            {session?.capabilities.googleOauthConfigured ? (
              <a
                href={googleHref}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:bg-[var(--tb-soft)]"
              >
                <GoogleIcon size={16} />
                {copy.auth.signInWithGoogle}
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex min-h-[44px] w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] opacity-50"
              >
                <GoogleIcon size={16} />
                {copy.auth.signInWithGoogle}
              </button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
