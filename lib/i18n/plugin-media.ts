import type { Language } from "@/components/language-provider";

export const MEDIA_UPLOAD_ERROR_CODES = [
  "unauthorized",
  "csrf_origin_mismatch",
  "invalid_media_upload",
  "missing_media_file",
  "image_too_large",
  "not_plugin_owner",
  "empty_image",
  "unsupported_image_format",
  "invalid_image_dimensions",
  "image_dimensions_too_small",
  "image_dimensions_too_large",
  "corrupt_image",
  "media_upload_failed",
] as const;

export type MediaUploadErrorCode = (typeof MEDIA_UPLOAD_ERROR_CODES)[number];

export interface PluginMediaCopy {
  // Gallery & Lightbox
  galleryHeading: string;
  galleryRegionLabel: string;
  openLightboxLabel: string;
  closeLightboxLabel: string;
  previousImageLabel: string;
  nextImageLabel: string;
  thumbnailSelectLabel: string;
  imageCounterLabel: string;
  imageStatusAnnouncement: string;
  lightboxTitle: string;
  imageLoadFailedMessage: string;
  retryImageLabel: string;

  // Media Manager (SubmitWizard & PluginMetadataEditorModal)
  sectionTitle: string;
  sectionHint: string;
  coverHeading: string;
  coverHint: string;
  coverDropLabel: string;
  coverReplaceButton: string;
  coverRemoveButton: string;
  coverAltLabel: string;
  coverAltPlaceholder: string;
  screenshotsHeading: string;
  screenshotsHint: string;
  screenshotsDropLabel: string;
  screenshotAltLabel: string;
  screenshotAltPlaceholder: string;
  moveUpLabel: string;
  moveDownLabel: string;
  removeImageLabel: string;
  coverRemovedAnnouncement: string;
  screenshotMovedAnnouncement: string;
  screenshotRemovedAnnouncement: string;
  uploadingLabel: string;
  dismissErrorLabel: string;
  invalidFileTypeError: string;
  fileTooLargeError: string;
  maxScreenshotsError: string;
  uploadFailedError: string;
  uploadErrors: Record<MediaUploadErrorCode, string>;
  dragReorderHint: string;
}

