import type { HTMLAttributes, ReactNode } from "react";

type AccessibleNameProps =
  | {
      "aria-label": string;
      "aria-labelledby"?: string;
    }
  | {
      "aria-label"?: string;
      "aria-labelledby": string;
    };

export type ScrollRegionProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "role" | "tabIndex" | "aria-label" | "aria-labelledby"
> &
  AccessibleNameProps & {
    children: ReactNode;
  };

/**
 * Keyboard-accessible horizontal scroll container for wide tables and data regions.
 * Satisfies WCAG 2.2 SC 1.4.10 (Reflow) and SC 2.1.1 (Keyboard) via G202, G225, and ARIA20.
 */
export function ScrollRegion({
  children,
  className = "",
  ...props
}: ScrollRegionProps) {
  return (
    <div
      {...props}
      role="region"
      tabIndex={0}
      className={`tb-scroll-region overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tb-violet)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--tb-paper)] ${className}`.trim()}
    >
      {children}
    </div>
  );
}
