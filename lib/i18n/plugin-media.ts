import type { Language } from "@/components/language-provider";

export interface PluginMediaCopy {
  galleryRegionLabel: string;
  galleryOpenLightbox: string;
  galleryPrevious: string;
  galleryNext: string;
  galleryCloseLightbox: string;
  galleryThumbnailsLabel: string;
  gallerySelectSlide: string;
  gallerySlideCounter: string;
  managerSectionTitle: string;
  managerSectionHint: string;
  coverLabel: string;
  coverHint: string;
  coverUploadButton: string;
  coverReplaceButton: string;
  coverRemoveButton: string;
  screenshotsLabel: string;
  screenshotsHint: string;
  screenshotsUploadButton: string;
  screenshotsDropHint: string;
  altTextLabel: string;
  altTextPlaceholder: string;
  moveUpLabel: string;
  moveDownLabel: string;
  removeImageLabel: string;
  uploadingLabel: string;
  errorUnsupportedFormat: string;
  errorFileTooLarge: string;
  errorTooManyScreenshots: string;
  errorUploadFailed: string;
}

const PLUGIN_MEDIA_COPY: Record<Language, PluginMediaCopy> = {
  en: {
    galleryRegionLabel: "Plugin screenshot gallery",
    galleryOpenLightbox: "Expand screenshot preview",
    galleryPrevious: "Previous screenshot",
    galleryNext: "Next screenshot",
    galleryCloseLightbox: "Close preview",
    galleryThumbnailsLabel: "Screenshot thumbnails",
    gallerySelectSlide: "View image {index} of {total}",
    gallerySlideCounter: "{current} / {total}",
    managerSectionTitle: "Cover & Screenshots",
    managerSectionHint:
      "PNG, WebP, or JPEG up to 2 MiB each. EXIF metadata is automatically stripped and images are hosted on Turboism.",
    coverLabel: "Cover thumbnail (16:9)",
    coverHint: "Shown on directory cards and social link previews (optional, 1 image max).",
    coverUploadButton: "Upload cover image",
    coverReplaceButton: "Replace cover",
    coverRemoveButton: "Remove cover",
    screenshotsLabel: "Screenshots",
    screenshotsHint: "Displayed above the README on the plugin detail page (up to {max} images).",
    screenshotsUploadButton: "Add screenshots",
    screenshotsDropHint: "Drag and drop PNG, WebP, or JPEG images here",
    altTextLabel: "Caption / Alt text",
    altTextPlaceholder: "Describe what this screenshot shows (optional)",
    moveUpLabel: "Move screenshot earlier",
    moveDownLabel: "Move screenshot later",
    removeImageLabel: "Remove image",
    uploadingLabel: "Uploading…",
    errorUnsupportedFormat: "Only PNG, WebP, and JPEG images are supported.",
    errorFileTooLarge: "Image must be 2 MiB or smaller.",
    errorTooManyScreenshots: "You can upload at most {max} screenshots.",
    errorUploadFailed: "Image upload failed. Please try again.",
  },
  zh: {
    galleryRegionLabel: "插件截图画廊",
    galleryOpenLightbox: "放大查看截图",
    galleryPrevious: "上一张截图",
    galleryNext: "下一张截图",
    galleryCloseLightbox: "关闭大图预览",
    galleryThumbnailsLabel: "截图缩略图列表",
    gallerySelectSlide: "查看第 {index} / {total} 张图片",
    gallerySlideCounter: "{current} / {total}",
    managerSectionTitle: "封面与截图画廊",
    managerSectionHint:
      "支持 PNG、WebP 或 JPEG，单张不超过 2 MiB。系统会自动剥离 EXIF 信息并托管至同源域名。",
    coverLabel: "封面缩略图（推荐 16:9）",
    coverHint: "展示在目录列表卡片与社交分享预览卡片中（可选，最多 1 张）。",
    coverUploadButton: "上传封面图",
    coverReplaceButton: "替换封面",
    coverRemoveButton: "移除封面",
    screenshotsLabel: "插件截图",
    screenshotsHint: "展示在插件详情页首屏 README 上方（最多 {max} 张，支持拖拽排序）。",
    screenshotsUploadButton: "添加截图",
    screenshotsDropHint: "拖拽 PNG、WebP 或 JPEG 图片到此处上传",
    altTextLabel: "图片说明 / Alt 描述",
    altTextPlaceholder: "简要描述截图中的界面或效果（可选）",
    moveUpLabel: "前移截图",
    moveDownLabel: "后移截图",
    removeImageLabel: "删除图片",
    uploadingLabel: "正在上传…",
    errorUnsupportedFormat: "仅支持 PNG、WebP 或 JPEG 静态图片。",
    errorFileTooLarge: "单张图片体积不能超过 2 MiB。",
    errorTooManyScreenshots: "最多可上传 {max} 张截图。",
    errorUploadFailed: "图片上传失败，请重试。",
  },
  ja: {
    galleryRegionLabel: "プラグインスクリーンショットギャラリー",
    galleryOpenLightbox: "スクリーンショットを拡大表示",
    galleryPrevious: "前の画像",
    galleryNext: "次の画像",
    galleryCloseLightbox: "プレビューを閉じる",
    galleryThumbnailsLabel: "スクリーンショットのサムネイル",
    gallerySelectSlide: "{total} 枚中 {index} 枚目の画像を表示",
    gallerySlideCounter: "{current} / {total}",
    managerSectionTitle: "カバー画像とスクリーンショット",
    managerSectionHint:
      "PNG、WebP、JPEG（各 2 MiB 以下）。EXIF 情報は自動削除され、Turboism 上でホストされます。",
    coverLabel: "カバーサムネイル（16:9 推奨）",
    coverHint: "ディレクトリカードや SNS 共有カードに表示されます（任意・最大 1 枚）。",
    coverUploadButton: "カバー画像をアップロード",
    coverReplaceButton: "カバーを差し替え",
    coverRemoveButton: "カバーを削除",
    screenshotsLabel: "スクリーンショット",
    screenshotsHint: "詳細ページの README 上部に表示されます（最大 {max} 枚・並び替え可能）。",
    screenshotsUploadButton: "スクリーンショットを追加",
    screenshotsDropHint: "PNG、WebP、JPEG 画像をここにドラッグ＆ドロップ",
    altTextLabel: "キャプション / 代替テキスト",
    altTextPlaceholder: "この画像の内容を簡潔に説明（任意）",
    moveUpLabel: "前に移動",
    moveDownLabel: "後ろに移動",
    removeImageLabel: "画像を削除",
    uploadingLabel: "アップロード中…",
    errorUnsupportedFormat: "PNG、WebP、JPEG 画像のみ対応しています。",
    errorFileTooLarge: "画像サイズは 2 MiB 以下にしてください。",
    errorTooManyScreenshots: "スクリーンショットは最大 {max} 枚までです。",
    errorUploadFailed: "画像のアップロードに失敗しました。",
  },
  ko: {
    galleryRegionLabel: "플러그인 스크린샷 갤러리",
    galleryOpenLightbox: "스크린샷 크게 보기",
    galleryPrevious: "이전 이미지",
    galleryNext: "다음 이미지",
    galleryCloseLightbox: "미리보기 닫기",
    galleryThumbnailsLabel: "스크린샷 썸네일",
    gallerySelectSlide: "{total}개 중 {index}번째 이미지 보기",
    gallerySlideCounter: "{current} / {total}",
    managerSectionTitle: "커버 및 스크린샷",
    managerSectionHint:
      "PNG, WebP, JPEG(장당 최대 2 MiB). EXIF 메타데이터는 자동 제거되며 Turboism에 호스팅됩니다.",
    coverLabel: "커버 썸네일 (16:9 권장)",
    coverHint: "디렉터리 카드와 소셜 링크 미리보기에 표시됩니다(선택, 최대 1장).",
    coverUploadButton: "커버 이미지 업로드",
    coverReplaceButton: "커버 교체",
    coverRemoveButton: "커버 제거",
    screenshotsLabel: "스크린샷",
    screenshotsHint: "상세 페이지 README 상단에 표시됩니다(최대 {max}장, 순서 변경 가능).",
    screenshotsUploadButton: "스크린샷 추가",
    screenshotsDropHint: "PNG, WebP 또는 JPEG 이미지를 여기에 끌어다 놓으세요",
    altTextLabel: "설명 / 대체 텍스트",
    altTextPlaceholder: "이미지에 표시된 화면이나 효과를 설명하세요(선택)",
    moveUpLabel: "앞으로 이동",
    moveDownLabel: "뒤로 이동",
    removeImageLabel: "이미지 삭제",
    uploadingLabel: "업로드 중…",
    errorUnsupportedFormat: "PNG, WebP 및 JPEG 이미지만 지원됩니다.",
    errorFileTooLarge: "이미지 크기는 2 MiB 이하여야 합니다.",
    errorTooManyScreenshots: "스크린샷은 최대 {max}장까지 업로드할 수 있습니다.",
    errorUploadFailed: "이미지 업로드에 실패했습니다. 다시 시도해 주세요.",
  },
};

export function getPluginMediaCopy(language: Language): PluginMediaCopy {
  return PLUGIN_MEDIA_COPY[language] ?? PLUGIN_MEDIA_COPY.en;
}
