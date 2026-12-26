/* eslint-disable @next/next/no-img-element */
"use client";

import { ChevronLeft, ChevronRight, Maximize2, X } from "lucide-react";
import {
  type KeyboardEvent,
  type TouchEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLanguage } from "@/components/language-provider";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { PluginMediaItem, PluginMediaManifest } from "@/lib/directory";
import { getPluginMediaCopy } from "@/lib/i18n/plugin-media";

const SWIPE_THRESHOLD_PX = 40;

export interface PluginMediaGalleryProps {
  media?: PluginMediaManifest | null;
  pluginName: string;
}

/**
 * Above-the-fold screenshot gallery with thumbnail selector, keyboard navigation,
 * touch swipe support, and an accessible full-screen lightbox modal.
 * Renders nothing when a plugin has no uploaded media.
 */
export function PluginMediaGallery({ media, pluginName }: PluginMediaGalleryProps) {
  const { language } = useLanguage();
  const mediaCopy = getPluginMediaCopy(language);

  const items: PluginMediaItem[] = useMemo(() => {
    if (!media) return [];
    const ordered: PluginMediaItem[] = [];
    const seen = new Set<string>();
    if (media.cover && !seen.has(media.cover.mediaId)) {
      seen.add(media.cover.mediaId);
      ordered.push(media.cover);
    }
    for (const shot of media.screenshots ?? []) {
      if (shot && !seen.has(shot.mediaId)) {
        seen.add(shot.mediaId);
        ordered.push(shot);
      }
    }
    return ordered;
  }, [media]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const touchStartXRef = useRef<number | null>(null);
  const stageTriggerRef = useRef<HTMLButtonElement | null>(null);

  const safeIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : 0;
  const activeItem = items[safeIndex] ?? null;

  const goPrev = useCallback(() => {
    if (items.length <= 1) return;
    setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
  }, [items.length]);

  const goNext = useCallback(() => {
    if (items.length <= 1) return;
    setActiveIndex((prev) => (prev + 1) % items.length);
  }, [items.length]);

  useEffect(() => {
    if (!lightboxOpen || items.length <= 1) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrev();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen, items.length, goPrev, goNext]);

  const handleRegionKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (items.length <= 1) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      goPrev();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      goNext();
    }
  };

  const handleTouchStart = (event: TouchEvent<HTMLElement>) => {
    touchStartXRef.current = event.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (event: TouchEvent<HTMLElement>) => {
    if (touchStartXRef.current === null || items.length <= 1) return;
    const endX = event.changedTouches[0]?.clientX ?? touchStartXRef.current;
    const delta = endX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(delta) >= SWIPE_THRESHOLD_PX) {
      if (delta > 0) {
        goPrev();
      } else {
        goNext();
      }
    }
  };

  if (!activeItem) {
    return null;
  }

  const activeAlt = activeItem.altText || `${pluginName} (${safeIndex + 1} / ${items.length})`;
  const counterLabel = mediaCopy.gallerySlideCounter
    .replace("{current}", String(safeIndex + 1))
    .replace("{total}", String(items.length));

  return (
    <section
      aria-label={mediaCopy.galleryRegionLabel}
      onKeyDown={handleRegionKeyDown}
      className="mb-8 rounded-2xl border border-[var(--tb-border)] bg-white p-3 sm:p-4 shadow-sm"
    >
      <div
        className="relative aspect-video w-full overflow-hidden rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)]"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <button
          ref={stageTriggerRef}
          type="button"
          onClick={() => setLightboxOpen(true)}
          aria-label={mediaCopy.galleryOpenLightbox}
          className="tb-focus-ring group relative block h-full w-full cursor-zoom-in"
        >
          <img
            src={activeItem.url}
            alt={activeAlt}
            width={activeItem.width}
            height={activeItem.height}
            decoding="async"
            className="h-full w-full object-contain transition-transform duration-200 group-hover:scale-[1.01]"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm opacity-85 group-hover:opacity-100 transition-opacity"
          >
            <Maximize2 size={12} />
            {items.length > 1 && <span className="font-mono">{counterLabel}</span>}
          </span>
        </button>

        {items.length > 1 && (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label={mediaCopy.galleryPrevious}
              className="tb-focus-ring absolute left-3 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white backdrop-blur-sm hover:bg-black/75 transition-colors cursor-pointer"
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label={mediaCopy.galleryNext}
              className="tb-focus-ring absolute right-3 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white backdrop-blur-sm hover:bg-black/75 transition-colors cursor-pointer"
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      {activeItem.altText && (
        <p className="mt-2.5 px-1 text-xs text-[var(--tb-muted)] leading-relaxed">
          {activeItem.altText}
        </p>
      )}

      {items.length > 1 && (
        <div
          role="list"
          aria-label={mediaCopy.galleryThumbnailsLabel}
          className="mt-3 flex items-center gap-2 overflow-x-auto pb-1"
        >
          {items.map((item, idx) => {
            const isSelected = idx === safeIndex;
            const thumbLabel = mediaCopy.gallerySelectSlide
              .replace("{index}", String(idx + 1))
              .replace("{total}", String(items.length));
            return (
              <button
                key={item.mediaId}
                type="button"
                role="listitem"
                aria-label={thumbLabel}
                aria-current={isSelected ? "true" : undefined}
                onClick={() => setActiveIndex(idx)}
                className={`tb-focus-ring relative h-14 w-24 shrink-0 overflow-hidden rounded-lg border-2 bg-[var(--tb-paper)] transition-all cursor-pointer ${
                  isSelected
                    ? "border-[var(--tb-violet)] ring-2 ring-[var(--tb-violet)]/25"
                    : "border-[var(--tb-border)] opacity-75 hover:opacity-100 hover:border-[var(--tb-violet)]/50"
                }`}
              >
                <img
                  src={item.url}
                  alt={item.altText || `${pluginName} thumbnail ${idx + 1}`}
                  width={item.width}
                  height={item.height}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              </button>
            );
          })}
        </div>
      )}

      <Dialog open={lightboxOpen} onOpenChange={setLightboxOpen}>
        <DialogContent
          finalFocus={stageTriggerRef}
          overlayClassName="bg-black/80 backdrop-blur-xs"
          viewportClassName="p-3 sm:p-6"
          className="max-w-5xl w-full border-white/15 bg-neutral-950/95 p-3 sm:p-4 text-white shadow-2xl"
        >
          <DialogTitle className="sr-only">
            {activeAlt} ({counterLabel})
          </DialogTitle>
          <div className="flex items-center justify-between gap-3 mb-2">
            <span className="font-mono text-xs text-white/75">{counterLabel}</span>
            <DialogClose
              aria-label={mediaCopy.galleryCloseLightbox}
              className="tb-focus-ring inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors cursor-pointer"
            >
              <X size={16} aria-hidden="true" />
            </DialogClose>
          </div>

          <div
            className="relative flex items-center justify-center min-h-[40vh] max-h-[78vh] overflow-hidden rounded-xl bg-black/50"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            <img
              src={activeItem.url}
              alt={activeAlt}
              width={activeItem.width}
              height={activeItem.height}
              decoding="async"
              className="max-h-[76vh] max-w-full w-auto h-auto object-contain"
            />

            {items.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label={mediaCopy.galleryPrevious}
                  className="tb-focus-ring absolute left-3 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/65 text-white hover:bg-black/85 transition-colors cursor-pointer"
                >
                  <ChevronLeft size={20} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={goNext}
                  aria-label={mediaCopy.galleryNext}
                  className="tb-focus-ring absolute right-3 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/65 text-white hover:bg-black/85 transition-colors cursor-pointer"
                >
                  <ChevronRight size={20} aria-hidden="true" />
                </button>
              </>
            )}
          </div>

          {activeItem.altText && (
            <p className="mt-2.5 text-center text-xs sm:text-sm text-white/85 leading-relaxed">
              {activeItem.altText}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
