"use client";

import { Loader2, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { DiscordIcon, GitHubIcon, GoogleIcon } from "@/components/auth-provider-icons";
import { useLanguage } from "@/components/language-provider";
import { StatusBanner } from "@/components/ui/status-banner";
import {
  type AuthSessionState,
  buildDiscordLoginHref,
  buildGitHubLoginHref,
  buildGoogleLoginHref,
} from "@/lib/auth/client";

export interface PublisherSignInGateProps {
  loading: boolean;
  session: AuthSessionState | null;
  returnPath: string;
  title: string;
  body: string;
  children?: ReactNode;
  cardClassName?: string;
}

/**
 * Renders the shared session loading banner and multi-provider sign-in gate card
 * for authenticated publisher routes (/dashboard and /submit).
 */
export function PublisherSignInGate({
  loading,
  session,
  returnPath,
  title,
  body,
  children,
  cardClassName,
}: PublisherSignInGateProps) {
  const { copy } = useLanguage();

  if (loading) {
    return (
      <StatusBanner
        tone="loading"
        layout="custom"
        className="rounded-2xl border border-[var(--tb-border)] bg-white p-8 flex items-center gap-3 text-sm text-[var(--tb-muted)]"
      >
        <Loader2 size={18} className="animate-spin text-[var(--tb-violet)]" />
        {copy.auth.loadingSession}
      </StatusBanner>
    );
  }

  const oauthProviders = [
    {
      id: "github",
      label: copy.auth.signInWithGitHub,
      href: buildGitHubLoginHref(returnPath),
      configured: Boolean(session?.capabilities.oauthConfigured),
      primary: true,
      icon: <GitHubIcon size={18} />,
    },
    {
      id: "discord",
      label: copy.auth.signInWithDiscord,
      href: buildDiscordLoginHref(returnPath),
      configured: Boolean(session?.capabilities.discordOauthConfigured),
      primary: false,
      icon: <DiscordIcon size={18} />,
    },
    {
      id: "google",
      label: copy.auth.signInWithGoogle,
      href: buildGoogleLoginHref(returnPath),
      configured: Boolean(session?.capabilities.googleOauthConfigured),
      primary: false,
      icon: <GoogleIcon size={18} />,
    },
  ] as const;

  const devMockHref = buildGitHubLoginHref(returnPath, { mock: true });
  const hasAnySignInProvider =
    oauthProviders.some((provider) => provider.configured) ||
    Boolean(session?.capabilities.devMockEnabled);

  return (
    <div
      className={`rounded-2xl border border-[var(--tb-border)] bg-white p-6 md:p-8 shadow-sm space-y-6${cardClassName ? ` ${cardClassName}` : ""}`}
    >
      <div>
        <h2 className="text-xl font-bold text-[var(--tb-ink)] mb-2">{title}</h2>
        <p className="text-sm text-[var(--tb-muted)] max-w-2xl leading-relaxed">{body}</p>
      </div>

      {children}

      {!hasAnySignInProvider ? (
        <StatusBanner tone="warning">{copy.auth.oauthUnavailable}</StatusBanner>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          {oauthProviders.map((provider) => {
            const enabledClass = provider.primary
              ? "inline-flex items-center gap-2 rounded-full bg-[var(--tb-violet)] px-6 py-3 text-sm font-medium text-white shadow-sm hover:bg-[var(--tb-deep)] transition-colors"
              : "inline-flex items-center gap-2 rounded-full border border-[var(--tb-border)] bg-white px-5 py-3 text-sm font-medium text-[var(--tb-ink)] shadow-sm transition-colors hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]";
            const disabledClass = provider.primary
              ? "inline-flex cursor-not-allowed items-center gap-2 rounded-full bg-[var(--tb-violet)] px-6 py-3 text-sm font-medium text-white opacity-50"
              : "inline-flex cursor-not-allowed items-center gap-2 rounded-full border border-[var(--tb-border)] bg-white px-5 py-3 text-sm font-medium text-[var(--tb-ink)] opacity-50";

            return provider.configured ? (
              <a key={provider.id} href={provider.href} className={enabledClass}>
                {provider.icon}
                {provider.label}
              </a>
            ) : (
              <button key={provider.id} type="button" disabled className={disabledClass}>
                {provider.icon}
                {provider.label}
              </button>
            );
          })}

          {session?.capabilities.devMockEnabled && (
            <a
              href={devMockHref}
              className="inline-flex items-center gap-2 rounded-full border border-amber-400 bg-amber-50 px-5 py-3 text-sm font-medium text-amber-950 hover:bg-amber-100 transition-colors"
            >
              <Sparkles size={16} className="text-amber-700" />
              <span>{copy.auth.devPreviewSignIn}</span>
              <span className="rounded bg-amber-200 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase">
                {copy.auth.devPreviewBadge}
              </span>
            </a>
          )}
        </div>
      )}
    </div>
  );
}
