"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { AuthorProfileModal } from "@/components/author-profile-modal";
import { usePublisherAuthSession } from "@/components/use-publisher-auth-session";
import { withBasePath } from "@/lib/base-path.mjs";
import type { AuthorProfilePayload } from "@/lib/profile/constants.mjs";

export interface AuthorProfileContextValue {
  authorProfile: AuthorProfilePayload | null;
  userLogin: string | null;
  /** Formatted public attribution for account pills/cards: nickname or `@login`. */
  publicAuthorDisplay: string;
  /** Raw public author name matching directory cards: nickname or `login`. */
  publicAuthorCardName: string;
  isProfileModalOpen: boolean;
  setAuthorProfile: (profile: AuthorProfilePayload | null) => void;
  openAuthorProfileModal: (finalFocus?: RefObject<HTMLElement | null>) => void;
}

const DEFAULT_AUTHOR_PROFILE_CONTEXT: AuthorProfileContextValue = {
  authorProfile: null,
  userLogin: null,
  publicAuthorDisplay: "",
  publicAuthorCardName: "",
  isProfileModalOpen: false,
  setAuthorProfile: () => {},
  openAuthorProfileModal: () => {},
};

const AuthorProfileContext = createContext<AuthorProfileContextValue>(
  DEFAULT_AUTHOR_PROFILE_CONTEXT,
);

/**
 * Shares the signed-in user's account-level author profile and single AuthorProfileModal
 * instance across the top auth bar, publisher dashboard, metadata editor, and submit wizard.
 */
export function AuthorProfileProvider({ children }: { children: ReactNode }) {
  const { session } = usePublisherAuthSession();
  const [authorProfile, setAuthorProfile] = useState<AuthorProfilePayload | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const modalFinalFocusRef = useRef<HTMLElement | null>(null);

  const isAuthenticated = Boolean(session?.authenticated && session.user);
  const userLogin = isAuthenticated ? (session?.user?.login ?? null) : null;

  useEffect(() => {
    if (!isAuthenticated || !userLogin) {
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
  }, [isAuthenticated, userLogin]);

  const effectiveAuthorProfile = isAuthenticated ? authorProfile : null;

  const openAuthorProfileModal = useCallback(
    (finalFocus?: RefObject<HTMLElement | null>) => {
      if (!isAuthenticated || !userLogin) return;
      modalFinalFocusRef.current = finalFocus?.current ?? null;
      setProfileModalOpen(true);
    },
    [isAuthenticated, userLogin],
  );

  const publicAuthorDisplay = useMemo(() => {
    const nickname = effectiveAuthorProfile?.nickname?.trim() ?? "";
    if (nickname.length > 0) return nickname;
    return userLogin ? `@${userLogin}` : "";
  }, [effectiveAuthorProfile?.nickname, userLogin]);

  const publicAuthorCardName = useMemo(() => {
    const nickname = effectiveAuthorProfile?.nickname?.trim() ?? "";
    if (nickname.length > 0) return nickname;
    return userLogin?.trim() ?? "";
  }, [effectiveAuthorProfile?.nickname, userLogin]);

  const value = useMemo<AuthorProfileContextValue>(
    () => ({
      authorProfile: effectiveAuthorProfile,
      userLogin,
      publicAuthorDisplay,
      publicAuthorCardName,
      isProfileModalOpen: profileModalOpen,
      setAuthorProfile,
      openAuthorProfileModal,
    }),
    [
      effectiveAuthorProfile,
      openAuthorProfileModal,
      profileModalOpen,
      publicAuthorCardName,
      publicAuthorDisplay,
      userLogin,
    ],
  );

  return (
    <AuthorProfileContext.Provider value={value}>
      {children}
      {isAuthenticated && userLogin && (
        <AuthorProfileModal
          open={profileModalOpen}
          onOpenChange={setProfileModalOpen}
          userLogin={userLogin}
          initialProfile={effectiveAuthorProfile}
          finalFocus={modalFinalFocusRef}
          onSaved={(savedProfile) => setAuthorProfile(savedProfile)}
        />
      )}
    </AuthorProfileContext.Provider>
  );
}

/**
 * Returns the shared account-level author profile state and modal trigger.
 * Safe to call in isolated tests outside AuthorProfileProvider (returns empty defaults).
 */
export function useAuthorProfile(): AuthorProfileContextValue {
  return useContext(AuthorProfileContext);
}
