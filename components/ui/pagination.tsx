"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { buildPaginationItems } from "@/lib/directory-view.mjs";

const FIRST_PAGE = 1;
const ELLIPSIS_TOKEN = "ellipsis";
const PAGE_TOKEN = "{page}";
const TOTAL_TOKEN = "{total}";
const START_TOKEN = "{start}";
const END_TOKEN = "{end}";

export interface PaginationLabels {
  navLabel: string;
  previousPage: string;
  nextPage: string;
  pageLabel: string;
  pageStatus: string;
  rangeSummary: string;
}

export type PaginationVariant = "full" | "compact";

export interface PaginationProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  startItem: number;
  endItem: number;
  onPageChange: (page: number) => void;
  labels: PaginationLabels;
  variant?: PaginationVariant;
  siblingCount?: number;
  className?: string;
}

function formatRangeSummary(
  template: string,
  startItem: number,
  endItem: number,
  totalItems: number,
): string {
  return template
    .replace(START_TOKEN, String(startItem))
    .replace(END_TOKEN, String(endItem))
    .replace(TOTAL_TOKEN, String(totalItems));
}

function formatPageStatus(template: string, currentPage: number, totalPages: number): string {
  return template.replace(PAGE_TOKEN, String(currentPage)).replace(TOTAL_TOKEN, String(totalPages));
}

/**
 * Renders accessible, Violet V4 pagination controls with numbered pages on tablet/desktop
 * and a compact page indicator on narrow viewports.
 */
export function Pagination({
  currentPage,
  totalPages,
  totalItems,
  startItem,
  endItem,
  onPageChange,
  labels,
  variant = "full",
  siblingCount,
  className = "",
}: PaginationProps) {
  if (totalPages <= FIRST_PAGE) {
    return null;
  }

  const isCompact = variant === "compact";
  const items = buildPaginationItems(currentPage, totalPages, siblingCount);
  const currentIndex = items.indexOf(currentPage);
  const rangeSummaryText = formatRangeSummary(labels.rangeSummary, startItem, endItem, totalItems);
  const pageStatusText = formatPageStatus(labels.pageStatus, currentPage, totalPages);
  const navBaseClass = isCompact
    ? "flex items-center justify-end shrink-0"
    : "mt-8 flex flex-col sm:flex-row items-center justify-between gap-4";
  const edgeButtonSizeClass = isCompact ? "min-h-8 px-3" : "min-h-9 px-3.5";
  const pageButtonSizeClass = isCompact ? "min-h-8 min-w-8 px-2" : "min-h-9 min-w-9 px-2.5";
  const ellipsisSizeClass = isCompact ? "h-8 w-6" : "h-9 w-7";

  return (
    <nav aria-label={labels.navLabel} className={`${navBaseClass} ${className}`.trim()}>
      {!isCompact && <p className="font-mono text-xs text-[var(--tb-muted)]">{rangeSummaryText}</p>}

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={currentPage <= FIRST_PAGE}
          onClick={() => onPageChange(currentPage - 1)}
          className={`tb-focus-ring inline-flex items-center gap-1 ${edgeButtonSizeClass} rounded-full border border-[var(--tb-border)] bg-white text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer`}
        >
          <ChevronLeft size={14} aria-hidden="true" />
          <span>{labels.previousPage}</span>
        </button>

        <div className="hidden sm:flex items-center gap-1.5">
          {items.map((item, index) => {
            if (item === ELLIPSIS_TOKEN) {
              const ellipsisKey =
                currentIndex !== -1 && index < currentIndex ? "ellipsis-start" : "ellipsis-end";
              return (
                <span
                  key={ellipsisKey}
                  aria-hidden="true"
                  className={`inline-flex ${ellipsisSizeClass} items-center justify-center font-mono text-xs text-[var(--tb-muted)] select-none`}
                >
                  …
                </span>
              );
            }
            const isActive = item === currentPage;
            return (
              <button
                key={item}
                type="button"
                aria-label={labels.pageLabel.replace(PAGE_TOKEN, String(item))}
                aria-current={isActive ? "page" : undefined}
                onClick={() => onPageChange(item)}
                className={`tb-focus-ring inline-flex items-center justify-center ${pageButtonSizeClass} rounded-full border font-mono text-xs transition-colors cursor-pointer ${
                  isActive
                    ? "bg-[var(--tb-violet)] border-[var(--tb-violet)] text-white font-semibold shadow-xs"
                    : "bg-white border-[var(--tb-border)] text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
                }`}
              >
                {item}
              </button>
            );
          })}
        </div>

        <span className="sm:hidden font-mono text-xs text-[var(--tb-muted)] px-2">
          {pageStatusText}
        </span>

        <button
          type="button"
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(currentPage + 1)}
          className={`tb-focus-ring inline-flex items-center gap-1 ${edgeButtonSizeClass} rounded-full border border-[var(--tb-border)] bg-white text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer`}
        >
          <span>{labels.nextPage}</span>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
