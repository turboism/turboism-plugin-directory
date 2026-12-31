"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FolderGit2, LogIn, LogOut, Pencil, PlusCircle, Sparkles, User, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AuthorProfileModal } from "@/components/author-profile-modal";
import { DiscordIcon, GitHubIcon, GoogleIcon } from "@/components/auth-provider-icons";
import { useLanguage } from "@/components/language-provider";
import { OAuthErrorBanner } from "@/components/oauth-error-banner";
import { usePublisherAuthSession } from "@/components/use-publisher-auth-session";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { StatusBanner } from "@/components/ui/status-banner";
import { withBasePath } from "@/lib/base-path.mjs";
import { getAuthorProfileCopy } from "@/lib/i18n/author-profile";
import type { AuthorProfilePayload } from "@/lib/profile/constants.mjs";
import {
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
  const { copy, language } = useLanguage();
  const profileCopy = getAuthorProfileCopy(language);
  const pathname = usePathname() || "/";
  const { session, loading, setSession } = usePublisherAuthSession();
  const [signingOut, setSigningOut] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [authorProfile, setAuthorProfile] = useState<AuthorProfilePayload | null>(null);
  const [signInReturnPath, setSignInReturnPath] = useState<string | null>(null);
  const signInButtonRef = useRef<HTMLButtonElement | null>(null);
  const nominateButtonRef = useRef<HTMLButtonElement | null>(null);
  const profileButtonRef = useRef<HTMLButtonElement | null>(null);
  const finalFocusRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!session?.authenticated || !session.user) {
      return;
    }
    const controller = new AbortController();
    void fetch(withBasePath("/api/profile"), {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const payload = (await response.json()) as { profile?: AuthorProfilePayload };
        if (!controller.signal.aborted && payload.profile) {
          setAuthorProfile(payload.profile);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [session?.authenticated, session?.user]);

  const effectiveAuthorProfile = session?.authenticated && session.user ? authorProfile : null;

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logoutAuthSession();
      setAuthorProfile(null);
      const nextSession = await fetchAuthSession().catch(() => null);
      setSession(nextSession);
    } finally {
      setSigningOut(false);
    }
  };

  const returnPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const modalReturnPath = signInReturnPath ?? returnPath;
  const oauthProviders = [
    {
      id: "github",
      label: copy.auth.signInWithGitHub,
      href: buildGitHubLoginHref(modalReturnPath),
      configured: Boolean(session?.capabilities.oauthConfigured),
      primary: true,
      icon: <GitHubIcon size={16} />,
    },
    {
      id: "discord",
      label: copy.auth.signInWithDiscord,
      href: buildDiscordLoginHref(modalReturnPath),
      configured: Boolean(session?.capabilities.discordOauthConfigured),
      primary: false,
      icon: <DiscordIcon size={16} />,
    },
    {
      id: "google",
      label: copy.auth.signInWithGoogle,
      href: buildGoogleLoginHref(modalReturnPath),
      configured: Boolean(session?.capabilities.googleOauthConfigured),
      primary: false,
      icon: <GoogleIcon size={16} />,
    },
  ] as const;
  const configuredProviders = oauthProviders.filter((provider) => provider.configured);
  const hasUnconfiguredProviders = configuredProviders.length < oauthProviders.length;
  const devMockEnabled = Boolean(session?.capabilities.devMockEnabled);
  const devMockHref = buildGitHubLoginHref(modalReturnPath, { mock: true });
  const hasAnySignInProvider = configuredProviders.length > 0 || devMockEnabled;

  const openSignInModal = (trigger: HTMLButtonElement | null, returnTo: string | null) => {
    finalFocusRef.current = trigger;
    setSignInReturnPath(returnTo);
    setModalOpen(true);
  };

  return (
    <>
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
            <button
              ref={profileButtonRef}
              type="button"
              aria-haspopup="dialog"
              title={profileCopy.editProfileAria}
              onClick={() => setProfileModalOpen(true)}
              className="tb-focus-ring inline-flex min-h-[42px] items-center gap-2 rounded-[5px] border border-[var(--tb-border)] bg-white px-3 text-xs font-medium text-[var(--tb-ink)] transition-colors hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] cursor-pointer"
            >
              {isSafeAvatarUrl(session.user.avatarUrl) ? (
                <Image
                  src={session.user.avatarUrl}
                  alt=""
                  width={20}
                  height={20}
                  unoptimized
                  className="h-5 w-5 rounded-full border border-[var(--tb-border)] object-cover"
                />
              ) : (
                <User size={14} aria-hidden="true" className="text-[var(--tb-violet)]" />
              )}
              <span className={effectiveAuthorProfile?.nickname ? "" : "font-mono"}>
                {effectiveAuthorProfile?.nickname || `@${session.user.login}`}
              </span>
              <Pencil size={12} aria-hidden="true" className="text-[var(--tb-muted)]" />
              <span className="sr-only">
                {" — "}
                {profileCopy.editProfileAria}
              </span>
            </button>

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
            {!hasAnySignInProvider ? (
              <StatusBanner tone="warning">{copy.auth.oauthUnavailable}</StatusBanner>
            ) : (
              <div className="flex flex-col gap-2.5">
                {configuredProviders.map((provider, index) => {
                  const isPrimary = provider.primary || index === 0;
                  const toneClass = isPrimary
                    ? "border-[var(--tb-violet)] bg-[var(--tb-violet)] text-white"
                    : "border-[var(--tb-border)] bg-white text-[var(--tb-ink)]";
                  const hoverClass = isPrimary
                    ? "hover:bg-[var(--tb-deep)]"
                    : "hover:bg-[var(--tb-soft)]";

                  return (
                    <a
                      key={provider.id}
                      href={provider.href}
                      className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-4 text-sm font-medium transition-colors ${toneClass} ${hoverClass}`}
                    >
                      {provider.icon}
                      {provider.label}
                    </a>
                  );
                })}

                {devMockEnabled && (
                  <a
                    href={devMockHref}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-amber-400 bg-amber-50 px-4 text-sm font-medium text-amber-950 transition-colors hover:bg-amber-100"
                  >
                    <Sparkles size={16} className="text-amber-700" />
                    <span>{copy.auth.devPreviewSignIn}</span>
                  </a>
                )}

                {hasUnconfiguredProviders && (
                  <p className="pt-1 text-center text-xs text-[var(--tb-muted)]">
                    {copy.auth.otherProvidersUnavailable}
                  </p>
                )}
              </div>
            )}
          </DialogContent>
        </Dialog>

        {session?.authenticated && session.user && (
          <AuthorProfileModal
            open={profileModalOpen}
            onOpenChange={setProfileModalOpen}
            userLogin={session.user.login}
            initialProfile={effectiveAuthorProfile}
            finalFocus={profileButtonRef}
            onSaved={(savedProfile) => setAuthorProfile(savedProfile)}
          />
        )}
      </div>
      <OAuthErrorBanner
        returnPath={returnPath}
        session={session}
        onOpenSignInModal={(trigger) => openSignInModal(trigger, null)}
        returnFocusRef={signInButtonRef}
      />
    </>
  );
}
