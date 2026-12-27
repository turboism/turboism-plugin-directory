/* eslint-disable @next/next/no-img-element */
"use client";

import { ImageOff, RotateCw } from "lucide-react";
import { type ImgHTMLAttributes, type ReactNode, useEffect, useRef, useState } from "react";

export interface ResilientMediaImageFallbackContext {
  retry: () => void;
  retryCount: number;
}

export interface ResilientMediaImageProps extends Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  "src" | "onError" | "onLoad"
> {
  src: string;
  alt: string;
  /** Visual surface theme for the default fallback placeholder. */
  tone?: "light" | "dark";
  /** Use a compact layout suitable for small thumbnails (e.g. 96x56). */
  compact?: boolean;
  /** Whether to render a retry button in the default fallback state. */
  allowRetry?: boolean;
  /** Localized message shown in the non-compact fallback view. */
  fallbackMessage?: string;
  /** Localized label for the retry button (required when allowRetry is true). */
  retryLabel?: string;
  /** Additional classes applied to the default fallback container. */
  fallbackClassName?: string;
  /** Optional custom fallback renderer. */
  renderFallback?: (context: ResilientMediaImageFallbackContext) => ReactNode;
  /** Notified whenever the failed state transitions (e.g. on error, load, or retry). */
  onErrorStateChange?: (failed: boolean) => void;
  onError?: ImgHTMLAttributes<HTMLImageElement>["onError"];
  onLoad?: ImgHTMLAttributes<HTMLImageElement>["onLoad"];
}

function ResilientMediaImageInner({
  src,
  alt,
  tone = "light",
  compact = false,
  allowRetry = false,
  fallbackMessage,
  retryLabel,
  fallbackClassName = "",
  renderFallback,
  onErrorStateChange,
  onError,
  onLoad,
  className,
  ...imgProps
}: ResilientMediaImageProps) {
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const img = imgRef.current;
    if (!img || failed) return;
    if (img.complete && img.naturalWidth === 0) {
      queueMicrotask(() => {
        setFailed(true);
        onErrorStateChange?.(true);
      });
    }
  }, [failed, onErrorStateChange, retryCount]);

  const handleRetry = () => {
    setFailed(false);
    setRetryCount((count) => count + 1);
    onErrorStateChange?.(false);
  };

  if (failed) {
    if (renderFallback) {
      return <>{renderFallback({ retry: handleRetry, retryCount })}</>;
    }

    const surfaceClasses =
      tone === "dark"
        ? "bg-slate-900/90 text-white/80 border border-white/15"
        : "bg-[var(--tb-paper)] text-[var(--tb-muted)]";
    const buttonClasses =
      tone === "dark"
        ? "tb-focus-ring inline-flex items-center justify-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20 transition-colors cursor-pointer"
        : "tb-focus-ring inline-flex items-center justify-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer";

    if (compact) {
      return (
        <div
          data-resilient-media-fallback="true"
          className={`flex h-full w-full flex-col items-center justify-center gap-1 p-1 text-center ${surfaceClasses} ${fallbackClassName}`.trim()}
        >
          <ImageOff
            size={allowRetry ? 13 : 16}
            aria-hidden="true"
            className="shrink-0 opacity-75"
          />
          {allowRetry && retryLabel && (
            <button
              type="button"
              onClick={handleRetry}
              aria-label={retryLabel}
              className="tb-focus-ring inline-flex items-center justify-center gap-1 rounded-full border border-[var(--tb-border)] bg-white px-2 py-0.5 text-[10px] font-medium leading-tight text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer"
            >
              <RotateCw size={10} aria-hidden="true" />
              <span>{retryLabel}</span>
            </button>
          )}
        </div>
      );
    }

    return (
      <div
        data-resilient-media-fallback="true"
        className={`flex h-full w-full flex-col items-center justify-center gap-2.5 p-4 text-center ${surfaceClasses} ${fallbackClassName}`.trim()}
      >
        <ImageOff size={24} aria-hidden="true" className="shrink-0 opacity-75" />
        {fallbackMessage && <p className="text-xs leading-relaxed">{fallbackMessage}</p>}
        {allowRetry && retryLabel && (
          <button type="button" onClick={handleRetry} className={buttonClasses}>
            <RotateCw size={13} aria-hidden="true" />
            <span>{retryLabel}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <img
      ref={imgRef}
      key={`${src}#${retryCount}`}
      src={src}
      alt={alt}
      className={className}
      onError={(event) => {
        setFailed(true);
        onErrorStateChange?.(true);
        onError?.(event);
      }}
      onLoad={(event) => {
        if (failed) {
          setFailed(false);
        }
        onErrorStateChange?.(false);
        onLoad?.(event);
      }}
      {...imgProps}
    />
  );
}

/**
 * Shared resilient image primitive that gracefully falls back to a styled placeholder
 * on load failure, automatically resets state when `src` changes, and supports
 * controlled client-side retry without polling.
 */
export function ResilientMediaImage(props: ResilientMediaImageProps) {
  return <ResilientMediaImageInner key={props.src} {...props} />;
}
