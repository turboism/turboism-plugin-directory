"use client";

import {
  createContext,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { AUTH_CHANGED_EVENT, type AuthSessionState, fetchAuthSession } from "@/lib/auth/client";

export interface PublisherAuthSessionContextValue {
  session: AuthSessionState | null;
  loading: boolean;
  setSession: Dispatch<SetStateAction<AuthSessionState | null>>;
}

export const PublisherAuthSessionContext = createContext<PublisherAuthSessionContextValue | null>(
  null,
);

/**
 * Single root-level holder for the publisher auth session state.
 * Synchronizes once on client mount, on AUTH_CHANGED_EVENT, and on BFCache
 * restoration (pageshow with event.persisted === true).
 */
export function PublisherAuthSessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSessionState | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let activeController: AbortController | null = null;

    const syncSession = () => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;

      void fetchAuthSession(controller.signal)
        .then((nextSession) => {
          if (!controller.signal.aborted) {
            setSession(nextSession);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSession(null);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        });
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        syncSession();
      }
    };

    syncSession();

    window.addEventListener(AUTH_CHANGED_EVENT, syncSession);
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      activeController?.abort();
      window.removeEventListener(AUTH_CHANGED_EVENT, syncSession);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, []);

  const value = useMemo<PublisherAuthSessionContextValue>(
    () => ({ session, loading, setSession }),
    [session, loading],
  );

  return (
    <PublisherAuthSessionContext.Provider value={value}>
      {children}
    </PublisherAuthSessionContext.Provider>
  );
}
