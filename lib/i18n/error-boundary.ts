import type { Language } from "@/components/language-provider";

export interface ErrorBoundaryCopy {
  eyebrow: string;
  title: string;
  description: string;
  retryAction: string;
  returnToDirectoryAction: string;
  digestLabel: string;
  loadingDirectoryLabel: string;
  loadingSubmitLabel: string;
  loadingRouteLabel: string;
}

const errorBoundaryCopy: Record<Language, ErrorBoundaryCopy> = {
  ko: {
    eyebrow: "오류",
    title: "페이지를 불러오는 중 문제가 발생했습니다.",
    description:
      "일시적인 네트워크 또는 데이터 소스 오류일 수 있습니다. 다시 시도하거나 플러그인 디렉터리로 돌아가 주세요.",
    retryAction: "다시 시도",
    returnToDirectoryAction: "디렉터리로 돌아가기",
    digestLabel: "오류 참조 ID",
    loadingDirectoryLabel: "플러그인 디렉터리를 불러오는 중...",
    loadingSubmitLabel: "플러그인 제출 양식을 불러오는 중...",
    loadingRouteLabel: "페이지를 불러오는 중...",
  },
  en: {
    eyebrow: "Error",
    title: "Something went wrong.",
    description:
      "This page could not be loaded right now due to a temporary data or rendering error. Try again or return to the plugin directory.",
    retryAction: "Try again",
    returnToDirectoryAction: "Return to the directory",
    digestLabel: "Reference ID",
    loadingDirectoryLabel: "Loading plugin directory...",
    loadingSubmitLabel: "Loading plugin submission form...",
    loadingRouteLabel: "Loading page...",
  },
  zh: {
    eyebrow: "错误",
    title: "页面加载时出现问题。",
    description: "当前可能遇到临时数据源或渲染异常。请重试，或返回插件目录继续浏览。",
    retryAction: "重试",
    returnToDirectoryAction: "返回插件目录",
    digestLabel: "错误参考 ID",
    loadingDirectoryLabel: "正在加载插件目录...",
    loadingSubmitLabel: "正在加载插件提交表单...",
    loadingRouteLabel: "正在加载页面...",
  },
  ja: {
    eyebrow: "エラー",
    title: "ページの読み込み中に問題が発生しました。",
    description:
      "一時的なデータ取得または描画エラーの可能性があります。もう一度試すか、プラグインディレクトリに戻ってください。",
    retryAction: "もう一度試す",
    returnToDirectoryAction: "ディレクトリに戻る",
    digestLabel: "エラー参照 ID",
    loadingDirectoryLabel: "プラグインディレクトリを読み込み中...",
    loadingSubmitLabel: "プラグイン提出フォームを読み込み中...",
    loadingRouteLabel: "ページを読み込み中...",
  },
};

export function resolveErrorBoundaryLanguage(value?: string | null): Language {
  if (value === "ko" || value === "en" || value === "zh" || value === "ja") {
    return value;
  }
  return "en";
}

export function getErrorBoundaryCopy(language: Language): ErrorBoundaryCopy {
  return errorBoundaryCopy[resolveErrorBoundaryLanguage(language)];
}
