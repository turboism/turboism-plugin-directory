"use client";
import { persistLanguagePreference, readLanguagePreference } from "@/brand/language-preference.mjs";
import { normalizeCatalogLocale, type CatalogLocale } from "@/lib/directory-view.mjs";
import { createContext, useContext, useEffect, useState } from "react";

export type Language = "en" | "zh" | "ja" | "ko";

const LANGUAGE_STORAGE_KEY = "turboism-interface-language";

export type AuthCopy = {
  loadingSession: string;
  signInWithGitHub: string;
  signInWithDiscord: string;
  signInWithGoogle: string;
  signInButton: string;
  signInModalTitle: string;
  closeModal: string;
  devPreviewSignIn: string;
  devPreviewBadge: string;
  mySubmissions: string;
  submitPluginAction: string;
  signOut: string;
  signingOut: string;
  oauthUnavailable: string;
};

export type Copy = {
  home: string;
  product: string;
  docs: string;
  sdk: string;
  plugins: string;
  learn: string;
  chat: string;
  download: string;
  github: string;
  contact: string;
  report: string;
  nominate: string;
  request: string;
  search: string;
  all: string;
  language: string;
  filter: string;
  clearSearch: string;
  directoryLabel: string;
  writePluginDocsLink: string;
  tagsLabel: string;
  tagsSectionLabel: string;
  filterTagsPlaceholder: string;
  noMatchingTags: string;
  doneLabel: string;
  searchFilterLabel: string;
  tagFilterLabel: string;
  showTags: string;
  hideTags: string;
  categoriesLabel: string;
  allCategories: string;
  sourceFilterLabel: string;
  allSources: string;
  filteredResultsCount: string;
  noMatchTitle: string;
  noMatchGuidance: string;
  emptyTitle: string;
  emptyExplanation: string;
  nominateQualifying: string;
  official: string;
  reviewed: string;
  thirdPartyNoticeTitle: string;
  thirdPartyNoticeBody: string;
  toggleNavigation: string;
  selectLanguage: string;
  latestVersionLabel: string;
  cubismVersionsLabel: string;
  cubismIndependent: string;
  cubismAnyVersion: string;
  sha256Label: string;
  downloadJar: string;
  downloadZip: string;
  runtimeFilterLabel: string;
  allRuntimes: string;
  runtimeJava: string;
  runtimePython: string;
  viewRelease: string;
  backToDirectory: string;
  maintainerLabel: string;
  verifiedGitHubAccountLabel: string;
  licenseLabel: string;
  categoryLabel: string;
  channelLabel: string;
  turboismApiLabel: string;
  sourceLabel: string;
  projectHomepageLabel: string;
  openRepository: string;
  openProjectHomepage: string;
  supportLabel: string;
  supportChannel: string;
  noneValue: string;
  hotReloadLabel: string;
  hotUpdateSupported: string;
  hotUpdateRequiredRestart: string;
  activeFiltersLabel: string;
  clearAllFilters: string;
  removeFilterLabel: string;
  authorFilterLabel: string;
  licenseFilterLabel: string;
  permissionsLabel: string;
  permissionScopeLabels: Record<string, string>;
  dependenciesLabel: string;
  frameworkRequirementLabel: string;
  previewOnlyLabel: string;
  versionHistoryLabel: string;
  versionColumnLabel: string;
  publishedColumnLabel: string;
  downloadColumnLabel: string;
  recommendedLabel: string;
  selectVersionLabel: string;
  selectedVersionLabel: string;
  compareWithLatest: string;
  hideComparison: string;
  releaseDiffTitle: string;
  releaseDiffFieldLabel: string;
  releaseDiffSelectedLabel: string;
  releaseDiffLatestLabel: string;
  releaseDiffChanged: string;
  releaseDiffUnchanged: string;
  readmeUnavailable: string;
  readmeLoading: string;
  copySha256: string;
  sha256Copied: string;
  sha256CopiedAnnouncement: string;
  sha256CopyFailed: string;
  installGuideTitle: string;
  installGuideStepDownload: string;
  installGuideStepPlace: string;
  installGuideStepApplyHotReload: string;
  installGuideStepApplyRestart: string;
  installGuideZipStepDownload: string;
  installGuideZipStepPlace: string;
  installGuideZipStepApplyRestart: string;
  installGuideDocsLink: string;
  pluginDocumentationLabel: string;
  downloadsCountLabel: string;
  likePluginLabel: string;
  likeToggleFailed: string;
  retryAction: string;
  categoryNames: Record<string, string>;
  auth: AuthCopy;
};

