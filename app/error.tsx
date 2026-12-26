"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useLanguage } from "@/components/language-provider";
import { getErrorBoundaryCopy } from "@/lib/i18n/error-boundary";

export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { language } = useLanguage();
  const copy = getErrorBoundaryCopy(language);
  const digest = typeof error.digest === "string" && error.digest.trim() ? error.digest.trim() : "";

  useEffect(() => {
    console.error("Plugin directory route error boundary caught an error:", {
      digest: error.digest ?? null,
      error,
    });
  }, [error]);

  return (
    <section className="mx-auto flex max-w-xl flex-col items-center justify-center px-6 py-24 text-center">
      <div className="w-full rounded-2xl border border-[var(--tb-border)] bg-white px-8 py-12 shadow-xs">
        <p className="font-mono text-xs font-semibold tracking-widest text-[var(--tb-violet)] uppercase">
          {copy.eyebrow}
        </p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[var(--tb-ink)]">
          {copy.title}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-[var(--tb-muted)]">{copy.description}</p>
        {digest ? (
          <p className="mt-4 inline-flex items-center gap-2 rounded-lg border border-[var(--tb-border)] bg-[var(--tb-soft)] px-3 py-1.5 font-mono text-xs text-[var(--tb-muted-on-soft)]">
            <span>{copy.digestLabel}:</span>
            <span className="font-semibold text-[var(--tb-ink)]">{digest}</span>
          </p>
        ) : null}
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => reset()}
            className="tb-focus-ring inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg bg-[var(--tb-violet)] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[var(--tb-deep)]"
          >
            {copy.retryAction}
          </button>
          <Link
            href="/"
            className="tb-focus-ring inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--tb-border)] bg-white px-5 py-2.5 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
          >
            {copy.returnToDirectoryAction}
          </Link>
        </div>
      </div>
    </section>
  );
}
