"use client";

import { ArrowDown, ArrowUp, GripVertical, ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import { ResilientMediaImage } from "@/components/ui/resilient-media-image";
import { StatusBanner } from "@/components/ui/status-banner";
import { withBasePath } from "@/lib/base-path.mjs";
import { getPluginMediaCopy, resolveMediaUploadErrorMessage } from "@/lib/i18n/plugin-media";
import {
  MAX_ALT_TEXT_CODE_POINTS,
  MAX_MEDIA_IMAGE_BYTES,
  MAX_SCREENSHOTS,
  type PluginMediaItem,
  type PluginMediaManifest,
} from "@/lib/media/media-manifest.mjs";

const ALLOWED_CLIENT_MIME_TYPES = new Set(["image/png", "image/webp", "image/jpeg"]);

export interface PluginMediaManagerProps {
  value: PluginMediaManifest;
  onChange: (next: PluginMediaManifest) => void;
  pluginId?: string;
  disabled?: boolean;
}

interface UploadApiResponse {
  ok?: boolean;
  media?: {
    mediaId: string;
    url: string;
    contentType: string;
    width: number;
    height: number;
    sha256: string;
    byteSize: number;
  };
  error?: {
    code?: string;
    message?: string;
  };
}

type PendingFocusTarget =
  | { kind: "cover-upload" }
  | { kind: "screenshots-upload" }
  | { kind: "screenshot-action"; mediaId: string; action: "up" | "down" | "remove" };

export function PluginMediaManager({
  value,
  onChange,
  pluginId,
  disabled = false,
}: PluginMediaManagerProps) {
  const { language } = useLanguage();
  const mediaCopy = getPluginMediaCopy(language);
  const idPrefix = useId();

  const [uploadingTarget, setUploadingTarget] = useState<"cover" | "screenshots" | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [coverDragOver, setCoverDragOver] = useState(false);
  const [shotsDragOver, setShotsDragOver] = useState(false);
  const [draggingShotIndex, setDraggingShotIndex] = useState<number | null>(null);
  const [liveStatus, setLiveStatus] = useState<{ seq: number; text: string }>({
    seq: 0,
    text: "",
  });

  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const shotsInputRef = useRef<HTMLInputElement | null>(null);
  const coverUploadButtonRef = useRef<HTMLButtonElement | null>(null);
  const shotsUploadButtonRef = useRef<HTMLButtonElement | null>(null);
  const moveUpButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const moveDownButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const removeButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusRef = useRef<PendingFocusTarget | null>(null);

  const announce = (text: string) => {
    setLiveStatus((prev) => ({ seq: prev.seq + 1, text }));
  };

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    if (disabled) {
      pendingFocusRef.current = null;
      return;
    }

    let target: HTMLButtonElement | null = null;
    if (pending.kind === "cover-upload") {
      if (value.cover) return;
      target = coverUploadButtonRef.current;
    } else if (pending.kind === "screenshots-upload") {
      if (value.screenshots.length > 0) return;
      target = shotsUploadButtonRef.current;
    } else {
      const refMap =
        pending.action === "up"
          ? moveUpButtonRefs.current
          : pending.action === "down"
            ? moveDownButtonRefs.current
            : removeButtonRefs.current;
      target = refMap.get(pending.mediaId) ?? null;
    }

    if (target && !target.disabled) {
      target.focus();
      pendingFocusRef.current = null;
    } else if (
      pending.kind === "screenshot-action" &&
      !value.screenshots.some((shot) => shot.mediaId === pending.mediaId)
    ) {
      pendingFocusRef.current = null;
    }
  }, [value.cover, value.screenshots, disabled]);

  const uploadSingleFile = async (
    file: File,
    kind: "cover" | "screenshot",
    sortOrder: number,
  ): Promise<PluginMediaItem | null> => {
    if (file.type && !ALLOWED_CLIENT_MIME_TYPES.has(file.type)) {
      setErrorMessage(mediaCopy.invalidFileTypeError);
      return null;
    }
    if (file.size > MAX_MEDIA_IMAGE_BYTES) {
      setErrorMessage(mediaCopy.fileTooLargeError);
      return null;
    }

    const formData = new FormData();
    formData.append("file", file);
    if (pluginId) {
      formData.append("pluginId", pluginId);
    }

    const response = await fetch(withBasePath("/api/media/upload"), {
      method: "POST",
      credentials: "same-origin",
      body: formData,
    });
    const payload = (await response.json().catch(() => ({}))) as UploadApiResponse;
    if (!response.ok || !payload.ok || !payload.media) {
      setErrorMessage(resolveMediaUploadErrorMessage(mediaCopy, payload.error?.code));
      return null;
    }

    return {
      mediaId: payload.media.mediaId,
      url: payload.media.url,
      kind,
      contentType: payload.media.contentType,
      width: payload.media.width,
      height: payload.media.height,
      sha256: payload.media.sha256,
      altText: "",
      sortOrder,
    };
  };

  const handleCoverFiles = async (files: FileList | File[]) => {
    if (disabled || uploadingTarget) return;
    const file = files[0];
    if (!file) return;
    setErrorMessage(null);
    setUploadingTarget("cover");
    try {
      const uploaded = await uploadSingleFile(file, "cover", 0);
      if (uploaded) {
        onChange({
          ...value,
          cover: {
            ...uploaded,
            altText: value.cover?.altText ?? "",
          },
        });
      }
    } catch {
      setErrorMessage(mediaCopy.uploadFailedError);
    } finally {
      setUploadingTarget(null);
      if (coverInputRef.current) coverInputRef.current.value = "";
    }
  };

  const handleScreenshotFiles = async (files: FileList | File[]) => {
    if (disabled || uploadingTarget) return;
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;

    const remaining = MAX_SCREENSHOTS - value.screenshots.length;
    if (remaining <= 0) {
      setErrorMessage(mediaCopy.maxScreenshotsError);
      return;
    }

    setErrorMessage(null);
    setUploadingTarget("screenshots");
    try {
      const selected = fileArray.slice(0, remaining);
      if (fileArray.length > remaining) {
        setErrorMessage(mediaCopy.maxScreenshotsError);
      }
      const nextScreenshots = [...value.screenshots];
      for (const file of selected) {
        const uploaded = await uploadSingleFile(file, "screenshot", nextScreenshots.length);
        if (uploaded) {
          nextScreenshots.push(uploaded);
        }
      }
      onChange({
        ...value,
        screenshots: nextScreenshots.map((item, idx) => ({ ...item, sortOrder: idx })),
      });
    } catch {
      setErrorMessage(mediaCopy.uploadFailedError);
    } finally {
      setUploadingTarget(null);
      if (shotsInputRef.current) shotsInputRef.current.value = "";
    }
  };

  const removeCover = () => {
    if (disabled || uploadingTarget || !value.cover) return;
    pendingFocusRef.current = { kind: "cover-upload" };
    announce(mediaCopy.coverRemovedAnnouncement);
    onChange({ ...value, cover: null });
  };

  const moveScreenshot = (fromIndex: number, toIndex: number, trigger?: "up" | "down") => {
    if (
      disabled ||
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= value.screenshots.length ||
      toIndex >= value.screenshots.length
    ) {
      return;
    }
    const next = [...value.screenshots];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    if (trigger) {
      const nextAction =
        toIndex === 0 && trigger === "up"
          ? "down"
          : toIndex === next.length - 1 && trigger === "down"
            ? "up"
            : trigger;
      pendingFocusRef.current = {
        kind: "screenshot-action",
        mediaId: moved.mediaId,
        action: nextAction,
      };
    }
    announce(
      mediaCopy.screenshotMovedAnnouncement
        .replace("{from}", String(fromIndex + 1))
        .replace("{to}", String(toIndex + 1))
        .replace("{total}", String(next.length)),
    );
    onChange({
      ...value,
      screenshots: next.map((item, idx) => ({ ...item, sortOrder: idx })),
    });
  };

  const removeScreenshot = (index: number) => {
    if (disabled || index < 0 || index >= value.screenshots.length) return;
    const next = value.screenshots
      .filter((_, idx) => idx !== index)
      .map((item, idx) => ({ ...item, sortOrder: idx }));
    if (next.length > 0) {
      const focusTarget = next[Math.min(index, next.length - 1)];
      pendingFocusRef.current = {
        kind: "screenshot-action",
        mediaId: focusTarget.mediaId,
        action: "remove",
      };
    } else {
      pendingFocusRef.current = { kind: "screenshots-upload" };
    }
    announce(
      mediaCopy.screenshotRemovedAnnouncement
        .replace("{index}", String(index + 1))
        .replace("{remaining}", String(next.length)),
    );
    onChange({ ...value, screenshots: next });
  };

  const updateScreenshotAlt = (index: number, altText: string) => {
    if (disabled) return;
    const next = value.screenshots.map((item, idx) =>
      idx === index ? { ...item, altText } : item,
    );
    onChange({ ...value, screenshots: next });
  };

  const remainingShots = Math.max(0, MAX_SCREENSHOTS - value.screenshots.length);
  const screenshotsHeading = mediaCopy.screenshotsHeading
    .replace("{count}", String(value.screenshots.length))
    .replace("{max}", String(MAX_SCREENSHOTS));
  const screenshotsDropLabel = mediaCopy.screenshotsDropLabel.replace(
    "{remaining}",
    String(remainingShots),
  );

  const coverAltInputId = `${idPrefix}-cover-alt`;

  return (
    <div className="space-y-4 rounded-xl border border-[var(--tb-border)] bg-white p-4">
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        <span key={liveStatus.seq}>{liveStatus.text}</span>
      </div>
      <div className="space-y-1">
        <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-ink)]">
          {mediaCopy.sectionTitle}
        </h4>
        <p className="text-[11px] leading-relaxed text-[var(--tb-muted)]">
          {mediaCopy.sectionHint}
        </p>
      </div>

      {errorMessage && (
        <StatusBanner
          tone="error"
          className="p-3 text-xs"
          onDismiss={() => setErrorMessage(null)}
          dismissLabel={mediaCopy.dismissErrorLabel}
        >
          <span>{errorMessage}</span>
        </StatusBanner>
      )}

      {/* Cover Thumbnail Slot */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="block text-xs font-semibold text-[var(--tb-ink)]">
              {mediaCopy.coverHeading}
            </span>
            <span className="block text-[11px] text-[var(--tb-muted)]">{mediaCopy.coverHint}</span>
          </div>
          {value.cover && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={disabled || Boolean(uploadingTarget)}
                onClick={() => coverInputRef.current?.click()}
                className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-[var(--tb-border)] bg-white px-2.5 py-1 text-[11px] font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Upload size={11} aria-hidden="true" />
                {mediaCopy.coverReplaceButton}
              </button>
              <button
                type="button"
                disabled={disabled || Boolean(uploadingTarget)}
                onClick={removeCover}
                className="tb-focus-ring inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Trash2 size={11} aria-hidden="true" />
                {mediaCopy.coverRemoveButton}
              </button>
            </div>
          )}
        </div>

        <input
          ref={coverInputRef}
          type="file"
          accept="image/png,image/webp,image/jpeg"
          className="hidden"
          disabled={disabled || Boolean(uploadingTarget)}
          onChange={(event) => {
            if (event.target.files) {
              void handleCoverFiles(event.target.files);
            }
          }}
        />

        {value.cover ? (
          <div className="space-y-2 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)] p-3">
            <div className="aspect-video w-full max-w-sm overflow-hidden rounded-lg border border-[var(--tb-border)] bg-white">
              <ResilientMediaImage
                src={value.cover.url}
                alt={value.cover.altText || mediaCopy.coverHeading}
                width={value.cover.width}
                height={value.cover.height}
                allowRetry
                fallbackMessage={mediaCopy.imageLoadFailedMessage}
                retryLabel={mediaCopy.retryImageLabel}
                className="h-full w-full object-cover"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor={coverAltInputId}
                className="block text-[11px] font-medium text-[var(--tb-muted)]"
              >
                {mediaCopy.coverAltLabel}
              </label>
              <input
                id={coverAltInputId}
                type="text"
                maxLength={MAX_ALT_TEXT_CODE_POINTS}
                disabled={disabled}
                value={value.cover.altText}
                onChange={(event) =>
                  onChange({
                    ...value,
                    cover: value.cover ? { ...value.cover, altText: event.target.value } : null,
                  })
                }
                placeholder={mediaCopy.coverAltPlaceholder}
                className="tb-focus-ring w-full rounded-lg border border-[var(--tb-border)] bg-white px-3 py-1.5 text-xs text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
              />
            </div>
          </div>
        ) : (
          <button
            ref={coverUploadButtonRef}
            type="button"
            disabled={disabled || Boolean(uploadingTarget)}
            onClick={() => coverInputRef.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              if (!disabled) setCoverDragOver(true);
            }}
            onDragLeave={() => setCoverDragOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setCoverDragOver(false);
              if (event.dataTransfer.files?.length) {
                void handleCoverFiles(event.dataTransfer.files);
              }
            }}
            className={`tb-focus-ring flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors cursor-pointer disabled:opacity-50 ${
              coverDragOver
                ? "border-[var(--tb-violet)] bg-[var(--tb-soft)]/70"
                : "border-[var(--tb-border)] bg-[var(--tb-paper)] hover:border-[var(--tb-violet)]/60"
            }`}
          >
            {uploadingTarget === "cover" ? (
              <Loader2 size={18} className="animate-spin text-[var(--tb-violet)]" />
            ) : (
              <ImagePlus size={18} className="text-[var(--tb-violet)]" aria-hidden="true" />
            )}
            <span className="text-xs font-medium text-[var(--tb-ink)]">
              {uploadingTarget === "cover" ? mediaCopy.uploadingLabel : mediaCopy.coverDropLabel}
            </span>
          </button>
        )}
      </div>

      {/* Screenshots List */}
      <div className="space-y-2.5 pt-2 border-t border-[var(--tb-border)]">
        <div>
          <span className="block text-xs font-semibold text-[var(--tb-ink)]">
            {screenshotsHeading}
          </span>
          <span className="block text-[11px] text-[var(--tb-muted)]">
            {mediaCopy.screenshotsHint}{" "}
            {value.screenshots.length > 1 ? mediaCopy.dragReorderHint : ""}
          </span>
        </div>

        <input
          ref={shotsInputRef}
          type="file"
          multiple
          accept="image/png,image/webp,image/jpeg"
          className="hidden"
          disabled={disabled || Boolean(uploadingTarget) || remainingShots === 0}
          onChange={(event) => {
            if (event.target.files) {
              void handleScreenshotFiles(event.target.files);
            }
          }}
        />

        {value.screenshots.length > 0 && (
          <ul className="space-y-2.5">
            {value.screenshots.map((shot, idx) => {
              const shotNumber = String(idx + 1);
              const shotAltInputId = `${idPrefix}-shot-alt-${shot.mediaId}`;
              return (
                <li
                  key={shot.mediaId}
                  draggable={!disabled}
                  onDragStart={() => setDraggingShotIndex(idx)}
                  onDragOver={(event) => {
                    event.preventDefault();
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (draggingShotIndex !== null && draggingShotIndex !== idx) {
                      moveScreenshot(draggingShotIndex, idx);
                    }
                    setDraggingShotIndex(null);
                  }}
                  onDragEnd={() => setDraggingShotIndex(null)}
                  className={`flex flex-col sm:flex-row items-start sm:items-center gap-3 rounded-xl border p-2.5 transition-colors ${
                    draggingShotIndex === idx
                      ? "border-[var(--tb-violet)] bg-[var(--tb-soft)]/50"
                      : "border-[var(--tb-border)] bg-[var(--tb-paper)]"
                  }`}
                >
                  <div className="flex items-center gap-2 shrink-0">
                    <GripVertical
                      size={15}
                      className="text-[var(--tb-muted)] cursor-grab shrink-0"
                      aria-hidden="true"
                    />
                    <div className="h-14 w-24 overflow-hidden rounded-lg border border-[var(--tb-border)] bg-white">
                      <ResilientMediaImage
                        src={shot.url}
                        alt={shot.altText || `Screenshot ${idx + 1}`}
                        width={shot.width}
                        height={shot.height}
                        compact
                        allowRetry
                        retryLabel={mediaCopy.retryImageLabel}
                        className="h-full w-full object-cover"
                      />
                    </div>
                  </div>

                  <div className="flex-1 w-full min-w-0 space-y-1">
                    <label
                      htmlFor={shotAltInputId}
                      className="block text-[11px] font-medium text-[var(--tb-muted)]"
                    >
                      {mediaCopy.screenshotAltLabel.replace("{index}", shotNumber)}
                    </label>
                    <input
                      id={shotAltInputId}
                      type="text"
                      maxLength={MAX_ALT_TEXT_CODE_POINTS}
                      disabled={disabled}
                      value={shot.altText}
                      onChange={(event) => updateScreenshotAlt(idx, event.target.value)}
                      placeholder={mediaCopy.screenshotAltPlaceholder}
                      className="tb-focus-ring w-full rounded-lg border border-[var(--tb-border)] bg-white px-2.5 py-1.5 text-xs text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
                    />
                  </div>

                  <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                    <button
                      ref={(node) => {
                        if (node) {
                          moveUpButtonRefs.current.set(shot.mediaId, node);
                        } else {
                          moveUpButtonRefs.current.delete(shot.mediaId);
                        }
                      }}
                      type="button"
                      disabled={disabled || idx === 0}
                      onClick={() => moveScreenshot(idx, idx - 1, "up")}
                      aria-label={mediaCopy.moveUpLabel.replace("{index}", shotNumber)}
                      className="tb-focus-ring inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--tb-border)] bg-white text-[var(--tb-muted)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] disabled:opacity-40 cursor-pointer"
                    >
                      <ArrowUp size={13} aria-hidden="true" />
                    </button>
                    <button
                      ref={(node) => {
                        if (node) {
                          moveDownButtonRefs.current.set(shot.mediaId, node);
                        } else {
                          moveDownButtonRefs.current.delete(shot.mediaId);
                        }
                      }}
                      type="button"
                      disabled={disabled || idx === value.screenshots.length - 1}
                      onClick={() => moveScreenshot(idx, idx + 1, "down")}
                      aria-label={mediaCopy.moveDownLabel.replace("{index}", shotNumber)}
                      className="tb-focus-ring inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--tb-border)] bg-white text-[var(--tb-muted)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] disabled:opacity-40 cursor-pointer"
                    >
                      <ArrowDown size={13} aria-hidden="true" />
                    </button>
                    <button
                      ref={(node) => {
                        if (node) {
                          removeButtonRefs.current.set(shot.mediaId, node);
                        } else {
                          removeButtonRefs.current.delete(shot.mediaId);
                        }
                      }}
                      type="button"
                      disabled={disabled}
                      onClick={() => removeScreenshot(idx)}
                      aria-label={mediaCopy.removeImageLabel.replace("{index}", shotNumber)}
                      className="tb-focus-ring inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-40 cursor-pointer"
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {remainingShots > 0 && (
          <button
            ref={shotsUploadButtonRef}
            type="button"
            disabled={disabled || Boolean(uploadingTarget)}
            onClick={() => shotsInputRef.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              if (!disabled) setShotsDragOver(true);
            }}
            onDragLeave={() => setShotsDragOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setShotsDragOver(false);
              if (event.dataTransfer.files?.length) {
                void handleScreenshotFiles(event.dataTransfer.files);
              }
            }}
            className={`tb-focus-ring flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors cursor-pointer disabled:opacity-50 ${
              shotsDragOver
                ? "border-[var(--tb-violet)] bg-[var(--tb-soft)]/70"
                : "border-[var(--tb-border)] bg-[var(--tb-paper)] hover:border-[var(--tb-violet)]/60"
            }`}
          >
            {uploadingTarget === "screenshots" ? (
              <Loader2 size={18} className="animate-spin text-[var(--tb-violet)]" />
            ) : (
              <ImagePlus size={18} className="text-[var(--tb-violet)]" aria-hidden="true" />
            )}
            <span className="text-xs font-medium text-[var(--tb-ink)]">
              {uploadingTarget === "screenshots" ? mediaCopy.uploadingLabel : screenshotsDropLabel}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
