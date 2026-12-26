import type { Language } from "@/components/language-provider";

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
  lightboxTitle: string;

  // Media Manager (SubmitWizard & PluginMetadataEditorModal)
  sectionTitle: string;
  sectionHint: string;
  coverHeading: string;
  coverHint: string;
  coverDropLabel: string;
  coverReplaceButton: string;
  coverRemoveButton: string;
  coverAltPlaceholder: string;
  screenshotsHeading: string;
  screenshotsHint: string;
  screenshotsDropLabel: string;
  screenshotAltPlaceholder: string;
  moveUpLabel: string;
  moveDownLabel: string;
  removeImageLabel: string;
  uploadingLabel: string;
  invalidFileTypeError: string;
  fileTooLargeError: string;
  maxScreenshotsError: string;
  uploadFailedError: string;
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
    lightboxTitle: "Image preview",

    sectionTitle: "Cover & Screenshots (optional)",
    sectionHint:
      "Upload PNG, WebP, or JPEG images (up to 2 MiB each). EXIF metadata is stripped automatically. Hosted on the directory origin—no GitHub repository required.",
    coverHeading: "Cover thumbnail (16:9 recommended)",
    coverHint: "Shown on directory listing cards and social share previews.",
    coverDropLabel: "Drop a cover image here or click to upload",
    coverReplaceButton: "Replace cover",
    coverRemoveButton: "Remove cover",
    coverAltPlaceholder: "Describe the cover image for accessibility (optional)",
    screenshotsHeading: "Screenshots ({count} / {max})",
    screenshotsHint: "Displayed in the above-the-fold gallery on the plugin detail page.",
    screenshotsDropLabel: "Drop up to {remaining} screenshot(s) here or click to upload",
    screenshotAltPlaceholder: "Caption / alt text (optional)",
    moveUpLabel: "Move screenshot earlier",
    moveDownLabel: "Move screenshot later",
    removeImageLabel: "Remove screenshot",
    uploadingLabel: "Uploading image...",
    invalidFileTypeError: "Only PNG, WebP, and JPEG static images are supported.",
    fileTooLargeError: "Image exceeds the 2 MiB maximum size limit.",
    maxScreenshotsError: "You can attach at most 6 screenshots.",
    uploadFailedError: "Failed to upload image. Please try again.",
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
    lightboxTitle: "图片大图预览",

    sectionTitle: "封面与截图（可选）",
    sectionHint:
      "支持上传 PNG、WebP 或 JPEG 静态图片（单张不超过 2 MiB），服务端将自动剥离 EXIF 信息并托管至同源域名，无需 GitHub 仓库。",
    coverHeading: "封面缩略图（建议 16:9）",
    coverHint: "用于目录列表卡片预览与社交分享卡片大图。",
    coverDropLabel: "拖拽封面图到此处，或点击上传",
    coverReplaceButton: "替换封面",
    coverRemoveButton: "移除封面",
    coverAltPlaceholder: "填写封面图的无障碍说明文字（可选）",
    screenshotsHeading: "功能截图（{count} / {max}）",
    screenshotsHint: "展示在插件详情页首屏的截图画廊中。",
    screenshotsDropLabel: "拖拽图片到此处，或点击上传（还可添加 {remaining} 张）",
    screenshotAltPlaceholder: "填写图片说明 / Alt 文本（可选）",
    moveUpLabel: "前移截图",
    moveDownLabel: "后移截图",
    removeImageLabel: "删除截图",
    uploadingLabel: "正在上传图片...",
    invalidFileTypeError: "仅支持 PNG、WebP 或 JPEG 静态图片。",
    fileTooLargeError: "单张图片大小不能超过 2 MiB。",
    maxScreenshotsError: "每个插件最多可上传 6 张截图。",
    uploadFailedError: "图片上传失败，请稍后重试。",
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
    lightboxTitle: "画像プレビュー",

    sectionTitle: "カバー画像とスクリーンショット（任意）",
    sectionHint:
      "PNG・WebP・JPEG の静止画像をアップロードできます（1 枚最大 2 MiB）。EXIF 情報は自動削除され、同一オリジンでホストされます。",
    coverHeading: "カバーサムネイル（16:9 推奨）",
    coverHint: "一覧カードや SNS 共有プレビューに表示されます。",
    coverDropLabel: "ここにカバー画像をドロップ、またはクリックして選択",
    coverReplaceButton: "カバーを変更",
    coverRemoveButton: "カバーを削除",
    coverAltPlaceholder: "カバー画像の代替テキスト（任意）",
    screenshotsHeading: "スクリーンショット（{count} / {max}）",
    screenshotsHint: "詳細ページのファーストビュー画廊に表示されます。",
    screenshotsDropLabel: "ここに画像をドロップ、またはクリックして追加（残り {remaining} 枚）",
    screenshotAltPlaceholder: "画像の説明 / Alt テキスト（任意）",
    moveUpLabel: "前に移動",
    moveDownLabel: "後ろに移動",
    removeImageLabel: "スクリーンショットを削除",
    uploadingLabel: "画像をアップロード中...",
    invalidFileTypeError: "PNG・WebP・JPEG の静止画像のみ対応しています。",
    fileTooLargeError: "画像サイズは 2 MiB 以下にしてください。",
    maxScreenshotsError: "スクリーンショットは最大 6 枚まで登録できます。",
    uploadFailedError: "画像のアップロードに失敗しました。",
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
    lightboxTitle: "이미지 미리보기",

    sectionTitle: "커버 및 스크린샷 (선택)",
    sectionHint:
      "PNG, WebP 또는 JPEG 정적 이미지를 업로드할 수 있습니다(장당 최대 2 MiB). EXIF 정보는 자동 제거되며 동일 출처로 호스팅됩니다.",
    coverHeading: "커버 썸네일 (16:9 권장)",
    coverHint: "목록 카드와 소셜 공유 미리보기에 표시됩니다.",
    coverDropLabel: "여기에 커버 이미지를 끌어놓거나 클릭하여 업로드",
    coverReplaceButton: "커버 교체",
    coverRemoveButton: "커버 제거",
    coverAltPlaceholder: "커버 이미지 대체 텍스트 (선택)",
    screenshotsHeading: "스크린샷 ({count} / {max})",
    screenshotsHint: "플러그인 상세 페이지 상단 갤러리에 표시됩니다.",
    screenshotsDropLabel:
      "여기에 이미지를 끌어놓거나 클릭하여 업로드 (최대 {remaining}장 추가 가능)",
    screenshotAltPlaceholder: "이미지 설명 / 대체 텍스트 (선택)",
    moveUpLabel: "앞으로 이동",
    moveDownLabel: "뒤로 이동",
    removeImageLabel: "스크린샷 삭제",
    uploadingLabel: "이미지 업로드 중...",
    invalidFileTypeError: "PNG, WebP, JPEG 정적 이미지만 지원됩니다.",
    fileTooLargeError: "이미지 크기는 2 MiB 이하여야 합니다.",
    maxScreenshotsError: "스크린샷은 최대 6장까지 등록할 수 있습니다.",
    uploadFailedError: "이미지 업로드에 실패했습니다.",
    dragReorderHint: "드래그하거나 방향 버튼으로 순서를 변경할 수 있습니다.",
  },
};

export function getPluginMediaCopy(language: Language): PluginMediaCopy {
  return pluginMediaCopy[language];
}
