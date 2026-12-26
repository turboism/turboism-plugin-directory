/* eslint-disable @next/next/no-img-element */
"use client";

import { ArrowDown, ArrowUp, GripVertical, ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { type DragEvent, useRef, useState } from "react";
import { useLanguage } from "@/components/language-provider";
import type { PluginMediaItem, PluginMediaManifest } from "@/lib/directory";
import { withBasePath } from "@/lib/base-path.mjs";
import { getPluginMediaCopy } from "@/lib/i18n/plugin-media";
import { MAX_MEDIA_ALT_TEXT_CODE_POINTS, MAX_SCREENSHOTS } from "@/lib/media/manifest.mjs";

const ALLOWED_CLIENT_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_CLIENT_BYTES = 2 * 1024 * 1024; // 2 MiB

export interface PluginMediaManagerProps {
  pluginId?: string | null;
  value: PluginMediaManifest;
  onChange: (next: PluginMediaManifest) => void;
  disabled?: boolean;
}

export function serializeMediaManifestForApi(manifest: PluginMediaManifest) {
  return {
    cover: manifest.cover
      ? { mediaId: manifest.cover.mediaId, altText: manifest.cover.altText }
      : null,
    screenshots: manifest.screenshots.map((item) => ({
      mediaId: item.mediaId,
      altText: item.altText,
    })),
  };
}

export function isPluginMediaManifestDirty(
  initial: PluginMediaManifest,
  current: PluginMediaManifest,
): boolean {
  const initialCover = initial.cover
    ? `${initial.cover.mediaId}\0${initial.cover.altText.trim()}`
    : "";
  const currentCover = current.cover
    ? `${current.cover.mediaId}\0${current.cover.altText.trim()}`
    : "";
  if (initialCover !== currentCover) return true;
  if (initial.screenshots.length !== current.screenshots.length) return true;
  for (let i = 0; i < initial.screenshots.length; i += 1) {
    const a = initial.screenshots[i];
    const b = current.screenshots[i];
    if (a.mediaId !== b.mediaId || a.altText.trim() !== b.altText.trim()) {
      return true;
    }
  }
  return false;
}

/**
 * Reusable cover & screenshot uploader/manager used in both SubmitWizard
 * and PluginMetadataEditorModal. Supports drag-and-drop upload, reordering
 * (drag-and-drop + keyboard buttons), alt text editing, and removal.
 */
export function PluginMediaManager({
  pluginId = null,
  value,
  onChange,
  disabled = false,
}: PluginMediaManagerProps) {
  const { language } = useLanguage();
  const copy = getPluginMediaCopy(language);

  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const screenshotsInputRef = useRef<HTMLInputElement | null>(null);

  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingScreenshots, setUploadingScreenshots] = useState(false);
  const [coverDragActive, setCoverDragActive] = useState(false);
  const [shotsDragActive, setShotsDragActive] = useState(false);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const uploadSingleFile = async (
    file: File,
    role: "cover" | "screenshot",
  ): Promise<PluginMediaItem | null> => {
    if (file.type && !ALLOWED_CLIENT_TYPES.has(file.type.toLowerCase())) {
      setErrorMessage(copy.errorUnsupportedFormat);
      return null;
    }
    if (file.size > MAX_CLIENT_BYTES) {
      setErrorMessage(copy.errorFileTooLarge);
      return null;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("role", role);
    if (pluginId) {
      formData.append("pluginId", pluginId);
    }

    const response = await fetch(withBasePath("/api/submissions/media/upload"), {
      method: "POST",
      credentials: "same-origin",
      body: formData,
    });
    const payload = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      media?: PluginMediaItem;
      error?: { code?: string; message?: string };
    };

    if (!response.ok || !payload.ok || !payload.media) {
      const code = payload.error?.code;
      if (code === "unsupported_media_type") {
        setErrorMessage(copy.errorUnsupportedFormat);
      } else if (code === "media_file_too_large") {
        setErrorMessage(copy.errorFileTooLarge);
      } else {
        setErrorMessage(payload.error?.message || copy.errorUploadFailed);
      }
      return null;
    }

    return payload.media;
  };

  const handleCoverFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0 || disabled || uploadingCover) return;
    setErrorMessage(null);
    setUploadingCover(true);
    try {
      const uploaded = await uploadSingleFile(files[0], "cover");
      if (uploaded) {
        onChange({
          ...value,
          cover: {
            ...uploaded,
            altText: value.cover?.altText ?? uploaded.altText,
          },
        });
      }
    } catch {
      setErrorMessage(copy.errorUploadFailed);
    } finally {
      setUploadingCover(false);
    }
  };

  const handleScreenshotFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0 || disabled || uploadingScreenshots) return;
    const remainingSlots = MAX_SCREENSHOTS - value.screenshots.length;
    if (remainingSlots <= 0) {
      setErrorMessage(copy.errorTooManyScreenshots.replace("{max}", String(MAX_SCREENSHOTS)));
      return;
    }

    const fileArray = Array.from(files);
    if (fileArray.length > remainingSlots) {
      setErrorMessage(copy.errorTooManyScreenshots.replace("{max}", String(MAX_SCREENSHOTS)));
    } else {
      setErrorMessage(null);
    }

    const batch = fileArray.slice(0, remainingSlots);
    setUploadingScreenshots(true);
    try {
      const uploadedItems: PluginMediaItem[] = [];
      for (const file of batch) {
        const uploaded = await uploadSingleFile(file, "screenshot");
        if (uploaded) {
          uploadedItems.push(uploaded);
        }
      }
      if (uploadedItems.length > 0) {
        onChange({
          ...value,
          screenshots: [...value.screenshots, ...uploadedItems],
        });
      }
    } catch {
      setErrorMessage(copy.errorUploadFailed);
    } finally {
      setUploadingScreenshots(false);
    }
  };

  const moveScreenshot = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= value.screenshots.length || fromIndex === toIndex || disabled) {
      return;
    }
    const next = [...value.screenshots];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    onChange({ ...value, screenshots: next });
  };

  const removeScreenshot = (mediaId: string) => {
    if (disabled) return;
    onChange({
      ...value,
      screenshots: value.screenshots.filter((item) => item.mediaId !== mediaId),
    });
  };

  const updateScreenshotAlt = (mediaId: string, altText: string) => {
    if (disabled) return;
    onChange({
      ...value,
      screenshots: value.screenshots.map((item) =>
        item.mediaId === mediaId ? { ...item, altText } : item,
      ),
    });
  };

  const handleCoverDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setCoverDragActive(false);
    void handleCoverFiles(event.dataTransfer.files);
  };

  const handleShotsDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setShotsDragActive(false);
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      void handleScreenshotFiles(event.dataTransfer.files);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-[var(--tb-border)] bg-[var(--tb-paper)]/70 p-4">
      <div>
        <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--tb-ink)]">
          {copy.managerSectionTitle}
        </h4>
        <p className="mt-1 text-[11px] text-[var(--tb-muted)] leading-relaxed">
          {copy.managerSectionHint}
        </p>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
        >
          {errorMessage}
        </div>
      )}

      {/* Cover Thumbnail */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="text-xs font-medium text-[var(--tb-ink)]">{copy.coverLabel}</span>
            <p className="text-[11px] text-[var(--tb-muted)]">{copy.coverHint}</p>
          </div>
          <input
            ref={coverInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            disabled={disabled || uploadingCover}
            onChange={(event) => {
              void handleCoverFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={disabled || uploadingCover}
            onClick={() => coverInputRef.current?.click()}
            className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-50"
          >
            {uploadingCover ? (
              <Loader2 size={13} className="animate-spin" aria-hidden="true" />
            ) : (
              <Upload size={13} aria-hidden="true" />
            )}
            {uploadingCover
              ? copy.uploadingLabel
              : value.cover
                ? copy.coverReplaceButton
                : copy.coverUploadButton}
          </button>
        </div>

        {value.cover ? (
          <div className="flex flex-col sm:flex-row gap-3 rounded-xl border border-[var(--tb-border)] bg-white p-3">
            <div className="relative aspect-video w-full sm:w-44 shrink-0 overflow-hidden rounded-lg border border-[var(--tb-border)] bg-[var(--tb-paper)]">
              <img
                src={value.cover.url}
                alt={value.cover.altText || copy.coverLabel}
                width={value.cover.width}
                height={value.cover.height}
                className="h-full w-full object-cover"
              />
            </div>
            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-[var(--tb-muted)]">
                  {value.cover.width}×{value.cover.height}
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange({ ...value, cover: null })}
                  className="tb-focus-ring inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Trash2 size={12} aria-hidden="true" />
                  {copy.coverRemoveButton}
                </button>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[var(--tb-muted)]">
                  {copy.altTextLabel}
                </span>
                <input
                  type="text"
                  disabled={disabled}
                  maxLength={MAX_MEDIA_ALT_TEXT_CODE_POINTS}
                  value={value.cover.altText}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      cover: value.cover ? { ...value.cover, altText: event.target.value } : null,
                    })
                  }
                  placeholder={copy.altTextPlaceholder}
                  className="tb-focus-ring w-full rounded-lg border border-[var(--tb-border)] bg-[var(--tb-paper)] px-2.5 py-1.5 text-xs text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
                />
              </label>
            </div>
          </div>
        ) : (
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setCoverDragActive(true);
            }}
            onDragLeave={() => setCoverDragActive(false)}
            onDrop={handleCoverDrop}
            onClick={() => !disabled && !uploadingCover && coverInputRef.current?.click()}
            className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-5 text-center transition-colors cursor-pointer ${
              coverDragActive
                ? "border-[var(--tb-violet)] bg-[var(--tb-soft)]/70"
                : "border-[var(--tb-border)] bg-white hover:border-[var(--tb-violet)]/60"
            }`}
          >
            <ImagePlus size={18} className="text-[var(--tb-muted)]" aria-hidden="true" />
            <span className="text-xs text-[var(--tb-muted)]">{copy.screenshotsDropHint}</span>
          </div>
        )}
      </div>

      {/* Screenshots */}
      <div className="space-y-2 pt-2 border-t border-[var(--tb-border)]/70">
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="text-xs font-medium text-[var(--tb-ink)]">
              {copy.screenshotsLabel}{" "}
              <span className="font-mono text-[11px] text-[var(--tb-muted)]">
                ({value.screenshots.length}/{MAX_SCREENSHOTS})
              </span>
            </span>
            <p className="text-[11px] text-[var(--tb-muted)]">
              {copy.screenshotsHint.replace("{max}", String(MAX_SCREENSHOTS))}
            </p>
          </div>
          <input
            ref={screenshotsInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            className="hidden"
            disabled={
              disabled || uploadingScreenshots || value.screenshots.length >= MAX_SCREENSHOTS
            }
            onChange={(event) => {
              void handleScreenshotFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={
              disabled || uploadingScreenshots || value.screenshots.length >= MAX_SCREENSHOTS
            }
            onClick={() => screenshotsInputRef.current?.click()}
            className="tb-focus-ring inline-flex items-center gap-1.5 rounded-full border border-[var(--tb-border)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--tb-ink)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] transition-colors cursor-pointer disabled:opacity-50"
          >
            {uploadingScreenshots ? (
              <Loader2 size={13} className="animate-spin" aria-hidden="true" />
            ) : (
              <ImagePlus size={13} aria-hidden="true" />
            )}
            {uploadingScreenshots ? copy.uploadingLabel : copy.screenshotsUploadButton}
          </button>
        </div>

        {value.screenshots.length < MAX_SCREENSHOTS && (
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setShotsDragActive(true);
            }}
            onDragLeave={() => setShotsDragActive(false)}
            onDrop={handleShotsDrop}
            onClick={() =>
              !disabled && !uploadingScreenshots && screenshotsInputRef.current?.click()
            }
            className={`flex items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-3 text-xs text-[var(--tb-muted)] transition-colors cursor-pointer ${
              shotsDragActive
                ? "border-[var(--tb-violet)] bg-[var(--tb-soft)]/70"
                : "border-[var(--tb-border)] bg-white hover:border-[var(--tb-violet)]/60"
            }`}
          >
            <Upload size={14} aria-hidden="true" />
            <span>{copy.screenshotsDropHint}</span>
          </div>
        )}

        {value.screenshots.length > 0 && (
          <ul className="space-y-2">
            {value.screenshots.map((shot, idx) => (
              <li
                key={shot.mediaId}
                draggable={!disabled}
                onDragStart={() => setDraggedIndex(idx)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => {
                  if (draggedIndex !== null && draggedIndex !== idx) {
                    moveScreenshot(draggedIndex, idx);
                  }
                  setDraggedIndex(null);
                }}
                onDragEnd={() => setDraggedIndex(null)}
                className="flex flex-col sm:flex-row items-start sm:items-center gap-3 rounded-xl border border-[var(--tb-border)] bg-white p-2.5"
              >
                <div className="flex items-center gap-2 shrink-0">
                  <GripVertical
                    size={14}
                    className="text-[var(--tb-muted)] cursor-grab hidden sm:block"
                    aria-hidden="true"
                  />
                  <div className="relative h-14 w-24 overflow-hidden rounded-lg border border-[var(--tb-border)] bg-[var(--tb-paper)]">
                    <img
                      src={shot.url}
                      alt={shot.altText || `${copy.screenshotsLabel} ${idx + 1}`}
                      width={shot.width}
                      height={shot.height}
                      className="h-full w-full object-cover"
                    />
                  </div>
                </div>

                <div className="flex-1 min-w-0 w-full">
                  <input
                    type="text"
                    disabled={disabled}
                    maxLength={MAX_MEDIA_ALT_TEXT_CODE_POINTS}
                    aria-label={`${copy.altTextLabel} #${idx + 1}`}
                    value={shot.altText}
                    onChange={(event) => updateScreenshotAlt(shot.mediaId, event.target.value)}
                    placeholder={copy.altTextPlaceholder}
                    className="tb-focus-ring w-full rounded-lg border border-[var(--tb-border)] bg-[var(--tb-paper)] px-2.5 py-1.5 text-xs text-[var(--tb-ink)] focus:border-[var(--tb-violet)]"
                  />
                </div>

                <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                  <button
                    type="button"
                    disabled={disabled || idx === 0}
                    onClick={() => moveScreenshot(idx, idx - 1)}
                    aria-label={copy.moveUpLabel}
                    className="tb-focus-ring rounded-md border border-[var(--tb-border)] p-1.5 text-[var(--tb-muted)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] disabled:opacity-40 cursor-pointer"
                  >
                    <ArrowUp size={12} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={disabled || idx === value.screenshots.length - 1}
                    onClick={() => moveScreenshot(idx, idx + 1)}
                    aria-label={copy.moveDownLabel}
                    className="tb-focus-ring rounded-md border border-[var(--tb-border)] p-1.5 text-[var(--tb-muted)] hover:border-[var(--tb-violet)] hover:text-[var(--tb-violet)] disabled:opacity-40 cursor-pointer"
                  >
                    <ArrowDown size={12} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => removeScreenshot(shot.mediaId)}
                    aria-label={copy.removeImageLabel}
                    className="tb-focus-ring rounded-md border border-rose-200 p-1.5 text-rose-700 hover:bg-rose-50 disabled:opacity-40 cursor-pointer"
                  >
                    <Trash2 size={12} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