const copy: Record<Language, Copy> = {
  ko: {
    home: "홈",
    product: "제품",
    docs: "문서",
    sdk: "SDK",
    plugins: "플러그인",
    learn: "튜토리얼",
    chat: "채팅",
    download: "다운로드",
    github: "GitHub",
    contact: "문의",
    report: "문제 신고",
    nominate: "서드파티 플러그인 제출",
    request: "플러그인 요청",
    search: "플러그인 검색",
    all: "모든 플러그인",
    language: "한국어",
    filter: "필터",
    clearSearch: "검색 지우기",
    directoryLabel: "플러그인 디렉터리",
    writePluginDocsLink: "나만의 플러그인을 만드는 방법",
    tagsLabel: "플러그인 태그",
    tagsSectionLabel: "태그",
    filterTagsPlaceholder: "태그 검색...",
    noMatchingTags: "일치하는 태그가 없습니다.",
    doneLabel: "완료",
    searchFilterLabel: "검색",
    tagFilterLabel: "태그",
    showTags: "태그 보기",
    hideTags: "태그 접기",
    categoriesLabel: "플러그인 카테고리",
    allCategories: "모든 카테고리",
    sourceFilterLabel: "플러그인 출처",
    allSources: "전체 출처",
    filteredResultsCount: "{count}개의 플러그인 표시 중",
    noMatchTitle: "일치하는 플러그인이 없습니다.",
    noMatchGuidance: "다른 검색어를 입력하거나 필터를 해제해 보세요.",
    emptyTitle: "아직 등록된 플러그인이 없습니다.",
    emptyExplanation:
      "디렉터리는 공개되어 있으며 등록 조건을 충족하는 첫 릴리스를 기다리고 있습니다. 계획 중이거나 사용할 수 없는 플러그인을 임시로 등록하지 않습니다.",
    nominateQualifying: "조건을 충족하는 서드파티 플러그인 제출하기",
    official: "공식",
    reviewed: "서드파티",
    thirdPartyNoticeTitle: "서드파티 플러그인 면책 안내",
    thirdPartyNoticeBody:
      "이 항목은 커뮤니티 개발자가 제출하여 자동 게시된 서드파티 플러그인입니다. Turboism은 서드파티 플러그인의 보안성, 안정성 또는 호환성을 보증하지 않습니다. 설치 전 선언된 권한과 프로젝트 정보를 직접 확인하세요.",
    toggleNavigation: "탐색 메뉴 열기 및 닫기",
    selectLanguage: "언어 선택",
    latestVersionLabel: "최신 버전",
    cubismVersionsLabel: "지원 Cubism 버전",
    cubismIndependent: "Cubism 버전 무관",
    cubismAnyVersion: "Cubism 버전 무관",
    sha256Label: "SHA-256",
    downloadJar: "JAR 다운로드",
    downloadZip: "ZIP 다운로드",
    runtimeFilterLabel: "런타임",
    allRuntimes: "전체",
    runtimeJava: "Java",
    runtimePython: "Python",
    viewRelease: "GitHub 릴리스",
    backToDirectory: "디렉터리로 돌아가기",
    maintainerLabel: "메인테이너",
    verifiedGitHubAccountLabel: "인증된 GitHub 제출자",
    licenseLabel: "라이선스",
    categoryLabel: "카테고리",
    channelLabel: "채널",
    turboismApiLabel: "Turboism API",
    sourceLabel: "소스 저장소",
    projectHomepageLabel: "프로젝트 홈페이지",
    openRepository: "저장소 열기",
    openProjectHomepage: "홈페이지 열기",
    supportLabel: "지원",
    supportChannel: "지원 채널",
    noneValue: "없음",
    hotReloadLabel: "핫 업데이트",
    hotUpdateSupported: "핫 업데이트 지원",
    hotUpdateRequiredRestart: "업데이트를 적용하려면 Cubism 재시작 필요",
    activeFiltersLabel: "적용된 필터:",
    clearAllFilters: "모두 지우기",
    removeFilterLabel: "{filter} 필터 제거",
    authorFilterLabel: "작성자",
    licenseFilterLabel: "라이선스",
    permissionsLabel: "권한",
    permissionScopeLabels: {
      application: "애플리케이션 범위",
      user: "사용자 범위",
    },
    dependenciesLabel: "의존성",
    frameworkRequirementLabel: "필요한 Turboism 버전",
    previewOnlyLabel: "프리뷰",
    versionHistoryLabel: "사용 가능한 버전 다운로드",
    versionColumnLabel: "버전",
    publishedColumnLabel: "배포일",
    downloadColumnLabel: "다운로드",
    recommendedLabel: "최신",
    selectVersionLabel: "버전 선택",
    selectedVersionLabel: "선택한 버전",
    compareWithLatest: "최신 버전과 비교",
    hideComparison: "비교 닫기",
    releaseDiffTitle: "릴리스 비교",
    releaseDiffFieldLabel: "항목",
    releaseDiffSelectedLabel: "선택됨",
    releaseDiffLatestLabel: "최신",
    releaseDiffChanged: "변경됨",
    releaseDiffUnchanged: "동일",
    readmeUnavailable: "이 버전의 문서를 불러올 수 없습니다.",
    readmeLoading: "이 버전의 문서를 불러오는 중...",
    copySha256: "SHA-256 복사",
    sha256Copied: "복사됨",
    sha256CopiedAnnouncement: "SHA-256 체크섬이 클립보드에 복사되었습니다.",
    sha256CopyFailed: "복사 실패",
    installGuideTitle: "설치 방법",
    installGuideStepDownload:
      "위에서 JAR 파일을 다운로드하고 필요 시 아래 SHA-256 체크섬을 확인하세요.",
    installGuideStepPlace: "다운로드한 .jar 파일을 Turboism의 plugins 폴더에 넣으세요.",
    installGuideStepApplyHotReload:
      "핫 업데이트 지원: Cubism을 재시작하지 않고도 이 플러그인을 로드하거나 업데이트할 수 있습니다.",
    installGuideStepApplyRestart:
      "재시작 필요: 이 JAR을 배치하거나 업데이트한 후 변경 사항을 적용하려면 Cubism Editor를 재시작하세요.",
    installGuideZipStepDownload:
      "위에서 Python 플러그인 .zip 패키지를 다운로드하고 필요 시 아래 SHA-256 체크섬을 확인하세요.",
    installGuideZipStepPlace:
      "다운로드한 .zip 파일을 Turboism 플러그인 관리자에서 설치하거나 압축을 풀어 Turboism의 plugins 폴더에 넣으세요.",
    installGuideZipStepApplyRestart:
      "재시작 필요: 이 .zip 패키지를 설치하거나 업데이트한 후 변경 사항을 적용하려면 Cubism Editor를 재시작하세요.",
    installGuideDocsLink: "설치 문서 보기",
    pluginDocumentationLabel: "플러그인 문서",
    downloadsCountLabel: "다운로드: {count}",
    likePluginLabel: "{name} 좋아요",
    likeToggleFailed: "좋아요 상태를 업데이트하지 못했습니다. 다시 시도해 주세요.",
    retryAction: "다시 시도",
    categoryNames: {
      modeling: "모델링",
      workflow: "워크플로",
      appearance: "외관",
      analysis: "분석",
      performance: "성능",
      integration: "통합",
      system: "시스템",
      development: "개발",
    },
    auth: {
      loadingSession: "GitHub 로그인 상태 확인 중...",
      signInWithGitHub: "GitHub로 로그인",
      signInWithDiscord: "Discord로 로그인",
      signInWithGoogle: "Google로 로그인",
      signInButton: "로그인",
      signInModalTitle: "로그인 방법 선택",
      closeModal: "닫기",
      devPreviewSignIn: "데모 계정 체험 (Dev Preview)",
      devPreviewBadge: "개발 프리뷰",
      mySubmissions: "내 제출 현황",
      submitPluginAction: "플러그인 제출",
      signOut: "로그아웃",
      signingOut: "로그아웃 중...",
      oauthUnavailable: "현재 서버에 로그인 수단이 설정되어 있지 않습니다.",
    },
  },
  en: {
    home: "Home",
    product: "Product",
    docs: "Docs",
    sdk: "SDK",
    plugins: "Plugins",
    learn: "Learn",
    chat: "Chat",
    download: "Download",
    github: "GitHub",
    contact: "Contact",
    report: "Report an issue",
    nominate: "Submit a plugin",
    request: "Plugin request",
    search: "Search plugins",
    all: "All plugins",
    language: "English",
    filter: "Filter",
    clearSearch: "Clear search",
    directoryLabel: "Plugin directory",
    writePluginDocsLink: "How to write your own plugin?",
    tagsLabel: "Plugin tags",
    tagsSectionLabel: "Tags",
    filterTagsPlaceholder: "Filter tags...",
    noMatchingTags: "No matching tags.",
    doneLabel: "Done",
    searchFilterLabel: "Search",
    tagFilterLabel: "Tag",
    showTags: "Show tags",
    hideTags: "Hide tags",
    categoriesLabel: "Plugin categories",
    allCategories: "All categories",
    sourceFilterLabel: "Source",
    allSources: "All sources",
    filteredResultsCount: "Showing {count} plugins",
    noMatchTitle: "No matching plugins.",
    noMatchGuidance: "Try another search or remove the filter.",
    emptyTitle: "No plugins listed yet.",
    emptyExplanation:
      "The directory is live before its first qualifying release. We will not fill it with planned or unavailable placeholders.",
    nominateQualifying: "Submit a qualifying third-party plugin",
    official: "Official",
    reviewed: "Third-party",
    thirdPartyNoticeTitle: "Third-party plugin disclaimer",
    thirdPartyNoticeBody:
      "This third-party plugin is contributed by a community developer and published automatically via the directory bot. Turboism does not guarantee the security, stability, or compatibility of third-party plugins. Inspect declared permissions and details before installing.",
    toggleNavigation: "Toggle navigation",
    selectLanguage: "Select language",
    latestVersionLabel: "Latest version",
    cubismVersionsLabel: "Supported Cubism versions",
    cubismIndependent: "Editor-independent",
    cubismAnyVersion: "Any Cubism version",
    sha256Label: "SHA-256",
    downloadJar: "Download JAR",
    downloadZip: "Download ZIP",
    runtimeFilterLabel: "Runtime",
    allRuntimes: "All runtimes",
    runtimeJava: "Java",
    runtimePython: "Python",
    viewRelease: "GitHub Release",
    backToDirectory: "Back to Directory",
    maintainerLabel: "Maintainer",
    verifiedGitHubAccountLabel: "Verified GitHub publisher",
    licenseLabel: "License",
    categoryLabel: "Category",
    channelLabel: "Channel",
    turboismApiLabel: "Turboism API",
    sourceLabel: "Source",
    projectHomepageLabel: "Project homepage",
    openRepository: "Open repository",
    openProjectHomepage: "Visit homepage",
    supportLabel: "Support",
    supportChannel: "Support channel",
    noneValue: "None",
    hotReloadLabel: "Hot update",
    hotUpdateSupported: "Hot update supported",
    hotUpdateRequiredRestart: "Restart Cubism to apply updates",
    activeFiltersLabel: "Active filters:",
    clearAllFilters: "Clear all",
    removeFilterLabel: "Remove {filter} filter",
    authorFilterLabel: "Author",
    licenseFilterLabel: "License",
    permissionsLabel: "Permissions",
    permissionScopeLabels: {
      application: "application scope",
      user: "user scope",
    },
    dependenciesLabel: "Dependencies",
    frameworkRequirementLabel: "Required Turboism version",
    previewOnlyLabel: "Preview",
    versionHistoryLabel: "Download available versions",
    versionColumnLabel: "Version",
    publishedColumnLabel: "Published",
    downloadColumnLabel: "Download",
    recommendedLabel: "Latest",
    selectVersionLabel: "Select version",
    selectedVersionLabel: "Selected version",
    compareWithLatest: "Compare with latest",
    hideComparison: "Hide comparison",
    releaseDiffTitle: "Release comparison",
    releaseDiffFieldLabel: "Field",
    releaseDiffSelectedLabel: "Selected",
    releaseDiffLatestLabel: "Latest",
    releaseDiffChanged: "Changed",
    releaseDiffUnchanged: "Unchanged",
    readmeUnavailable: "Documentation is unavailable for this version.",
    readmeLoading: "Loading documentation for this version...",
    copySha256: "Copy SHA-256",
    sha256Copied: "Copied",
    sha256CopiedAnnouncement: "SHA-256 checksum copied to clipboard.",
    sha256CopyFailed: "Copy failed",
    installGuideTitle: "How to install",
    installGuideStepDownload:
      "Download the JAR file above and optionally verify its SHA-256 checksum below.",
    installGuideStepPlace: "Place the downloaded .jar file into your Turboism plugins folder.",
    installGuideStepApplyHotReload:
      "Hot update supported: Turboism can load or update this plugin without restarting Cubism.",
    installGuideStepApplyRestart:
      "Restart required: restart Cubism Editor after placing or updating this JAR to apply changes.",
    installGuideZipStepDownload:
      "Download the Python plugin .zip package above and optionally verify its SHA-256 checksum below.",
    installGuideZipStepPlace:
      "Install the downloaded .zip via Turboism's Plugin Manager, or extract its folder into your Turboism plugins directory.",
    installGuideZipStepApplyRestart:
      "Restart required: restart Cubism Editor after installing or updating this .zip package to apply changes.",
    installGuideDocsLink: "Installation docs",
    pluginDocumentationLabel: "Plugin documentation",
    downloadsCountLabel: "Downloads: {count}",
    likePluginLabel: "Like {name}",
    likeToggleFailed: "Couldn't update like. Please try again.",
    retryAction: "Retry",
    categoryNames: {
      modeling: "Modeling",
      workflow: "Workflow",
      appearance: "Appearance",
      analysis: "Analysis",
      performance: "Performance",
      integration: "Integration",
      system: "System",
      development: "Development",
    },
    auth: {
      loadingSession: "Checking GitHub session...",
      signInWithGitHub: "Sign in with GitHub",
      signInWithDiscord: "Sign in with Discord",
      signInWithGoogle: "Sign in with Google",
      signInButton: "Sign in",
      signInModalTitle: "Choose sign-in method",
      closeModal: "Close",
      devPreviewSignIn: "Demo Sign-In (Dev Preview)",
      devPreviewBadge: "Dev Preview",
      mySubmissions: "My submissions",
      submitPluginAction: "Submit plugin",
      signOut: "Sign out",
      signingOut: "Signing out...",
      oauthUnavailable: "Sign-in providers are not configured on this server.",
    },
  },
  zh: {
    home: "首页",
    product: "产品",
    docs: "文档",
    sdk: "SDK",
    plugins: "插件",
    learn: "学习",
    chat: "聊天",
    download: "下载",
    github: "GitHub",
    contact: "联系我们",
    report: "反馈目录问题",
    nominate: "提交插件",
    request: "插件请求",
    search: "搜索插件",
    all: "全部插件",
    language: "简体中文",
    filter: "筛选",
    clearSearch: "清除搜索",
    directoryLabel: "插件目录",
    writePluginDocsLink: "如何编写自己的插件？",
    tagsLabel: "插件标签",
    tagsSectionLabel: "标签",
    filterTagsPlaceholder: "筛选标签...",
    noMatchingTags: "没有匹配的标签。",
    doneLabel: "完成",
    searchFilterLabel: "搜索",
    tagFilterLabel: "标签",
    showTags: "展开标签",
    hideTags: "收起标签",
    categoriesLabel: "插件分类",
    allCategories: "全部分类",
    sourceFilterLabel: "插件来源",
    allSources: "全部来源",
    filteredResultsCount: "已显示 {count} 个插件",
    noMatchTitle: "没有匹配的插件。",
    noMatchGuidance: "请尝试其他关键词或清除筛选条件。",
    emptyTitle: "暂无已收录插件。",
    emptyExplanation:
      "目录已上线，正在等待首个符合收录条件的正式版本。我们不会用计划中或尚不可用的占位插件填充目录。",
    nominateQualifying: "提交符合条件的第三方插件",
    official: "官方",
    reviewed: "第三方",
    thirdPartyNoticeTitle: "第三方插件免责声明",
    thirdPartyNoticeBody:
      "本插件由社区第三方开发者提交并通过机器人自动合入发布。Turboism 官方不保证第三方插件的安全性、稳定性及兼容性问题，安装前请自行核查插件声明的权限与来源信息。",
    toggleNavigation: "切换导航",
    selectLanguage: "选择语言",
    latestVersionLabel: "最新版本",
    cubismVersionsLabel: "支持的 Cubism 版本",
    cubismIndependent: "不依赖特定 Cubism 版本",
    cubismAnyVersion: "不限 Cubism 版本",
    sha256Label: "SHA-256 校验和",
    downloadJar: "下载 JAR",
    downloadZip: "下载 ZIP",
    runtimeFilterLabel: "运行时",
    allRuntimes: "全部运行时",
    runtimeJava: "Java",
    runtimePython: "Python",
    viewRelease: "GitHub Release",
    backToDirectory: "返回插件目录",
    maintainerLabel: "维护者",
    verifiedGitHubAccountLabel: "已核验 GitHub 提交账号",
    licenseLabel: "许可证",
    categoryLabel: "分类",
    channelLabel: "通道",
    turboismApiLabel: "Turboism API 范围",
    sourceLabel: "源码仓库",
    projectHomepageLabel: "项目主页",
    openRepository: "打开源码仓库",
    openProjectHomepage: "访问项目主页",
    supportLabel: "支持渠道",
    supportChannel: "问题与支持",
    noneValue: "无",
    hotReloadLabel: "热更新",
    hotUpdateSupported: "支持热更新",
    hotUpdateRequiredRestart: "更新后需重启 Cubism",
    activeFiltersLabel: "已启用的筛选：",
    clearAllFilters: "清除全部",
    removeFilterLabel: "移除{filter}筛选",
    authorFilterLabel: "作者",
    licenseFilterLabel: "许可证",
    permissionsLabel: "声明权限",
    permissionScopeLabels: {
      application: "应用级权限",
      user: "用户级权限",
    },
    dependenciesLabel: "插件依赖",
    frameworkRequirementLabel: "需要的 Turboism 版本",
    previewOnlyLabel: "预览版",
    versionHistoryLabel: "下载可用版本",
    versionColumnLabel: "版本",
    publishedColumnLabel: "发布日期",
    downloadColumnLabel: "下载",
    recommendedLabel: "最新",
    selectVersionLabel: "选择版本",
    selectedVersionLabel: "当前所选版本",
    compareWithLatest: "与最新版本对比",
    hideComparison: "收起对比",
    releaseDiffTitle: "版本对比",
    releaseDiffFieldLabel: "项目",
    releaseDiffSelectedLabel: "已选版本",
    releaseDiffLatestLabel: "最新版本",
    releaseDiffChanged: "有变化",
    releaseDiffUnchanged: "无变化",
    readmeUnavailable: "此版本文档暂不可用。",
    readmeLoading: "正在加载此版本的文档...",
    copySha256: "复制 SHA-256",
    sha256Copied: "已复制",
    sha256CopiedAnnouncement: "SHA-256 校验和已复制到剪贴板。",
    sha256CopyFailed: "复制失败",
    installGuideTitle: "如何安装",
    installGuideStepDownload: "在上方下载 JAR 文件，并可核对下方的 SHA-256 校验和。",
    installGuideStepPlace: "将下载的 .jar 文件放入 Turboism 的 plugins 文件夹中。",
    installGuideStepApplyHotReload: "支持热更新：无需重启 Cubism，Turboism 即可加载或更新此插件。",
    installGuideStepApplyRestart:
      "需要重启：放入或更新此 JAR 后，请重启 Cubism Editor 以使更改生效。",
    installGuideZipStepDownload:
      "在上方下载 Python 插件 .zip 压缩包，并可核对下方的 SHA-256 校验和。",
    installGuideZipStepPlace:
      "在 Turboism 插件管理器中直接安装此 .zip 包，或将其解压到 Turboism 的 plugins 文件夹中。",
    installGuideZipStepApplyRestart:
      "需要重启：安装或更新此 .zip 插件包后，请重启 Cubism Editor 以使更改生效。",
    installGuideDocsLink: "查看安装文档",
    pluginDocumentationLabel: "插件文档",
    downloadsCountLabel: "下载量：{count}",
    likePluginLabel: "点赞 {name}",
    likeToggleFailed: "点赞状态更新失败，请重试。",
    retryAction: "重试",
    categoryNames: {
      modeling: "建模",
      workflow: "工作流",
      appearance: "外观",
      analysis: "分析",
      performance: "性能",
      integration: "集成",
      system: "系统",
      development: "开发",
    },
    auth: {
      loadingSession: "正在检查 GitHub 登录状态...",
      signInWithGitHub: "GitHub 登录",
      signInWithDiscord: "Discord 登录",
      signInWithGoogle: "Google 登录",
      signInButton: "登录",
      signInModalTitle: "选择登录方式",
      closeModal: "关闭",
      devPreviewSignIn: "演示账号一键体验 (Dev Preview)",
      devPreviewBadge: "开发预览",
      mySubmissions: "我的插件",
      submitPluginAction: "提交插件",
      signOut: "退出",
      signingOut: "正在退出...",
      oauthUnavailable: "当前服务器尚未配置登录渠道。",
    },
  },
  ja: {
    home: "ホーム",
    product: "プロダクト",
    docs: "ドキュメント",
    sdk: "SDK",
    plugins: "プラグイン",
    learn: "学ぶ",
    chat: "チャット",
    download: "ダウンロード",
    github: "GitHub",
    contact: "お問い合わせ",
    report: "問題を報告",
    nominate: "プラグインを提出",
    request: "プラグインをリクエスト",
    search: "プラグインを検索",
    all: "すべてのプラグイン",
    language: "日本語",
    filter: "絞り込み",
    clearSearch: "検索をクリア",
    directoryLabel: "プラグインディレクトリ",
    writePluginDocsLink: "プラグインの作り方",
    tagsLabel: "プラグインタグ",
    tagsSectionLabel: "タグ",
    filterTagsPlaceholder: "タグを絞り込む...",
    noMatchingTags: "一致するタグがありません。",
    doneLabel: "完了",
    searchFilterLabel: "検索",
    tagFilterLabel: "タグ",
    showTags: "タグを表示",
    hideTags: "タグを閉じる",
    categoriesLabel: "プラグインカテゴリ",
    allCategories: "すべてのカテゴリ",
    sourceFilterLabel: "公開元",
    allSources: "すべて",
    filteredResultsCount: "{count} 件のプラグインを表示中",
    noMatchTitle: "一致するプラグインはありません。",
    noMatchGuidance: "別のキーワードを試すか、フィルターを解除してください。",
    emptyTitle: "掲載中のプラグインはまだありません。",
    emptyExplanation:
      "ディレクトリは公開されていますが、掲載条件を満たす最初のリリースを待っています。予定段階または利用できないプラグインで埋めることはありません。",
    nominateQualifying: "条件を満たすサードパーティプラグインを提出",
    official: "公式",
    reviewed: "サードパーティ",
    thirdPartyNoticeTitle: "サードパーティプラグイン免責事項",
    thirdPartyNoticeBody:
      "このプラグインはコミュニティ開発者によって提出され、ボットにより自動公開されたサードパーティ製プラグインです。Turboism はサードパーティ製プラグインの安全性・動作・互換性を保証しません。導入前に権限と詳細を確認してください。",
    toggleNavigation: "ナビゲーションを切り替える",
    selectLanguage: "言語を選択",
    latestVersionLabel: "最新バージョン",
    cubismVersionsLabel: "対応 Cubism バージョン",
    cubismIndependent: "Cubism バージョン非依存",
    cubismAnyVersion: "Cubism バージョン不問",
    sha256Label: "SHA-256",
    downloadJar: "JAR をダウンロード",
    downloadZip: "ZIP をダウンロード",
    runtimeFilterLabel: "ランタイム",
    allRuntimes: "すべて",
    runtimeJava: "Java",
    runtimePython: "Python",
    viewRelease: "GitHub リリース",
    backToDirectory: "ディレクトリに戻る",
    maintainerLabel: "メンテナー",
    verifiedGitHubAccountLabel: "確認済み GitHub 提出アカウント",
    licenseLabel: "ライセンス",
    categoryLabel: "カテゴリ",
    channelLabel: "チャンネル",
    turboismApiLabel: "Turboism API",
    sourceLabel: "ソース",
    projectHomepageLabel: "プロジェクトホームページ",
    openRepository: "リポジトリを開く",
    openProjectHomepage: "ホームページを開く",
    supportLabel: "サポート",
    supportChannel: "サポートチャンネル",
    noneValue: "なし",
    hotReloadLabel: "ホットアップデート",
    hotUpdateSupported: "ホットアップデート対応",
    hotUpdateRequiredRestart: "更新の適用には Cubism の再起動が必要",
    activeFiltersLabel: "適用中のフィルター：",
    clearAllFilters: "すべてクリア",
    removeFilterLabel: "{filter}フィルターを削除",
    authorFilterLabel: "作成者",
    licenseFilterLabel: "ライセンス",
    permissionsLabel: "権限",
    permissionScopeLabels: {
      application: "アプリケーションスコープ",
      user: "ユーザースコープ",
    },
    dependenciesLabel: "依存関係",
    frameworkRequirementLabel: "必要な Turboism バージョン",
    previewOnlyLabel: "プレビュー",
    versionHistoryLabel: "利用可能なバージョンをダウンロード",
    versionColumnLabel: "バージョン",
    publishedColumnLabel: "公開日",
    downloadColumnLabel: "ダウンロード",
    recommendedLabel: "最新",
    selectVersionLabel: "バージョンを選択",
    selectedVersionLabel: "選択中のバージョン",
    compareWithLatest: "最新版と比較",
    hideComparison: "比較を閉じる",
    releaseDiffTitle: "リリース比較",
    releaseDiffFieldLabel: "項目",
    releaseDiffSelectedLabel: "選択中",
    releaseDiffLatestLabel: "最新",
    releaseDiffChanged: "変更あり",
    releaseDiffUnchanged: "変更なし",
    readmeUnavailable: "このバージョンのドキュメントは利用できません。",
    readmeLoading: "このバージョンのドキュメントを読み込み中...",
    copySha256: "SHA-256 をコピー",
    sha256Copied: "コピーしました",
    sha256CopiedAnnouncement: "SHA-256 チェックサムをクリップボードにコピーしました。",
    sha256CopyFailed: "コピー失敗",
    installGuideTitle: "インストール方法",
    installGuideStepDownload:
      "上のボタンから JAR ファイルをダウンロードし、必要に応じて下の SHA-256 チェックサムを確認します。",
    installGuideStepPlace:
      "ダウンロードした .jar ファイルを Turboism の plugins フォルダに配置します。",
    installGuideStepApplyHotReload:
      "ホットアップデート対応：Cubism を再起動せずにプラグインの読み込み・更新が可能です。",
    installGuideStepApplyRestart:
      "再起動が必要：この JAR を配置または更新した後、変更を反映するには Cubism Editor を再起動してください。",
    installGuideZipStepDownload:
      "上のボタンから Python プラグインの .zip パッケージをダウンロードし、必要に応じて下の SHA-256 チェックサムを確認します。",
    installGuideZipStepPlace:
      "ダウンロードした .zip ファイルを Turboism のプラグインマネージャーからインストールするか、Turboism の plugins フォルダに展開します。",
    installGuideZipStepApplyRestart:
      "再起動が必要：この .zip パッケージをインストールまたは更新した後、変更を反映するには Cubism Editor を再起動してください。",
    installGuideDocsLink: "インストールガイド",
    pluginDocumentationLabel: "プラグインドキュメント",
    downloadsCountLabel: "ダウンロード数：{count}",
    likePluginLabel: "{name}にいいね",
    likeToggleFailed: "いいねの更新に失敗しました。もう一度お試しください。",
    retryAction: "再試行",
    categoryNames: {
      modeling: "モデリング",
      workflow: "ワークフロー",
      appearance: "外観",
      analysis: "分析",
      performance: "パフォーマンス",
      integration: "統合",
      system: "システム",
      development: "開発",
    },
    auth: {
      loadingSession: "GitHub セッションを確認中...",
      signInWithGitHub: "GitHub でサインイン",
      signInWithDiscord: "Discord でサインイン",
      signInWithGoogle: "Google でサインイン",
      signInButton: "ログイン",
      signInModalTitle: "ログイン方法を選択",
      closeModal: "閉じる",
      devPreviewSignIn: "デモアカウントで体験 (Dev Preview)",
      devPreviewBadge: "開発プレビュー",
      mySubmissions: "マイ提出一覧",
      submitPluginAction: "プラグインを提出",
      signOut: "サインアウト",
      signingOut: "サインアウト中...",
      oauthUnavailable: "このサーバーではサインイン方法が設定されていません。",
    },
  },
};