const pluginMediaCopy: Record<Language, PluginMediaCopy> = {
  en: {
    galleryHeading: "Screenshots",
    galleryRegionLabel: "Plugin screenshot gallery",
    openLightboxLabel: "Open full-size image preview",
    closeLightboxLabel: "Close image preview",
    previousImageLabel: "Previous image",
    nextImageLabel: "Next image",
    thumbnailSelectLabel: "View image {index} of {total}",
    imageCounterLabel: "{index} / {total}",
    imageStatusAnnouncement: "Showing image {index} of {total}",
    lightboxTitle: "Image preview",
    imageLoadFailedMessage: "Image failed to load.",
    retryImageLabel: "Retry",

    sectionTitle: "Cover & Screenshots (optional)",
    sectionHint:
      "Upload PNG, WebP, or JPEG images (up to 2 MiB each). EXIF metadata is stripped automatically. Hosted on the directory origin—no GitHub repository required.",
    coverHeading: "Cover thumbnail (16:9 recommended)",
    coverHint: "Shown on directory listing cards and social share previews.",
    coverDropLabel: "Drop a cover image here or click to upload",
    coverReplaceButton: "Replace cover",
    coverRemoveButton: "Remove cover",
    coverAltLabel: "Cover image alt text",
    coverAltPlaceholder: "Describe the cover image for accessibility (optional)",
    screenshotsHeading: "Screenshots ({count} / {max})",
    screenshotsHint: "Displayed in the above-the-fold gallery on the plugin detail page.",
    screenshotsDropLabel: "Drop up to {remaining} screenshot(s) here or click to upload",
    screenshotAltLabel: "Screenshot {index} alt text",
    screenshotAltPlaceholder: "Caption / alt text (optional)",
    moveUpLabel: "Move screenshot {index} earlier",
    moveDownLabel: "Move screenshot {index} later",
    removeImageLabel: "Remove screenshot {index}",
    coverRemovedAnnouncement: "Cover image removed.",
    screenshotMovedAnnouncement: "Moved screenshot from position {from} to {to} of {total}.",
    screenshotRemovedAnnouncement:
      "Removed screenshot {index}. {remaining} screenshot(s) remaining.",
    uploadingLabel: "Uploading image...",
    dismissErrorLabel: "Dismiss error message",
    invalidFileTypeError: "Only PNG, WebP, and JPEG static images are supported.",
    fileTooLargeError: "Image exceeds the 2 MiB maximum size limit.",
    maxScreenshotsError: "You can attach at most 6 screenshots.",
    uploadFailedError: "Failed to upload image. Please try again.",
    uploadErrors: {
      unauthorized: "Authentication required or session expired. Please sign in again.",
      csrf_origin_mismatch: "Same-origin check failed. Reload the page and retry.",
      invalid_media_upload: "Invalid image upload request. Please try again.",
      missing_media_file: "No image file was received. Please select an image and try again.",
      image_too_large: "Image exceeds the 2 MiB maximum size limit.",
      not_plugin_owner: "You do not have permission to upload media for this plugin.",
      empty_image: "The selected image file is empty.",
      unsupported_image_format: "Only PNG, WebP, and JPEG static images are supported.",
      invalid_image_dimensions: "Could not read valid image dimensions.",
      image_dimensions_too_small: "Image dimensions must be at least 64×64 pixels.",
      image_dimensions_too_large: "Image dimensions must not exceed 4096×4096 pixels.",
      corrupt_image: "The image file appears to be corrupted or incomplete.",
      media_upload_failed: "Failed to store the uploaded image. Please try again.",
    },
    dragReorderHint: "Drag cards or use arrow buttons to reorder.",
  },
  zh: {
    galleryHeading: "界面截图",
    galleryRegionLabel: "插件截图画廊",
    openLightboxLabel: "放大查看原图",
    closeLightboxLabel: "关闭图片预览",
    previousImageLabel: "上一张图片",
    nextImageLabel: "下一张图片",
    thumbnailSelectLabel: "查看第 {index} 张图片（共 {total} 张）",
    imageCounterLabel: "{index} / {total}",
    imageStatusAnnouncement: "当前显示第 {index} 张图片，共 {total} 张",
    lightboxTitle: "图片大图预览",
    imageLoadFailedMessage: "图片加载失败。",
    retryImageLabel: "重试",

    sectionTitle: "封面与截图（可选）",
    sectionHint:
      "支持上传 PNG、WebP 或 JPEG 静态图片（单张不超过 2 MiB），服务端将自动剥离 EXIF 信息并托管至同源域名，无需 GitHub 仓库。",
    coverHeading: "封面缩略图（建议 16:9）",
    coverHint: "用于目录列表卡片预览与社交分享卡片大图。",
    coverDropLabel: "拖拽封面图到此处，或点击上传",
    coverReplaceButton: "替换封面",
    coverRemoveButton: "移除封面",
    coverAltLabel: "封面图替代文本",
    coverAltPlaceholder: "填写封面图的无障碍说明文字（可选）",
    screenshotsHeading: "功能截图（{count} / {max}）",
    screenshotsHint: "展示在插件详情页首屏的截图画廊中。",
    screenshotsDropLabel: "拖拽图片到此处，或点击上传（还可添加 {remaining} 张）",
    screenshotAltLabel: "第 {index} 张截图替代文本",
    screenshotAltPlaceholder: "填写图片说明 / Alt 文本（可选）",
    moveUpLabel: "前移第 {index} 张截图",
    moveDownLabel: "后移第 {index} 张截图",
    removeImageLabel: "删除第 {index} 张截图",
    coverRemovedAnnouncement: "已移除封面图。",
    screenshotMovedAnnouncement: "已将截图从第 {from} 位移至第 {to} 位（共 {total} 张）。",
    screenshotRemovedAnnouncement: "已删除第 {index} 张截图，剩余 {remaining} 张。",
    uploadingLabel: "正在上传图片...",
    dismissErrorLabel: "关闭错误提示",
    invalidFileTypeError: "仅支持 PNG、WebP 或 JPEG 静态图片。",
    fileTooLargeError: "单张图片大小不能超过 2 MiB。",
    maxScreenshotsError: "每个插件最多可上传 6 张截图。",
    uploadFailedError: "图片上传失败，请稍后重试。",
    uploadErrors: {
      unauthorized: "登录状态已失效或尚未登录，请重新登录后再试。",
      csrf_origin_mismatch: "同源请求校验失败，请刷新页面后重试。",
      invalid_media_upload: "图片上传请求格式无效，请重试。",
      missing_media_file: "未检测到上传的图片文件，请重新选择图片。",
      image_too_large: "单张图片大小不能超过 2 MiB。",
      not_plugin_owner: "您不是该插件的认领所有者，无权为此插件上传媒体。",
      empty_image: "上传的图片文件为空。",
      unsupported_image_format: "仅支持 PNG、WebP 或 JPEG 静态图片。",
      invalid_image_dimensions: "无法读取有效的图片尺寸信息。",
      image_dimensions_too_small: "图片分辨率不能小于 64×64 像素。",
      image_dimensions_too_large: "图片分辨率不能超过 4096×4096 像素。",
      corrupt_image: "图片文件已损坏或不完整，请更换图片后重试。",
      media_upload_failed: "保存上传的图片失败，请稍后重试。",
    },
    dragReorderHint: "支持拖拽或点击方向按钮调整截图顺序。",
  },
  ja: {
    galleryHeading: "スクリーンショット",
    galleryRegionLabel: "プラグインのスクリーンショットギャラリー",
    openLightboxLabel: "画像を拡大表示",
    closeLightboxLabel: "画像プレビューを閉じる",
    previousImageLabel: "前の画像",
    nextImageLabel: "次の画像",
    thumbnailSelectLabel: "{total} 枚中 {index} 枚目の画像を表示",
    imageCounterLabel: "{index} / {total}",
    imageStatusAnnouncement: "{total} 枚中 {index} 枚目の画像を表示中",
    lightboxTitle: "画像プレビュー",
    imageLoadFailedMessage: "画像の読み込みに失敗しました。",
    retryImageLabel: "再試行",

    sectionTitle: "カバー画像とスクリーンショット（任意）",
    sectionHint:
      "PNG・WebP・JPEG の静止画像をアップロードできます（1 枚最大 2 MiB）。EXIF 情報は自動削除され、同一オリジンでホストされます。",
    coverHeading: "カバーサムネイル（16:9 推奨）",
    coverHint: "一覧カードや SNS 共有プレビューに表示されます。",
    coverDropLabel: "ここにカバー画像をドロップ、またはクリックして選択",
    coverReplaceButton: "カバーを変更",
    coverRemoveButton: "カバーを削除",
    coverAltLabel: "カバー画像の代替テキスト",
    coverAltPlaceholder: "カバー画像の代替テキスト（任意）",
    screenshotsHeading: "スクリーンショット（{count} / {max}）",
    screenshotsHint: "詳細ページのファーストビュー画廊に表示されます。",
    screenshotsDropLabel: "ここに画像をドロップ、またはクリックして追加（残り {remaining} 枚）",
    screenshotAltLabel: "スクリーンショット {index} の代替テキスト",
    screenshotAltPlaceholder: "画像の説明 / Alt テキスト（任意）",
    moveUpLabel: "スクリーンショット {index} を前に移動",
    moveDownLabel: "スクリーンショット {index} を後ろに移動",
    removeImageLabel: "スクリーンショット {index} を削除",
    coverRemovedAnnouncement: "カバー画像を削除しました。",
    screenshotMovedAnnouncement:
      "スクリーンショットを {from} 番目から {total} 枚中 {to} 番目に移動しました。",
    screenshotRemovedAnnouncement:
      "スクリーンショット {index} を削除しました。残り {remaining} 枚です。",
    uploadingLabel: "画像をアップロード中...",
    dismissErrorLabel: "エラーメッセージを閉じる",
    invalidFileTypeError: "PNG・WebP・JPEG の静止画像のみ対応しています。",
    fileTooLargeError: "画像サイズは 2 MiB 以下にしてください。",
    maxScreenshotsError: "スクリーンショットは最大 6 枚まで登録できます。",
    uploadFailedError: "画像のアップロードに失敗しました。",
    uploadErrors: {
      unauthorized: "認証が必要かセッションの有効期限が切れています。再度サインインしてください。",
      csrf_origin_mismatch: "同一オリジン検証に失敗しました。ページを再読み込みしてください。",
      invalid_media_upload: "画像アップロードのリクエスト形式が無効です。",
      missing_media_file: "画像ファイルが選択されていません。画像を選んで再試行してください。",
      image_too_large: "画像サイズは 2 MiB 以下にしてください。",
      not_plugin_owner: "このプラグインにメディアをアップロードする権限がありません。",
      empty_image: "選択された画像ファイルが空です。",
      unsupported_image_format: "PNG・WebP・JPEG の静止画像のみ対応しています。",
      invalid_image_dimensions: "有効な画像サイズを読み取れませんでした。",
      image_dimensions_too_small: "画像の解像度は 64×64 ピクセル以上にしてください。",
      image_dimensions_too_large: "画像の解像度は 4096×4096 ピクセル以下にしてください。",
      corrupt_image: "画像ファイルが破損しているか不完全です。",
      media_upload_failed:
        "アップロード画像の保存に失敗しました。しばらくしてから再試行してください。",
    },
    dragReorderHint: "ドラッグまたはボタンで並び替えできます。",
  },
  ko: {
    galleryHeading: "스크린샷",
    galleryRegionLabel: "플러그인 스크린샷 갤러리",
    openLightboxLabel: "이미지 크게 보기",
    closeLightboxLabel: "이미지 미리보기 닫기",
    previousImageLabel: "이전 이미지",
    nextImageLabel: "다음 이미지",
    thumbnailSelectLabel: "{total}장 중 {index}번째 이미지 보기",
    imageCounterLabel: "{index} / {total}",
    imageStatusAnnouncement: "{total}장 중 {index}번째 이미지 표시 중",
    lightboxTitle: "이미지 미리보기",
    imageLoadFailedMessage: "이미지를 불러오지 못했습니다.",
    retryImageLabel: "다시 시도",

    sectionTitle: "커버 및 스크린샷 (선택)",
    sectionHint:
      "PNG, WebP 또는 JPEG 정적 이미지를 업로드할 수 있습니다(장당 최대 2 MiB). EXIF 정보는 자동 제거되며 동일 출처로 호스팅됩니다.",
    coverHeading: "커버 썸네일 (16:9 권장)",
    coverHint: "목록 카드와 소셜 공유 미리보기에 표시됩니다.",
    coverDropLabel: "여기에 커버 이미지를 끌어놓거나 클릭하여 업로드",
    coverReplaceButton: "커버 교체",
    coverRemoveButton: "커버 제거",
    coverAltLabel: "커버 이미지 대체 텍스트",
    coverAltPlaceholder: "커버 이미지 대체 텍스트 (선택)",
    screenshotsHeading: "스크린샷 ({count} / {max})",
    screenshotsHint: "플러그인 상세 페이지 상단 갤러리에 표시됩니다.",
    screenshotsDropLabel:
      "여기에 이미지를 끌어놓거나 클릭하여 업로드 (최대 {remaining}장 추가 가능)",
    screenshotAltLabel: "스크린샷 {index} 대체 텍스트",
    screenshotAltPlaceholder: "이미지 설명 / 대체 텍스트 (선택)",
    moveUpLabel: "스크린샷 {index} 앞으로 이동",
    moveDownLabel: "스크린샷 {index} 뒤로 이동",
    removeImageLabel: "스크린샷 {index} 삭제",
    coverRemovedAnnouncement: "커버 이미지를 제거했습니다.",
    screenshotMovedAnnouncement: "스크린샷을 {from}번에서 {total}장 중 {to}번 위치로 이동했습니다.",
    screenshotRemovedAnnouncement:
      "스크린샷 {index}을(를) 삭제했습니다. 남은 스크린샷 {remaining}장.",
    uploadingLabel: "이미지 업로드 중...",
    dismissErrorLabel: "오류 메시지 닫기",
    invalidFileTypeError: "PNG, WebP, JPEG 정적 이미지만 지원됩니다.",
    fileTooLargeError: "이미지 크기는 2 MiB 이하여야 합니다.",
    maxScreenshotsError: "스크린샷은 최대 6장까지 등록할 수 있습니다.",
    uploadFailedError: "이미지 업로드에 실패했습니다.",
    uploadErrors: {
      unauthorized: "로그인이 만료되었거나 인증되지 않았습니다. 다시 로그인해 주세요.",
      csrf_origin_mismatch: "요청 출처 검증에 실패했습니다. 페이지를 새로 고친 후 다시 시도하세요.",
      invalid_media_upload: "이미지 업로드 요청 형식이 올바르지 않습니다.",
      missing_media_file: "업로드할 이미지 파일이 없습니다. 이미지를 선택한 후 다시 시도해 주세요.",
      image_too_large: "이미지 크기는 2 MiB 이하여야 합니다.",
      not_plugin_owner: "이 플러그인에 미디어를 업로드할 권한이 없습니다.",
      empty_image: "선택한 이미지 파일이 비어 있습니다.",
      unsupported_image_format: "PNG, WebP, JPEG 정적 이미지만 지원됩니다.",
      invalid_image_dimensions: "올바른 이미지 크기를 읽을 수 없습니다.",
      image_dimensions_too_small: "이미지 해상도는 최소 64×64픽셀 이상이어야 합니다.",
      image_dimensions_too_large: "이미지 해상도는 최대 4096×4096픽셀을 초과할 수 없습니다.",
      corrupt_image: "이미지 파일이 손상되었거나 불완전합니다.",
      media_upload_failed: "업로드한 이미지를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    },
    dragReorderHint: "드래그하거나 방향 버튼으로 순서를 변경할 수 있습니다.",
  },
};

export function getPluginMediaCopy(language: Language): PluginMediaCopy {
  return pluginMediaCopy[language];
}

/**
 * Resolves a localized media upload error message by server error code,
 * falling back to `mediaCopy.uploadFailedError` for unknown or missing codes.
 */
export function resolveMediaUploadErrorMessage(
  mediaCopy: Pick<PluginMediaCopy, "uploadErrors" | "uploadFailedError">,
  code?: string | null,
): string {
  if (code && Object.prototype.hasOwnProperty.call(mediaCopy.uploadErrors, code)) {
    return mediaCopy.uploadErrors[code as MediaUploadErrorCode];
  }
  return mediaCopy.uploadFailedError;
}
