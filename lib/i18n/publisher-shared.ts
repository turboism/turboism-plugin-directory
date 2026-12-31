import type { Language } from "@/components/language-provider";

export type PublisherSharedCopy = {
  refreshButton: string;
  pluginIdLabel: string;
  publicAuthorLabel: string;
  editAuthorProfileButton: string;
  categorySelectLabel: string;
  tagsInputLabel: string;
  tagsInputPlaceholder: string;
  homepageUrlLabel: string;
  homepageUrlPlaceholder: string;
  supportUrlLabel: string;
  summaryOverridesLabel: string;
  summaryLocaleLabels: Record<"en" | "zh" | "ja" | "ko", string>;
  summaryLocalePlaceholders: Record<"en" | "zh" | "ja" | "ko", string>;
};

const publisherSharedCopy: Record<Language, PublisherSharedCopy> = {
  ko: {
    refreshButton: "새로 고침",
    pluginIdLabel: "플러그인 ID",
    publicAuthorLabel: "공개 작성자 표시 이름",
    editAuthorProfileButton: "작성자 정보 편집",
    categorySelectLabel: "플러그인 분류",
    tagsInputLabel: "커스텀 태그 (선택, 쉼표 구분)",
    tagsInputPlaceholder: "예: rigging, symmetry, helper (최대 12개)",
    homepageUrlLabel: "사용자 지정 홈페이지 / 프로젝트 URL (선택)",
    homepageUrlPlaceholder: "https://example.com 또는 Bilibili / Booth / 문서 페이지",
    supportUrlLabel: "지원 / 피드백 URL (선택)",
    summaryOverridesLabel: "I18N 한 줄 소개",
    summaryLocaleLabels: {
      zh: "중국어",
      en: "영어",
      ja: "일본어",
      ko: "한국어",
    },
    summaryLocalePlaceholders: {
      zh: "这是我的第一个插件, 提供了Hello World功能",
      en: "This is my first plugin, providing Hello World functionality.",
      ja: "これは私の最初のプラグインで、Hello World 機能を提供します。",
      ko: "이것은 제 첫 번째 플러그인으로, Hello World 기능을 제공합니다.",
    },
  },
  en: {
    refreshButton: "Refresh",
    pluginIdLabel: "Plugin ID",
    publicAuthorLabel: "Public author attribution",
    editAuthorProfileButton: "Edit author profile",
    categorySelectLabel: "Plugin category",
    tagsInputLabel: "Custom tags (optional, comma-separated)",
    tagsInputPlaceholder: "e.g. rigging, symmetry, helper (up to 12)",
    homepageUrlLabel: "Custom project / homepage URL (optional)",
    homepageUrlPlaceholder: "https://example.com, Booth, Bilibili, docs, or GitHub URL",
    supportUrlLabel: "Custom support / feedback URL (optional)",
    summaryOverridesLabel: "I18N single-sentence summary",
    summaryLocaleLabels: {
      zh: "Chinese",
      en: "English",
      ja: "Japanese",
      ko: "Korean",
    },
    summaryLocalePlaceholders: {
      zh: "这是我的第一个插件, 提供了Hello World功能",
      en: "This is my first plugin, providing Hello World functionality.",
      ja: "これは私の最初のプラグインで、Hello World 機能を提供します。",
      ko: "이것은 제 첫 번째 플러그인으로, Hello World 기능을 제공합니다.",
    },
  },
  zh: {
    refreshButton: "刷新状态",
    pluginIdLabel: "插件 ID",
    publicAuthorLabel: "公开作者署名",
    editAuthorProfileButton: "编辑作者信息",
    categorySelectLabel: "插件分类",
    tagsInputLabel: "自定义 Tags（可选，中英文逗号分隔）",
    tagsInputPlaceholder: "例如: rigging, symmetry, helper（最多 12 个小写标签）",
    homepageUrlLabel: "自定义项目主页 URL（可选）",
    homepageUrlPlaceholder: "https://...（支持 Bilibili、Booth、个人主页、文档页或 GitHub 链接）",
    supportUrlLabel: "自定义反馈 / 支持 URL（可选）",
    summaryOverridesLabel: "I18N 单句介绍",
    summaryLocaleLabels: {
      zh: "中文",
      en: "英文",
      ja: "日文",
      ko: "韩文",
    },
    summaryLocalePlaceholders: {
      zh: "这是我的第一个插件, 提供了Hello World功能",
      en: "This is my first plugin, providing Hello World functionality.",
      ja: "これは私の最初のプラグインで、Hello World 機能を提供します。",
      ko: "이것은 제 첫 번째 플러그인으로, Hello World 기능을 제공합니다.",
    },
  },
  ja: {
    refreshButton: "更新",
    pluginIdLabel: "プラグイン ID",
    publicAuthorLabel: "公開される作成者名",
    editAuthorProfileButton: "作者情報を編集",
    categorySelectLabel: "プラグイン分類",
    tagsInputLabel: "カスタムタグ（任意・カンマ区切り）",
    tagsInputPlaceholder: "例: rigging, symmetry, helper（最大 12 個）",
    homepageUrlLabel: "カスタムホームページ / プロジェクト URL（任意）",
    homepageUrlPlaceholder: "https://example.com（Booth、Bilibili、ドキュメント、GitHub など）",
    supportUrlLabel: "カスタムサポート / フィードバック URL（任意）",
    summaryOverridesLabel: "I18N 一文紹介",
    summaryLocaleLabels: {
      zh: "中国語",
      en: "英語",
      ja: "日本語",
      ko: "韓国語",
    },
    summaryLocalePlaceholders: {
      zh: "这是我的第一个插件, 提供了Hello World功能",
      en: "This is my first plugin, providing Hello World functionality.",
      ja: "これは私の最初のプラグインで、Hello World 機能を提供します。",
      ko: "이것은 제 첫 번째 플러그인으로, Hello World 기능을 제공합니다.",
    },
  },
};

/** Returns localized metadata form and shared publisher labels for the active language. */
export function getPublisherSharedCopy(language: Language): PublisherSharedCopy {
  return publisherSharedCopy[language];
}
