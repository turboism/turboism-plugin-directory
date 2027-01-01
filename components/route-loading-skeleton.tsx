"use client";

import { Loader2 } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { getErrorBoundaryCopy } from "@/lib/i18n/error-boundary";

const DIRECTORY_CARD_PLACEHOLDERS = [0, 1, 2, 3, 4, 5] as const;

export function DirectoryCardGridSkeleton({
  label,
  gridClassName = "grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3",
}: {
  label?: string;
  gridClassName?: string;
}) {
  const cards = (
    <div aria-hidden="true" className={gridClassName}>
      {DIRECTORY_CARD_PLACEHOLDERS.map((index) => (
        <div
          key={index}
          className="flex flex-col justify-between rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-xs"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="h-6 w-40 animate-pulse rounded-md bg-[var(--tb-soft)] motion-reduce:animate-none" />
              <div className="h-5 w-16 animate-pulse rounded-full bg-[var(--tb-soft)] motion-reduce:animate-none" />
            </div>
            <div className="space-y-2">
              <div className="h-4 w-full animate-pulse rounded bg-[var(--tb-soft)] motion-reduce:animate-none" />
              <div className="h-4 w-5/6 animate-pulse rounded bg-[var(--tb-soft)] motion-reduce:animate-none" />
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <div className="h-6 w-20 animate-pulse rounded-full bg-[var(--tb-soft)] motion-reduce:animate-none" />
              <div className="h-6 w-16 animate-pulse rounded-full bg-[var(--tb-soft)] motion-reduce:animate-none" />
              <div className="h-6 w-24 animate-pulse rounded-full bg-[var(--tb-soft)] motion-reduce:animate-none" />
            </div>
          </div>
          <div className="mt-6 flex items-center justify-between border-t border-[var(--tb-border)] pt-4">
            <div className="h-4 w-24 animate-pulse rounded bg-[var(--tb-soft)] motion-reduce:animate-none" />
            <div className="h-9 w-28 animate-pulse rounded-lg bg-[var(--tb-soft)] motion-reduce:animate-none" />
          </div>
        </div>
      ))}
    </div>
  );

  if (!label) {
    return cards;
  }

  return (
    <div role="status" aria-busy="true" aria-live="polite" className="space-y-4">
      <div className="inline-flex items-center gap-2 text-xs font-medium text-[var(--tb-muted)]">
        <Loader2
          size={14}
          className="animate-spin text-[var(--tb-violet)] motion-reduce:animate-none"
          aria-hidden="true"
        />
        <span>{label}</span>
      </div>
      {cards}
    </div>
  );
}

export function DirectoryLoadingSkeleton({
  variant = "directory",
}: {
  variant?: "directory" | "route";
}) {
  const { language } = useLanguage();
  const copy = getErrorBoundaryCopy(language);
  const label = variant === "route" ? copy.loadingRouteLabel : copy.loadingDirectoryLabel;

  return (
    <section
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="container mx-auto max-w-[1540px] px-4 pt-24 pb-16 md:px-8"
    >
      <span className="sr-only">{label}</span>

      <div aria-hidden="true" className="space-y-6">
        {/* Heading row */}
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div className="h-9 w-56 animate-pulse rounded-lg bg-[var(--tb-soft)] motion-reduce:animate-none" />
          <div className="h-5 w-44 animate-pulse rounded-md bg-[var(--tb-soft)] motion-reduce:animate-none" />
        </div>

        {/* Search & filter bar */}
        <div className="flex flex-col gap-3 rounded-2xl border border-[var(--tb-border)] bg-white p-4 shadow-xs sm:flex-row sm:items-center">
          <div className="h-11 flex-1 animate-pulse rounded-xl bg-[var(--tb-soft)] motion-reduce:animate-none" />
          <div className="flex items-center gap-2">
            <div className="h-11 w-28 animate-pulse rounded-xl bg-[var(--tb-soft)] motion-reduce:animate-none" />
            <div className="h-11 w-28 animate-pulse rounded-xl bg-[var(--tb-soft)] motion-reduce:animate-none" />
          </div>
        </div>

        {/* Plugin card grid */}
        <DirectoryCardGridSkeleton gridClassName="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3" />
      </div>
    </section>
  );
}

export function SubmitWizardLoadingSkeleton() {
  const { language } = useLanguage();
  const copy = getErrorBoundaryCopy(language);

  return (
    <section
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="container mx-auto max-w-5xl px-4 py-16"
    >
      <span className="sr-only">{copy.loadingSubmitLabel}</span>

      <div aria-hidden="true" className="space-y-6">
        {/* Back link & header */}
        <div className="space-y-3">
          <div className="h-5 w-36 animate-pulse rounded bg-[var(--tb-soft)] motion-reduce:animate-none" />
          <div className="h-9 w-64 animate-pulse rounded-lg bg-[var(--tb-soft)] motion-reduce:animate-none" />
          <div className="h-5 w-full max-w-2xl animate-pulse rounded bg-[var(--tb-soft)] motion-reduce:animate-none" />
        </div>

        {/* Step pills */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="h-8 w-36 animate-pulse rounded-full bg-[var(--tb-soft)] motion-reduce:animate-none" />
          <div className="h-8 w-36 animate-pulse rounded-full bg-[var(--tb-soft)] motion-reduce:animate-none" />
        </div>

        {/* Wizard form card */}
        <div className="space-y-6 rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-xs md:p-8">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="h-20 animate-pulse rounded-xl bg-[var(--tb-soft)] motion-reduce:animate-none" />
            <div className="h-20 animate-pulse rounded-xl bg-[var(--tb-soft)] motion-reduce:animate-none" />
          </div>
          <div className="h-48 animate-pulse rounded-2xl border-2 border-dashed border-[var(--tb-border)] bg-[var(--tb-paper)] motion-reduce:animate-none" />
          <div className="flex justify-end">
            <div className="h-11 w-40 animate-pulse rounded-lg bg-[var(--tb-soft)] motion-reduce:animate-none" />
          </div>
        </div>
      </div>
    </section>
  );
}

export function RouteLoadingSkeleton() {
  return <DirectoryLoadingSkeleton variant="route" />;
}
