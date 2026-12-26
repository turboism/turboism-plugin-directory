"use client";

import { AlertCircle, LogIn, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { useLanguage, type AuthCopy } from "@/components/language-provider";
import { StatusBanner } from "@/components/ui/status-banner";
import {
  type AuthSessionState,
  buildDiscordLoginHref,
  buildGitHubLoginHref,
  buildGoogleLoginHref,
} from "@/lib/auth/client";
import {
  OAUTH_ERROR_QUERY_PARAM,
  OAUTH_PROVIDER_QUERY_PARAM,
  normalizeOAuthProvider,
  parseOAuthCallbackErrorParam,
  type OAuthCallbackErrorCode,
  type OAuthProviderId,
} from "@/lib/auth/oauth-errors.mjs";

const PROVIDER_DISPLAY_NAMES: Record<OAuthProviderId, string> = {
  github: "GitHub",
  discord: "Discord",
  google: "Google",
};

interface ActiveOAuthError {
  code: OAuthCallbackErrorCode;
  provider: OAuthProviderId | null;
}

export interface OAuthErrorBannerProps {
  returnPath: string;
  session: AuthSessionState | null;
  onOpenSignInModal: (trigger: HTMLButtonElement | null) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

function resolveLocalizedOAuthErrorMessage(
  authCopy: AuthCopy,
  code: OAuthCallbackErrorCode,
  provider: OAuthProviderId | null,
): string {
  const providerName = provider ? PROVIDER_DISPLAY_NAMES[provider] : null;
  switch (code) {
    case "oauth_access_denied":
      return providerName
        ? authCopy.oauthErrorAccessDenied.replace("{provider}", providerName)
        : authCopy.oauthErrorAccessDeniedGeneric;
    case "oauth_flow_invalid":
    case "oauth_state_mismatch":
      return authCopy.oauthErrorFlowInvalid;
    case "oauth_not_configured":
      return providerName
        ? authCopy.oauthErrorNotConfigured.replace("{provider}", providerName)
        : authCopy.oauthErrorNotConfiguredGeneric;
    case "oauth_exchange_failed":
    default:
      return providerName
        ? authCopy.oauthErrorExchangeFailed.replace("{provider}", providerName)
        : authCopy.oauthErrorExchangeFailedGeneric;
  }
}

function buildRetryHref(provider: OAuthProviderId, returnPath: string): string {
  switch (provider) {
    case "github":
      return buildGitHubLoginHref(returnPath);
    case "discord":
      return buildDiscordLoginHref(returnPath);
    case "google":
      return buildGoogleLoginHref(returnPath);
  }
}

function isProviderConfigured(
  session: AuthSessionState | null,
  provider: OAuthProviderId,
): boolean {
  if (!session) return true;
  switch (provider) {
    case "github":
      return Boolean(session.capabilities.oauthConfigured);
    case "discord":
      return Boolean(session.capabilities.discordOauthConfigured);
    case "google":
      return Boolean(session.capabilities.googleOauthConfigured);
  }
}

let capturedOAuthErrorSnapshot: string | undefined;

function subscribeNoop(): () => void {
  return () => {};
}

function getServerOAuthErrorSnapshot(): string {
  return "";
}

function getClientOAuthErrorSnapshot(): string {
  if (capturedOAuthErrorSnapshot !== undefined) {
    return capturedOAuthErrorSnapshot;
  }
  if (typeof window === "undefined") {
    return "";
  }
  const params = new URLSearchParams(window.location.search);
  const parsedError = parseOAuthCallbackErrorParam(params.get(OAUTH_ERROR_QUERY_PARAM));
  if (!parsedError) {
    capturedOAuthErrorSnapshot = "";
    return capturedOAuthErrorSnapshot;
  }
  const parsedProvider = normalizeOAuthProvider(params.get(OAUTH_PROVIDER_QUERY_PARAM));
  capturedOAuthErrorSnapshot = parsedProvider ? `${parsedError}:${parsedProvider}` : parsedError;
  return capturedOAuthErrorSnapshot;
}

function parseOAuthErrorSnapshot(snapshot: string): ActiveOAuthError | null {
  if (!snapshot) return null;
  const [rawCode, rawProvider] = snapshot.split(":");
  const code = parseOAuthCallbackErrorParam(rawCode);
  if (!code) return null;
  return {
    code,
    provider: normalizeOAuthProvider(rawProvider),
  };
}

/**
 * Displays a dismissible, localized inline recovery banner when an OAuth callback redirects
 * back with whitelisted `authError` / `authProvider` query parameters, then removes those
 * parameters from the browser URL via `history.replaceState` so reloads do not re-trigger it.
 */
export function OAuthErrorBanner({
  returnPath,
  session,
  onOpenSignInModal,
  returnFocusRef,
}: OAuthErrorBannerProps) {
  const { copy } = useLanguage();
  const snapshot = useSyncExternalStore(
    subscribeNoop,
    getClientOAuthErrorSnapshot,
    getServerOAuthErrorSnapshot,
  );
  const [dismissed, setDismissed] = useState(false);
  const switchButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const currentUrl = new URL(window.location.href);
    const hasOAuthParams =
      currentUrl.searchParams.has(OAUTH_ERROR_QUERY_PARAM) ||
      currentUrl.searchParams.has(OAUTH_PROVIDER_QUERY_PARAM);
    if (!hasOAuthParams) return;

    currentUrl.searchParams.delete(OAUTH_ERROR_QUERY_PARAM);
    currentUrl.searchParams.delete(OAUTH_PROVIDER_QUERY_PARAM);
    const nextRelativeUrl = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`;
    window.history.replaceState(window.history.state, "", nextRelativeUrl);
  }, []);

  const activeError = dismissed ? null : parseOAuthErrorSnapshot(snapshot);
  if (!activeError || session?.authenticated) {
    return null;
  }

  const message = resolveLocalizedOAuthErrorMessage(
    copy.auth,
    activeError.code,
    activeError.provider,
  );
  const canRetrySameProvider =
    activeError.provider !== null &&
    activeError.code !== "oauth_not_configured" &&
    isProviderConfigured(session, activeError.provider);
  const retryHref =
    canRetrySameProvider && activeError.provider
      ? buildRetryHref(activeError.provider, returnPath)
      : null;

  return (
    <div className="mx-auto mt-3 w-[min(1440px,calc(100%-64px))] max-[700px]:w-[calc(100%-32px)]">
      <StatusBanner
        tone="error"
        onDismiss={() => setDismissed(true)}
        dismissLabel={copy.auth.oauthErrorDismiss}
        returnFocusRef={returnFocusRef}
        data-oauth-error={activeError.code}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-rose-700" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold text-rose-950">{copy.auth.oauthErrorTitle}</p>
              <p className="leading-relaxed text-rose-900">{message}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            {retryHref ? (
              <a
                href={retryHref}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-[var(--tb-violet)] bg-[var(--tb-violet)] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[var(--tb-deep)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-violet)]"
              >
                <RotateCcw size={14} aria-hidden="true" />
                {copy.auth.oauthErrorRetry}
              </a>
            ) : null}

            <button
              ref={switchButtonRef}
              type="button"
              onClick={() => onOpenSignInModal(switchButtonRef.current)}
              className={
                retryHref
                  ? "inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3.5 py-1.5 text-xs font-medium text-[var(--tb-ink)] transition-colors hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-violet)]"
                  : "inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-[var(--tb-violet)] bg-[var(--tb-violet)] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[var(--tb-deep)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-violet)]"
              }
            >
              <LogIn size={14} aria-hidden="true" />
              {copy.auth.oauthErrorSwitchMethod}
            </button>
          </div>
        </div>
      </StatusBanner>
    </div>
  );
}
