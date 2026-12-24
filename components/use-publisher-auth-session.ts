"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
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
 * Synchronizes the current publisher auth session on mount, on AUTH_CHANGED_EVENT,
 * and when returning to the tab via browser history (pageshow).
 */
export function usePublisherAuthSession(
  options?: UsePublisherAuthSessionOptions,
): UsePublisherAuthSessionResult {
  const [session, setSession] = useState<AuthSessionState | null>(null);
  const [loading, setLoading] = useState(true);
  const onSessionRef = useRef(options?.onSession);

  useEffect(() => {
    onSessionRef.current = options?.onSession;
  }, [options?.onSession]);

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
            onSessionRef.current?.(nextSession);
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

    syncSession();

    window.addEventListener(AUTH_CHANGED_EVENT, syncSession);
    window.addEventListener("pageshow", syncSession);
    return () => {
      activeController?.abort();
      window.removeEventListener(AUTH_CHANGED_EVENT, syncSession);
      window.removeEventListener("pageshow", syncSession);
    };
  }, []);

  return { session, loading, setSession };
}
