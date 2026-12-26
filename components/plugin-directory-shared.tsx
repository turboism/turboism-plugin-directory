"use client";

import { Heart } from "lucide-react";
import type { Ref } from "react";
import type { PluginRuntime, PluginTrust } from "@/lib/directory";

export type FrameworkChannelHeads = Record<string, string>;

export const TURBOISM_HOME_URL = "https://turboism.dev";
export const TURBOISM_DOCS_URL = "https://turboism.dev/docs";

const SUPPORTED_DOCS_LANGUAGES = new Set(["en", "zh", "ja", "ko"]);

function normalizeDocsLanguage(language?: string | null): "en" | "zh" | "ja" | "ko" {
  const normalized = typeof language === "string" ? language.trim().toLowerCase() : "";
  if (SUPPORTED_DOCS_LANGUAGES.has(normalized)) {
    return normalized as "en" | "zh" | "ja" | "ko";
  }
  return "en";
}

function hasZipPathExtension(rawUrl?: string | null): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return /\.zip$/i.test(parsed.pathname);
  } catch {
    const withoutQueryOrHash = trimmed.split(/[?#]/, 1)[0] ?? "";
    return /\.zip$/i.test(withoutQueryOrHash);
  }
}

export function isZipPluginArchive({
  runtime,
  fileName,
  downloadUrl,
}: {
  runtime?: PluginRuntime | string | null;
  fileName?: string | null;
  downloadUrl?: string | null;
}): boolean {
  if (runtime === "python") return true;
  if (typeof fileName === "string" && /\.zip$/i.test(fileName.trim())) return true;
  return hasZipPathExtension(downloadUrl);
}

export function buildTurboismDocsUrl(language?: string | null, subPath?: string): string {
  const resolvedLanguage = normalizeDocsLanguage(language);
  const normalizedSubPath = typeof subPath === "string" ? subPath.trim().replace(/^\/+/, "") : "";
  return normalizedSubPath
    ? `${TURBOISM_DOCS_URL}/${resolvedLanguage}/${normalizedSubPath}`
    : `${TURBOISM_DOCS_URL}/${resolvedLanguage}`;
}

/**
 * The apex site (`turboism.dev`) does not serve `/<lang>` path routes; it
 * resolves locale from the shared `.turboism.dev` `turboism-language` cookie
 * and `Accept-Language`. Keep the root URL to avoid 404s across all locales.
 */
export function buildTurboismHomeUrl(language?: string | null): string {
  void normalizeDocsLanguage(language);
  return TURBOISM_HOME_URL;
}

export function runtimeBadgeClassName(runtime: PluginRuntime): string {
  if (runtime === "python") {
    return "border-sky-300 bg-sky-50 text-sky-900";
  }
  return "border-slate-200 bg-slate-50 text-slate-700";
}

export function trustBadgeClassName(trust: PluginTrust): string {
  if (trust === "official") {
    return "border-[var(--tb-border)] bg-[var(--tb-soft)] text-[var(--tb-violet)]";
  }
  return "border-amber-300 bg-amber-50 text-amber-900";
}

// "5.0.00" .. "5.3.04" -> "5.0–5.3"; a single major.minor stays as-is.
export function formatCubismRange(entry: { cubismVersions: string[] }): string | null {
  if (entry.cubismVersions.length === 0) return null;
  const minors = [...new Set(entry.cubismVersions.map((v) => v.split(".").slice(0, 2).join(".")))];
  return minors.length === 1 ? minors[0] : `${minors[0]}–${minors[minors.length - 1]}`;
}

export function PluginLikeButton({
  ref,
  actionLabel,
  formattedLikes,
  liked,
  liking,
  variant,
  onClick,
}: {
  ref?: Ref<HTMLButtonElement>;
  actionLabel: string;
  formattedLikes: string;
  liked: boolean;
  liking: boolean;
  variant: "card" | "detail";
  onClick: () => void;
}) {
  const isCard = variant === "card";

  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      disabled={liking}
      aria-pressed={liked}
      className={
        isCard
          ? `inline-flex min-h-6 min-w-6 items-center justify-center gap-1 rounded-full px-1.5 py-0.5 transition-colors cursor-pointer disabled:opacity-60 tb-focus-ring ${
              liked
                ? "text-rose-600 bg-rose-50 hover:bg-rose-100"
                : "text-[var(--tb-muted)] hover:text-rose-600 hover:bg-rose-50/70"
            }`
          : `inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 font-mono text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 tb-focus-ring ${
              liked
                ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                : "border-[var(--tb-border)] bg-white text-[var(--tb-muted)] hover:border-rose-300 hover:bg-rose-50/70 hover:text-rose-700"
            }`
      }
    >
      <Heart
        size={isCard ? 13 : 14}
        aria-hidden="true"
        className={`shrink-0 ${liked ? "fill-rose-500 text-rose-500" : ""}`}
      />
      <span className="sr-only">{actionLabel} </span>
      <span>{formattedLikes}</span>
    </button>
  );
}
