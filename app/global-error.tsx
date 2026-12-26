"use client";

import { useEffect, useState } from "react";
import { brandFontVariables } from "@/brand/fonts";
import "./globals.css";
import "@/brand/brand.css";
import "@/brand/typography.css";
import { readLanguagePreference } from "@/brand/language-preference.mjs";
import type { Language } from "@/components/language-provider";
import { getErrorBoundaryCopy, resolveErrorBoundaryLanguage } from "@/lib/i18n/error-boundary";
import { BASE_PATH, SHORT_SITE_NAME } from "@/lib/seo";

function readSafeLanguagePreference(): Language {
  try {
    return resolveErrorBoundaryLanguage(readLanguagePreference());
  } catch {
    return "en";
  }
}

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [language, setLanguage] = useState<Language>("en");
  const copy = getErrorBoundaryCopy(language);
  const digest = typeof error.digest === "string" && error.digest.trim() ? error.digest.trim() : "";

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setLanguage(readSafeLanguagePreference());
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    console.error("Plugin directory global error boundary caught an error:", {
      digest: error.digest ?? null,
      error,
    });
  }, [error]);

  return (
    <html lang={language} className={brandFontVariables}>
      <head>
        <title>{`${copy.title} · ${SHORT_SITE_NAME}`}</title>
      </head>
      <body className="relative flex min-h-screen flex-col overflow-x-clip bg-[var(--tb-paper)] text-[var(--tb-ink)]">
        <main
          id="main-content"
          tabIndex={-1}
          className="flex flex-1 items-center justify-center px-6 py-24"
        >
          <section className="mx-auto flex w-full max-w-xl flex-col items-center justify-center text-center">
            <div className="w-full rounded-2xl border border-[var(--tb-border)] bg-white px-8 py-12 shadow-xs">
              <p className="font-mono text-xs font-semibold tracking-widest text-[var(--tb-violet)] uppercase">
                {copy.eyebrow}
              </p>
              <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[var(--tb-ink)]">
                {copy.title}
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-[var(--tb-muted)]">
                {copy.description}
              </p>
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
                <a
                  href={BASE_PATH}
                  className="tb-focus-ring inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--tb-border)] bg-white px-5 py-2.5 text-sm font-medium text-[var(--tb-ink)] transition-colors hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)]"
                >
                  {copy.returnToDirectoryAction}
                </a>
              </div>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
