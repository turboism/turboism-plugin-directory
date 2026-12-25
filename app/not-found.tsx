"use client";

import Link from "next/link";
import { useLanguage } from "@/components/language-provider";

export default function NotFound() {
  const { copy } = useLanguage();

  return (
    <section className="mx-auto flex max-w-xl flex-col items-center justify-center px-6 py-24 text-center">
      <div className="w-full rounded-2xl border border-[var(--tb-border)] bg-white px-8 py-12 shadow-xs">
        <p className="font-mono text-xs font-semibold tracking-widest text-[var(--tb-violet)] uppercase">
          {copy.notFoundEyebrow}
        </p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[var(--tb-ink)]">
          {copy.notFoundTitle}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-[var(--tb-muted)]">
          {copy.notFoundDescription}
        </p>
        <div className="mt-8">
          <Link
            href="/"
            className="tb-focus-ring inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--tb-violet)] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[var(--tb-deep)]"
          >
            {copy.notFoundAction}
          </Link>
        </div>
      </div>
    </section>
  );
}
