"use client";

import { X } from "lucide-react";
import type { HTMLAttributes, ReactNode, Ref, RefObject } from "react";
import { IconButton } from "@/components/ui/icon-button";

export type StatusBannerTone = "info" | "loading" | "success" | "warning" | "error";
export type StatusBannerDensity = "default" | "compact";

interface StatusBannerBaseProps extends HTMLAttributes<HTMLDivElement> {
  ref?: Ref<HTMLDivElement>;
  tone: StatusBannerTone;
  children: ReactNode;
  actions?: ReactNode;
  density?: StatusBannerDensity;
  /**
   * "banner" applies standard tone-styled banner padding, border, and surface colors.
   * "custom" preserves only the caller-provided className while keeping the semantic ARIA role.
   */
  layout?: "banner" | "custom";
}

export type DismissibleStatusBannerProps = StatusBannerBaseProps & {
  onDismiss: () => void;
  dismissLabel: string;
  dismissButtonClassName?: string;
  returnFocusRef?: RefObject<HTMLElement | null>;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
};

export type StaticStatusBannerProps = StatusBannerBaseProps & {
  onDismiss?: undefined;
  dismissLabel?: never;
  dismissButtonClassName?: never;
  returnFocusRef?: never;
  fallbackFocusRef?: never;
};

export type StatusBannerProps = DismissibleStatusBannerProps | StaticStatusBannerProps;

const TONE_SURFACE_CLASSES: Record<StatusBannerTone, string> = {
  info: "border border-[var(--tb-border)] bg-[var(--tb-soft)]/60 text-[var(--tb-ink)]",
  loading:
    "border border-[var(--tb-border)] bg-[var(--tb-soft)]/50 text-[var(--tb-muted)] flex items-center gap-2",
  success: "border border-emerald-300 bg-emerald-50 text-emerald-900",
  warning: "border border-amber-300 bg-amber-50 text-amber-900",
  error: "border border-rose-300 bg-rose-50 text-rose-900",
};

const DENSITY_CLASSES: Record<StatusBannerDensity, string> = {
  default: "rounded-xl px-4 py-3 text-sm",
  compact: "rounded-lg px-3 py-2 text-xs",
};

const DISMISS_BUTTON_TONE_CLASSES: Record<StatusBannerTone, string> = {
  info: "rounded-md text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)]",
  loading: "rounded-md text-[var(--tb-muted)] hover:bg-[var(--tb-soft)] hover:text-[var(--tb-ink)]",
  success: "rounded-md text-emerald-700 hover:bg-emerald-100",
  warning: "rounded-md text-amber-800 hover:bg-amber-100",
  error: "rounded-md text-rose-700 hover:bg-rose-100",
};

function isFocusableVisibleTarget(element: HTMLElement | null | undefined): element is HTMLElement {
  if (!element || !element.isConnected) return false;
  if ("disabled" in element && Boolean((element as HTMLButtonElement).disabled)) return false;
  if (element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true") {
    return false;
  }
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
  }
  if (typeof element.getClientRects === "function" && element.getClientRects().length === 0) {
    return false;
  }
  return true;
}

export function restoreFocusAfterDismiss(
  returnFocusRef?: RefObject<HTMLElement | null>,
  fallbackFocusRef?: RefObject<HTMLElement | null>,
): void {
  const candidates: Array<HTMLElement | null | undefined> = [
    returnFocusRef?.current,
    fallbackFocusRef?.current,
  ];
  if (typeof document !== "undefined") {
    const mainLandmark = document.querySelector<HTMLElement>("main");
    if (mainLandmark && mainLandmark.hasAttribute("tabindex")) {
      candidates.push(mainLandmark);
    }
  }
  for (const candidate of candidates) {
    if (isFocusableVisibleTarget(candidate)) {
      candidate.focus();
      return;
    }
  }
}

/**
 * Shared accessible status/error feedback primitive.
 * - `tone="error"` renders `role="alert"` (WCAG 2.2 SC 3.3.1 & 4.1.3 / ARIA19).
 * - `info`, `loading`, `success`, and `warning` render `role="status"` (WCAG 2.2 SC 4.1.3 / ARIA22).
 * - Optional `onDismiss` requires a contextual `dismissLabel`, renders an accessible 24x24px `IconButton`,
 *   and safely restores keyboard focus on the next frame to `returnFocusRef`, `fallbackFocusRef`, or `<main>`.
 */
export function StatusBanner({
  ref,
  tone,
  children,
  actions,
  density = "default",
  onDismiss,
  dismissLabel,
  dismissButtonClassName = "",
  returnFocusRef,
  fallbackFocusRef,
  layout = "banner",
  className = "",
  ...rest
}: StatusBannerProps) {
  const role = tone === "error" ? "alert" : "status";
  const baseClasses =
    layout === "banner" ? `${DENSITY_CLASSES[density]} ${TONE_SURFACE_CLASSES[tone]}` : "";
  const hasTrailingControls = Boolean(onDismiss || actions);
  const trailingLayoutClasses = hasTrailingControls
    ? density === "compact"
      ? "flex flex-wrap items-center justify-between gap-2"
      : "flex items-start justify-between gap-3"
    : "";
  const combinedClassName = [baseClasses, trailingLayoutClasses, className]
    .filter(Boolean)
    .join(" ");

  const handleDismiss = () => {
    if (!onDismiss) return;
    onDismiss();
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        restoreFocusAfterDismiss(returnFocusRef, fallbackFocusRef);
      });
    } else {
      restoreFocusAfterDismiss(returnFocusRef, fallbackFocusRef);
    }
  };

  return (
    <div ref={ref} role={role} className={combinedClassName} {...rest}>
      {hasTrailingControls ? (
        <>
          <div className="min-w-0 flex-1">{children}</div>
          {actions ? (
            <div className="flex items-center gap-2 shrink-0">
              {actions}
              {onDismiss && dismissLabel ? (
                <IconButton
                  onClick={handleDismiss}
                  aria-label={dismissLabel}
                  className={`${DISMISS_BUTTON_TONE_CLASSES[tone]} ${dismissButtonClassName}`.trim()}
                >
                  <X size={density === "compact" ? 14 : 15} aria-hidden="true" />
                </IconButton>
              ) : null}
            </div>
          ) : onDismiss && dismissLabel ? (
            <IconButton
              onClick={handleDismiss}
              aria-label={dismissLabel}
              className={`${DISMISS_BUTTON_TONE_CLASSES[tone]} ${dismissButtonClassName}`.trim()}
            >
              <X size={density === "compact" ? 14 : 15} aria-hidden="true" />
            </IconButton>
          ) : null}
        </>
      ) : (
        children
      )}
    </div>
  );
}