const LanguageContext = createContext<{
  language: Language;
  catalogLocale: CatalogLocale;
  copy: Copy;
  setLanguage: (language: Language) => void;
}>({ language: "en", catalogLocale: "en", copy: copy.en, setLanguage: () => undefined });

const isLanguage = (value: string | null | undefined): value is Language =>
  value === "en" || value === "zh" || value === "ja" || value === "ko";

function readLanguageCookie(): Language | null {
  return readLanguagePreference();
}

function persistLanguage(language: Language) {
  persistLanguagePreference(language);
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguage] = useState<Language>("en");
  const [browserHint, setBrowserHint] = useState<string>("en");

  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    } catch {
      // Continue with the shared cookie or browser language.
    }

    const navLang = navigator.language || "en";
    const nextLanguage =
      readLanguageCookie() ??
      (isLanguage(saved) ? saved : null) ??
      (navLang.toLowerCase().startsWith("zh")
        ? "zh"
        : navLang.toLowerCase().startsWith("ja")
          ? "ja"
          : navLang.toLowerCase().startsWith("ko")
            ? "ko"
            : "en");
    persistLanguage(nextLanguage);
    const timer = window.setTimeout(() => {
      setBrowserHint(navLang);
      setLanguage(nextLanguage);
    }, 0);
    const update = () => {
      const selected = readLanguagePreference();
      if (selected) setLanguage(selected);
    };
    window.addEventListener("turboism:language", update);
    window.addEventListener("storage", update);
    window.addEventListener("pageshow", update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("turboism:language", update);
      window.removeEventListener("storage", update);
      window.removeEventListener("pageshow", update);
    };
  }, []);

  function changeLanguage(nextLanguage: Language) {
    persistLanguage(nextLanguage);
    setLanguage(nextLanguage);
  }

  const catalogLocale = normalizeCatalogLocale(language, browserHint);

  return (
    <LanguageContext.Provider
      value={{ language, catalogLocale, copy: copy[language], setLanguage: changeLanguage }}
    >
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}
