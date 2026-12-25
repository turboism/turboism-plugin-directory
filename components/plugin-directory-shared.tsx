"use client";

import { Heart } from "lucide-react";
import type { PluginRuntime, PluginTrust } from "@/lib/directory";

export type FrameworkChannelHeads = Record<string, string>;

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
  actionLabel,
  formattedLikes,
  liked,
  liking,
  variant,
  onClick,
}: {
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
