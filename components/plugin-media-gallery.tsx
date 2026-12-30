"use client";

import { ChevronLeft, ChevronRight, Expand, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { Dialog, DialogClose, DialogLightboxContent, DialogTitle } from "@/components/ui/dialog";
import { LiveRegion } from "@/components/ui/live-region";
import { ResilientMediaImage } from "@/components/ui/resilient-media-image";
import type { PluginMediaItem, PluginMediaManifest } from "@/lib/directory";
import { getPluginMediaCopy } from "@/lib/i18n/plugin-media";

export interface PluginMediaGalleryProps {
  media?: PluginMediaManifest | null;
  pluginName: string;
}

export function PluginMediaGallery({ media, pluginName }: PluginMediaGalleryProps) {
  const { language } = useLanguage();
  const mediaCopy = getPluginMediaCopy(language);

  const items = useMemo<PluginMediaItem[]>(() => {
    if (!media) return [];
    const seen = new Set<string>();
    const list: PluginMediaItem[] = [];
    if (media.cover && !seen.has(media.cover.mediaId)) {
      seen.add(media.cover.mediaId);
      list.push(media.cover);
    }
    for (const shot of media.screenshots ?? []) {
      if (!seen.has(shot.mediaId)) {
        seen.add(shot.mediaId);
        list.push(shot);
      }
    }
    return list;
  }, [media]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [lightboxOpen, setLightboxOpenState] = useState(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");
  const [failedMainSrc, setFailedMainSrc] = useState<string | null>(null);
  const touchStartXRef = useRef<number | null>(null);
  const openTriggerRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const safeIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : 0;
  const activeItem = items[safeIndex] ?? null;
  const isMainImageFailed = Boolean(activeItem && failedMainSrc === activeItem.url);

  const setLightboxOpen = useCallback((open: boolean) => {
    setLightboxOpenState(open);
    setStatusAnnouncement("");
  }, []);

  const buildStatusAnnouncement = useCallback(
    (index: number) => {
      const item = items[index];
      if (!item) return "";
      const base = mediaCopy.imageStatusAnnouncement
        .replace("{index}", String(index + 1))
        .replace("{total}", String(items.length));
      const caption = item.altText?.trim();
      return caption ? `${base}: ${caption}` : base;
    },
    [items, mediaCopy.imageStatusAnnouncement],
  );

  const selectIndex = useCallback(
    (nextIndex: number) => {
      if (items.length <= 1) return;
      const normalized = ((nextIndex % items.length) + items.length) % items.length;
      if (normalized === safeIndex) return;
      setActiveIndex(normalized);
      setStatusAnnouncement(buildStatusAnnouncement(normalized));
    },
    [buildStatusAnnouncement, items.length, safeIndex],
  );

  const goPrev = useCallback(() => {
    selectIndex(safeIndex - 1);
  }, [safeIndex, selectIndex]);

  const goNext = useCallback(() => {
    selectIndex(safeIndex + 1);
  }, [safeIndex, selectIndex]);

  useEffect(() => {
    if (!lightboxOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrev();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [goNext, goPrev, lightboxOpen]);

  const handleRegionKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (lightboxOpen) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      goPrev();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      goNext();
    }
  };

  const handleTouchStart = (event: React.TouchEvent) => {
    touchStartXRef.current = event.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (event: React.TouchEvent) => {
    const startX = touchStartXRef.current;
    touchStartXRef.current = null;
    if (startX === null || items.length <= 1) return;
    const endX = event.changedTouches[0]?.clientX;
    if (typeof endX !== "number") return;
    const delta = endX - startX;
    if (Math.abs(delta) < 40) return;
    if (delta > 0) goPrev();
    else goNext();
  };

  if (!activeItem) {
    return null;
  }

  const counterText = mediaCopy.imageCounterLabel
    .replace("{index}", String(safeIndex + 1))
    .replace("{total}", String(items.length));
  const hasFooterBelowViewport = Boolean(activeItem.altText) || items.length > 1;

  return (
    <section
      aria-label={mediaCopy.galleryRegionLabel}
      onKeyDown={handleRegionKeyDown}
      className="mb-8 rounded-2xl border border-[var(--tb-border)] bg-white overflow-hidden"
    >
      <LiveRegion message={!lightboxOpen ? statusAnnouncement : ""} debounceMs={150} />
      <div
        className="relative aspect-video w-full bg-[var(--tb-paper)] overflow-hidden"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <ResilientMediaImage
          src={activeItem.url}
          alt={activeItem.altText || pluginName}
          width={activeItem.width}
          height={activeItem.height}
          decoding="async"
          allowRetry
          fallbackMessage={mediaCopy.imageLoadFailedMessage}
          retryLabel={mediaCopy.retryImageLabel}
          onErrorStateChange={(failed) => setFailedMainSrc(failed ? activeItem.url : null)}
          className="h-full w-full object-contain bg-[var(--tb-paper)]"
        />

        {!isMainImageFailed && (
          <button
            ref={openTriggerRef}
            type="button"
            onClick={() => setLightboxOpen(true)}
            aria-label={mediaCopy.openLightboxLabel}
            className={`tb-focus-ring-inset group absolute inset-0 block h-full w-full cursor-zoom-in ${
              hasFooterBelowViewport ? "rounded-t-2xl" : "rounded-2xl"
            }`}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-slate-900/75 px-2.5 py-1 text-[11px] font-medium text-white opacity-90 transition-opacity group-hover:opacity-100"
            >
              <Expand size={12} />
              {items.length > 1 && <span className="font-mono">{counterText}</span>}
            </span>
          </button>
        )}

        {items.length > 1 && (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label={mediaCopy.previousImageLabel}
              className="tb-focus-ring absolute left-3 top-1/2 z-10 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/30 bg-slate-900/70 text-white hover:bg-slate-900/90 transition-colors cursor-pointer"
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label={mediaCopy.nextImageLabel}
              className="tb-focus-ring absolute right-3 top-1/2 z-10 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/30 bg-slate-900/70 text-white hover:bg-slate-900/90 transition-colors cursor-pointer"
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      {activeItem.altText && (
        <p className="border-t border-[var(--tb-border)] bg-[var(--tb-paper)]/70 px-4 py-2.5 text-xs text-[var(--tb-muted)]">
          {activeItem.altText}
        </p>
      )}

      {items.length > 1 && (
        <div
          className="flex gap-2 overflow-x-auto border-t border-[var(--tb-border)] bg-white p-3"
          role="group"
          aria-label={mediaCopy.galleryHeading}
        >
          {items.map((item, idx) => {
            const isActive = idx === safeIndex;
            const thumbLabel = mediaCopy.thumbnailSelectLabel
              .replace("{index}", String(idx + 1))
              .replace("{total}", String(items.length));
            return (
              <button
                key={item.mediaId}
                type="button"
                aria-label={item.altText ? `${thumbLabel}: ${item.altText}` : thumbLabel}
                aria-pressed={isActive}
                onClick={() => selectIndex(idx)}
                className={`tb-focus-ring relative h-14 w-24 shrink-0 overflow-hidden rounded-lg border-2 transition-all cursor-pointer ${
                  isActive
                    ? "border-[var(--tb-violet)] ring-2 ring-[var(--tb-violet)]/25"
                    : "border-[var(--tb-border)] opacity-75 hover:opacity-100 hover:border-[var(--tb-violet)]/60"
                }`}
              >
                <ResilientMediaImage
                  src={item.url}
                  alt=""
                  width={item.width}
                  height={item.height}
                  loading="lazy"
                  decoding="async"
                  compact
                  allowRetry={false}
                  className="h-full w-full object-cover"
                />
              </button>
            );
          })}
        </div>
      )}

      <Dialog open={lightboxOpen} onOpenChange={setLightboxOpen}>
        <DialogLightboxContent
          initialFocus={closeButtonRef}
          finalFocus={openTriggerRef}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <DialogTitle className="sr-only">{mediaCopy.lightboxTitle}</DialogTitle>
          <LiveRegion message={lightboxOpen ? statusAnnouncement : ""} debounceMs={150} />
          <div className="pointer-events-none mb-3 flex w-full min-w-[min(18rem,88vw)] items-center justify-between gap-4 text-white">
            <span className="pointer-events-auto rounded-full bg-slate-900/75 px-2.5 py-1 font-mono text-xs text-white/90">
              {counterText}
            </span>
            <DialogClose
              ref={closeButtonRef}
              aria-label={mediaCopy.closeLightboxLabel}
              className="pointer-events-auto tb-focus-ring inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-white/10 text-white hover:bg-white/20 transition-colors cursor-pointer"
            >
              <X size={18} aria-hidden="true" />
            </DialogClose>
          </div>

          <div className="pointer-events-none relative flex max-h-[78vh] items-center justify-center">
            {items.length > 1 && (
              <button
                type="button"
                onClick={goPrev}
                aria-label={mediaCopy.previousImageLabel}
                className="pointer-events-auto tb-focus-ring absolute left-2 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-slate-900/80 text-white hover:bg-slate-900 transition-colors cursor-pointer"
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
            )}

            <ResilientMediaImage
              src={activeItem.url}
              alt={activeItem.altText || pluginName}
              width={activeItem.width}
              height={activeItem.height}
              tone="dark"
              allowRetry
              fallbackMessage={mediaCopy.imageLoadFailedMessage}
              retryLabel={mediaCopy.retryImageLabel}
              className="pointer-events-auto max-h-[76vh] max-w-[min(90vw,64rem)] rounded-xl object-contain shadow-2xl"
              fallbackClassName="pointer-events-auto aspect-video w-[min(36rem,88vw)] max-h-[76vh] rounded-xl shadow-2xl"
            />

            {items.length > 1 && (
              <button
                type="button"
                onClick={goNext}
                aria-label={mediaCopy.nextImageLabel}
                className="pointer-events-auto tb-focus-ring absolute right-2 z-10 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-slate-900/80 text-white hover:bg-slate-900 transition-colors cursor-pointer"
              >
                <ChevronRight size={20} aria-hidden="true" />
              </button>
            )}
          </div>

          {activeItem.altText && (
            <p className="pointer-events-auto mt-3 max-w-2xl rounded-lg bg-slate-950/60 px-3 py-1.5 text-center text-sm text-white/90">
              {activeItem.altText}
            </p>
          )}
        </DialogLightboxContent>
      </Dialog>
    </section>
  );
}
