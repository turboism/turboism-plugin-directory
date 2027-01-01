"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AuthorProfileModal } from "@/components/author-profile-modal";
import { usePublisherAuthSession } from "@/components/use-publisher-auth-session";
import type { AuthorProfilePayload } from "@/lib/profile/constants.mjs";

export interface OpenAuthorProfileModalOptions {
  /**
   * When true, skips `AuthorProfileModal`'s automatic `finalFocus` restoration so a
   * temporarily suspended parent dialog (such as `PluginMetadataEditorModal`) can
   * reopen and restore focus to its own trigger button without focus contention.
   */
  deferFocusReturn?: boolean;
}

export interface AuthorProfileContextValue {
  authorProfile: AuthorProfilePayload | null;
  userLogin: string | null;
  isProfileModalOpen: boolean;
  setAuthorProfile: (profile: AuthorProfilePayload | null) => void;
  openAuthorProfileModal: (
    trigger?: HTMLElement | null,
    options?: OpenAuthorProfileModalOptions,
  ) => void;
}

const DEFAULT_CONTEXT: AuthorProfileContextValue = {
  authorProfile: null,
  userLogin: null,
  isProfileModalOpen: false,
  setAuthorProfile: () => {},
  openAuthorProfileModal: () => {},
};

const AuthorProfileContext = createContext<AuthorProfileContextValue>(DEFAULT_CONTEXT);

/**
 * Provides account-level author profile state and a single shared `AuthorProfileModal`
 * across the top `PublisherAuthBar`, `PublisherDashboard` / `PluginMetadataEditorModal`,
 * and `SubmitWizard` so nickname edits synchronize everywhere immediately.
 */
export function AuthorProfileProvider({ children }: { children: ReactNode }) {
  const { session, setSession } = usePublisherAuthSession();
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [deferFocusReturn, setDeferFocusReturn] = useState(false);
  const finalFocusRef = useRef<HTMLElement | null>(null);

  const isAuthenticated = Boolean(session?.authenticated && session.user);
  const userLogin = isAuthenticated ? (session?.user?.login ?? null) : null;
  const effectiveAuthorProfile = isAuthenticated ? (session?.profile ?? null) : null;

  const setAuthorProfile = useCallback(
    (nextProfile: AuthorProfilePayload | null) => {
      setSession((prev) => (prev ? { ...prev, profile: nextProfile } : prev));
    },
    [setSession],
  );

  const openAuthorProfileModal = useCallback(
    (trigger?: HTMLElement | null, options?: OpenAuthorProfileModalOptions) => {
      finalFocusRef.current = trigger ?? null;
      setDeferFocusReturn(Boolean(options?.deferFocusReturn));
      setIsProfileModalOpen(true);
    },
    [],
  );

  const handleModalOpenChange = useCallback((nextOpen: boolean) => {
    setIsProfileModalOpen(nextOpen);
    if (!nextOpen) {
      setDeferFocusReturn(false);
    }
  }, []);

  const value = useMemo<AuthorProfileContextValue>(
    () => ({
      authorProfile: effectiveAuthorProfile,
      userLogin,
      isProfileModalOpen,
      setAuthorProfile,
      openAuthorProfileModal,
    }),
    [
      effectiveAuthorProfile,
      isProfileModalOpen,
      openAuthorProfileModal,
      setAuthorProfile,
      userLogin,
    ],
  );

  return (
    <AuthorProfileContext.Provider value={value}>
      {children}
      {isAuthenticated && userLogin && (
        <AuthorProfileModal
          open={isProfileModalOpen}
          onOpenChange={handleModalOpenChange}
          userLogin={userLogin}
          initialProfile={effectiveAuthorProfile}
          finalFocus={deferFocusReturn ? false : finalFocusRef}
          onSaved={(savedProfile) => setAuthorProfile(savedProfile)}
        />
      )}
    </AuthorProfileContext.Provider>
  );
}

/** Returns shared account-level author profile state and modal trigger. */
export function useAuthorProfile(): AuthorProfileContextValue {
  return useContext(AuthorProfileContext);
}
