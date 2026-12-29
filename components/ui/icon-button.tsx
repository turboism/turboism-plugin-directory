"use client";

import type { ButtonHTMLAttributes, Ref } from "react";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  "aria-label": string;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * Accessible icon-only button enforcing a minimum 24x24 CSS pixel pointer target
 * (WCAG 2.2 SC 2.5.8 / Technique C42) and the shared two-color focus indicator
 * (WCAG 2.2 SC 2.4.7 / Technique C40).
 */
export function IconButton({
  ref,
  type = "button",
  className = "",
  children,
  ...rest
}: IconButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      className={`tb-focus-ring inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}
