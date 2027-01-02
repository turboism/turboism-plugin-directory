"use client";

import { useContext, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { PublisherAuthSessionContext } from "@/components/publisher-auth-session-provider";
import { AUTH_CHANGED_EVENT, type AuthSessionState, fetchAuthSession } from "@/lib/auth/client";

export interface UsePublisherAuthSessionOptions {
  onSession?: (session: AuthSessionState) => void;
}

export interface UsePublisherAuthSessionResult {
  session: AuthSessionState | null;
  loading: boolean;
  setSession: Dispatch<SetStateAction<AuthSessionState | null>>;
}

/**
 * Reads the shared publisher auth session from PublisherAuthSessionProvider when
 * mounted under the root layout, or falls back to a local synchronized fetch in
 * isolated component trees.
 */
export function usePublisherAuthSession(
  options?: UsePublisherAuthSessionOptions,
): UsePublisherAuthSessionResult {
  const sharedContext = useContext(PublisherAuthSessionContext);
  const hasProvider = sharedContext !== null;
  const providerSession = sharedContext?.session ?? null;

  const [fallbackSession, setFallbackSession] = useState<AuthSessionState | null>(null);
  const [fallbackLoading, setFallbackLoading] = useState(true);
  const onSessionRef = useRef(options?.onSession);

  useEffect(() => {
    onSessionRef.current = options?.onSession;
  }, [options?.onSession]);

  useEffect(() => {
    if (!hasProvider || !providerSession) {
      return;
    }
    onSessionRef.current?.(providerSession);
  }, [hasProvider, providerSession]);

  useEffect(() => {
    if (hasProvider) {
      return;
    }

    let activeController: AbortController | null = null;

    const syncSession = () => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;

      void fetchAuthSession(controller.signal)
        .then((nextSession) => {
          if (!controller.signal.aborted) {
            setFallbackSession(nextSession);
            onSessionRef.current?.(nextSession);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setFallbackSession(null);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setFallbackLoading(false);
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
  }, [hasProvider]);

  if (sharedContext) {
    return sharedContext;
  }

  return { session: fallbackSession, loading: fallbackLoading, setSession: setFallbackSession };
}
