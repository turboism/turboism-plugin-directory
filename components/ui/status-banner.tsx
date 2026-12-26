"use client";

import { X } from "lucide-react";
import type { HTMLAttributes, ReactNode, Ref } from "react";
import { IconButton } from "@/components/ui/icon-button";

export type StatusBannerTone = "info" | "loading" | "success" | "warning" | "error";

export interface StatusBannerProps extends HTMLAttributes<HTMLDivElement> {
  ref?: Ref<HTMLDivElement>;
  tone: StatusBannerTone;
  children: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  dismissButtonClassName?: string;
  /**
   * "banner" applies standard tone-styled banner padding, border, and surface colors.
   * "custom" preserves only the caller-provided className while keeping the semantic ARIA role.
   */
  layout?: "banner" | "custom";
}

const TONE_CLASSES: Record<StatusBannerTone, string> = {
  info: "rounded-xl border border-[var(--tb-border)] bg-[var(--tb-soft)]/60 px-4 py-3 text-sm text-[var(--tb-ink)]",
  loading:
    "rounded-xl border border-[var(--tb-border)] bg-[var(--tb-soft)]/50 px-4 py-3 text-sm text-[var(--tb-muted)] flex items-center gap-2",
  success: "rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900",
  warning: "rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900",
  error: "rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900",
};

const DISMISS_BUTTON_TONE_CLASSES: Record<StatusBannerTone, string> = {
  info: "rounded-md text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)]",
  loading: "rounded-md text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)]",
  success: "rounded-md text-emerald-700 hover:bg-emerald-100",
  warning: "rounded-md text-amber-800 hover:bg-amber-100",
  error: "rounded-md text-rose-700 hover:bg-rose-100",
};

/**
 * Shared accessible status/error feedback primitive.
 * - `tone="error"` renders `role="alert"` (WCAG 2.2 SC 3.3.1 & 4.1.3 / ARIA19).
 * - `info`, `loading`, `success`, and `warning` render `role="status"` (WCAG 2.2 SC 4.1.3 / ARIA22).
 * - Optional `onDismiss` renders an accessible 24x24px `IconButton`.
 */
export function StatusBanner({
  ref,
  tone,
  children,
  onDismiss,
  dismissLabel = "Dismiss",
  dismissButtonClassName = "",
  layout = "banner",
  className = "",
  ...rest
}: StatusBannerProps) {
  const role = tone === "error" ? "alert" : "status";
  const baseClasses = layout === "banner" ? TONE_CLASSES[tone] : "";
  const dismissLayoutClasses = onDismiss ? "flex items-start justify-between gap-3" : "";
  const combinedClassName = [baseClasses, dismissLayoutClasses, className]
    .filter(Boolean)
    .join(" ");

  return (
    <div ref={ref} role={role} className={combinedClassName} {...rest}>
      {onDismiss ? (
        <>
          <div className="min-w-0 flex-1">{children}</div>
          <IconButton
            onClick={onDismiss}
            aria-label={dismissLabel}
            className={`${DISMISS_BUTTON_TONE_CLASSES[tone]} ${dismissButtonClassName}`.trim()}
          >
            <X size={15} aria-hidden="true" />
          </IconButton>
        </>
      ) : (
        children
      )}
    </div>
  );
}
