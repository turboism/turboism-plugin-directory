"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FolderGit2, LogIn, LogOut, PlusCircle, User, X } from "lucide-react";
import { useEffect, useState } from "react";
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
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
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
          <Link href="/submit" className="tb-action">
            <PlusCircle size={14} />
            {copy.nominate}
          </Link>
          <button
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
          onClick={() => setModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={copy.auth.signInModalTitle}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-[var(--tb-ink)]">
                {copy.auth.signInModalTitle}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-md p-1 text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)]"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex flex-col gap-2.5">
              <a
                href={githubHref}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--tb-violet)] bg-[var(--tb-violet)] px-4 text-sm font-medium text-white transition-colors hover:bg-[var(--tb-deep)]"
              >
                <LogIn size={15} />
                {copy.auth.signInWithGitHub}
              </a>
              <a
                href={discordHref}
                className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:bg-[var(--tb-soft)] ${
                  session?.capabilities.discordOauthConfigured ? "" : "pointer-events-none opacity-50"
                }`}
                aria-disabled={!session?.capabilities.discordOauthConfigured}
              >
                <LogIn size={15} />
                {copy.auth.signInWithDiscord}
              </a>
              <a
                href={googleHref}
                className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--tb-border)] bg-white px-4 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:bg-[var(--tb-soft)] ${
                  session?.capabilities.googleOauthConfigured ? "" : "pointer-events-none opacity-50"
                }`}
                aria-disabled={!session?.capabilities.googleOauthConfigured}
              >
                <LogIn size={15} />
                {copy.auth.signInWithGoogle}
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
