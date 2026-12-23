"use client";

import { useEffect, useState } from "react";

export interface LiveRegionProps {
  message: string;
  debounceMs?: number;
  className?: string;
}

/**
 * Persistently mounted screen-reader-only polite live region.
 * Stays in the DOM prior to text updates so NVDA, JAWS, and VoiceOver reliably
 * announce mutations without moving focus, and debounces rapid updates (300ms default).
 */
export function LiveRegion({ message, debounceMs = 300, className = "" }: LiveRegionProps) {
  const [announced, setAnnounced] = useState(message);

  useEffect(() => {
    const timer = window.setTimeout(
      () => {
        setAnnounced(message);
      },
      Math.max(0, debounceMs),
    );
    return () => window.clearTimeout(timer);
  }, [message, debounceMs]);

  return (
    <div
      role="status"
      aria-atomic="true"
      className={className ? `sr-only ${className}` : "sr-only"}
    >
      {announced}
    </div>
  );
}
