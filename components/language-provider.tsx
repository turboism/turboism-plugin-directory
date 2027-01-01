"use client";
import { persistLanguagePreference, readLanguagePreference } from "@/brand/language-preference.mjs";
import { normalizeCatalogLocale, type CatalogLocale } from "@/lib/directory-view.mjs";
import { createContext, useContext, useEffect, useState } from "react";
import {
  PERMISSION_NAMESPACE_SHORT_LABELS,
  PERMISSION_SWITCH_HINTS,
  PERMISSION_TITLES,
} from "../lib/permissions/titles.mjs";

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
  likedPlugins: string;
  submitPluginAction: string;
  signOut: string;
  signingOut: string;
  oauthUnavailable: string;
  otherProvidersUnavailable: string;
  oauthErrorTitle: string;
  oauthErrorAccessDenied: string;
  oauthErrorAccessDeniedGeneric: string;
  oauthErrorFlowInvalid: string;
  oauthErrorNotConfigured: string;
  oauthErrorNotConfiguredGeneric: string;
  oauthErrorExchangeFailed: string;
  oauthErrorExchangeFailedGeneric: string;
  oauthErrorRetry: string;
  oauthErrorSwitchMethod: string;
  oauthErrorDismiss: string;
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
  notFoundEyebrow: string;
  notFoundTitle: string;
  notFoundDescription: string;
  notFoundAction: string;
  writePluginDocsLink: string;
  tagsLabel: string;
  tagsSectionLabel: string;
  tagsMatchAllHint: string;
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
  paginationNavLabel: string;
  paginationTopNavLabel: string;
  paginationBottomNavLabel: string;
  paginationPrevious: string;
  paginationNext: string;
  paginationPageLabel: string;
  paginationPageStatus: string;
  paginationRangeSummary: string;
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
  dismissLikeError: string;
  dismissVisibilityNotice: string;
  downloadJar: string;
  downloadZip: string;
  runtimeFilterLabel: string;
  allRuntimes: string;
  runtimeJava: string;
  runtimePython: string;
  sortByLabel: string;
  sortDirectionLabel: string;
  sortFieldLabel: string;
  sortAscending: string;
  sortDescending: string;
  sortFieldPublished: string;
  sortFieldDownloads: string;
  sortFieldLikes: string;
  sortFieldRating: string;
  ratingBadgeLabel: string;
  ratingNoReviews: string;
  jumpToReviewsLabel: string;
  sortFieldName: string;
  cubismVersionFilterLabel: string;
  allCubismVersions: string;
  turboismApiFilterLabel: string;
  turboismApiFilterPlaceholder: string;
  turboismApiUseStableLabel: string;
  turboismApiInvalidHint: string;
  turboismApiInvalidKeepingHint: string;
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
  reportAndSecurityLabel: string;
  reportThisPlugin: string;
  reportSecurityPrivately: string;
  reportTriageHint: string;
  noneValue: string;
  hotReloadLabel: string;
  requiresPythonLabel: string;
  hotUpdateSupported: string;
  hotUpdateRequiredRestart: string;
  activeFiltersLabel: string;
  clearAllFilters: string;
  clearSearchOnly: string;
  removeFilterLabel: string;
  authorFilterLabel: string;
  viewPublisherPage: string;
  viewPublisherProfileAria: string;
  licenseFilterLabel: string;
  permissionsLabel: string;
  permissionScopeLabels: Record<string, string>;
  permissionRiskTierLabels: Record<"system" | "model_data" | "editor_ui", string>;
  permissionRiskTierDescriptions: Record<"system" | "model_data" | "editor_ui", string>;
  permissionSystemAccessSummary: string;
  permissionNoSystemAccess: string;
  permissionFilterLabel: string;
  permissionAccessAll: string;
  permissionAccessEditorOnly: string;
  permissionAccessSystem: string;
  permissionNamespaceFilterLabel: string;
  permissionNamespaceShortLabels: Record<"file" | "network" | "process" | "host", string>;
  permissionSwitchHint: string;
  permissionCardLinkAria: string;
  permissionAuthorNoteLabel: string;
  permissionJumpToSection: string;
  permissionTitles: Record<string, string>;
  permissionNamespaceFallbackTitles: Record<string, string>;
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
  releaseDiffAdded: string;
  releaseDiffRemoved: string;
  readmeUnavailable: string;
  readmeLoading: string;
  changelogTitle: string;
  changelogLoading: string;
  changelogUnavailable: string;
  changelogLoadFailed: string;
  viewReleaseNotes: string;
  viewReleaseNotesForVersion: string;
  showChangelog: string;
  hideChangelog: string;
  changelogColumnLabel: string;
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
  likedFilterLabel: string;
  likedOnlyFilterLabel: string;
  likedSyncLoading: string;
  likedSyncErrorTitle: string;
  likedSyncErrorGuidance: string;
  directoryPageLoading: string;
  directoryPageErrorTitle: string;
  directoryPageErrorGuidance: string;
  noLikedPluginsTitle: string;
  noLikedPluginsGuidance: string;
  noLikedMatchTitle: string;
  noLikedMatchGuidance: string;
  sameAuthorPluginsTitle: string;
  relatedPluginsTitle: string;
  browseAuthorPlugins: string;
  browseCategoryPlugins: string;
  relationReasonSameAuthor: string;
  relationReasonSameCategory: string;
  relationReasonSharedTags: string;
  relationReasonSameRuntime: string;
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
    notFoundEyebrow: "404",
    notFoundTitle: "해당 플러그인을 찾을 수 없습니다.",
    notFoundDescription: "항목이 존재하지 않거나 디렉터리에서 내려갔을 수 있습니다.",
    notFoundAction: "디렉터리로 돌아가기",
    writePluginDocsLink: "나만의 플러그인을 만드는 방법",
    tagsLabel: "플러그인 태그",
    tagsSectionLabel: "태그",
    tagsMatchAllHint: "선택한 태그를 모두 포함",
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
    paginationNavLabel: "플러그인 목록 페이지 탐색",
    paginationTopNavLabel: "상단 플러그인 목록 페이지 탐색",
    paginationBottomNavLabel: "하단 플러그인 목록 페이지 탐색",
    paginationPrevious: "이전",
    paginationNext: "다음",
    paginationPageLabel: "{page}페이지",
    paginationPageStatus: "{page} / {total}페이지",
    paginationRangeSummary: "전체 {total}개 중 {start}–{end} 표시",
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
    dismissLikeError: "좋아요 오류 알림 닫기",
    dismissVisibilityNotice: "공개 상태 알림 닫기",
    downloadJar: "JAR 다운로드",
    downloadZip: "ZIP 다운로드",
    runtimeFilterLabel: "런타임",
    allRuntimes: "전체",
    runtimeJava: "Java",
    runtimePython: "Python",
    sortByLabel: "정렬",
    sortDirectionLabel: "정렬 방향",
    sortFieldLabel: "정렬 기준",
    sortAscending: "오름차순",
    sortDescending: "내림차순",
    sortFieldPublished: "최신 릴리스",
    sortFieldDownloads: "다운로드 수",
    sortFieldLikes: "좋아요 수",
    sortFieldRating: "평점",
    ratingBadgeLabel: "5점 만점 중 {rating}점 ({count}개 리뷰)",
    ratingNoReviews: "리뷰 없음",
    jumpToReviewsLabel: "평점 및 리뷰로 이동",
    sortFieldName: "이름",
    cubismVersionFilterLabel: "Cubism 버전",
    allCubismVersions: "모든 Cubism 버전",
    turboismApiFilterLabel: "Turboism API",
    turboismApiFilterPlaceholder: "예: 0.67.4",
    turboismApiUseStableLabel: "안정 버전 사용 ({version})",
    turboismApiInvalidHint:
      "x.y.z 형식(예: 0.67.4)으로 입력하세요. 입력값은 아직 적용되지 않았습니다.",
    turboismApiInvalidKeepingHint:
      "x.y.z 형식(예: 0.67.4)으로 입력하세요. 미적용 상태로 {version} 필터가 유지됩니다.",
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
    reportAndSecurityLabel: "신고 및 보안",
    reportThisPlugin: "이 플러그인 신고",
    reportSecurityPrivately: "보안 문제 비공개 제보",
    reportTriageHint:
      "다운로드 오류, 메타데이터 불일치 또는 정책 위반은 디렉터리 신고를, 악성 코드 의심이나 보안 취약점은 비공개 보안 권고를 이용해 주세요.",
    noneValue: "없음",
    hotReloadLabel: "핫 업데이트",
    requiresPythonLabel: "Python 버전 요구사항",
    hotUpdateSupported: "핫 업데이트 지원",
    hotUpdateRequiredRestart: "업데이트를 적용하려면 Cubism 재시작 필요",
    activeFiltersLabel: "적용된 필터:",
    clearAllFilters: "모두 지우기",
    clearSearchOnly: "검색어만 지우기",
    removeFilterLabel: "{filter} 필터 제거",
    authorFilterLabel: "작성자",
    viewPublisherPage: "게시자 페이지 보기",
    viewPublisherProfileAria: "{name} 게시자 페이지 보기",
    licenseFilterLabel: "라이선스",
    permissionsLabel: "권한",
    permissionScopeLabels: {
      application: "애플리케이션 범위",
      user: "사용자 범위",
    },
    permissionRiskTierLabels: {
      system: "시스템 접근",
      model_data: "모델 및 프로젝트 데이터",
      editor_ui: "에디터 UI",
    },
    permissionRiskTierDescriptions: {
      system: "로컬 파일, 네트워크 통신, 외부 프로세스 또는 네이티브 호스트 기능에 접근합니다.",
      model_data: "Cubism 모델·프로젝트 데이터, 플러그인 설정, 액션 및 이벤트를 읽거나 수정합니다.",
      editor_ui: "에디터 툴바, 메뉴, 패널, 오버레이 및 시각적 안내를 추가하거나 조정합니다.",
    },
    permissionSystemAccessSummary: "시스템 접근 {count}건",
    permissionNoSystemAccess: "시스템 접근 없음",
    permissionFilterLabel: "권한 수준",
    permissionAccessAll: "전체",
    permissionAccessEditorOnly: "에디터 전용",
    permissionAccessSystem: "시스템 권한",
    permissionNamespaceFilterLabel: "시스템 권한 유형",
    permissionNamespaceShortLabels: PERMISSION_NAMESPACE_SHORT_LABELS.ko,
    permissionSwitchHint: PERMISSION_SWITCH_HINTS.ko,
    permissionCardLinkAria: "{name}의 선언된 권한 보기: {summary}",
    permissionAuthorNoteLabel: "작성자 설명",
    permissionJumpToSection: "선언된 권한 확인하기",
    permissionTitles: PERMISSION_TITLES.ko,
    permissionNamespaceFallbackTitles: {
      process: "외부 프로세스 제어",
      network: "네트워크 접근",
      file: "로컬 파일 시스템 접근",
      host: "고급 호스트 시스템 접근",
      cubism: "Cubism 모델·프로젝트 기능",
      config: "플러그인 설정 접근",
      mcp: "MCP 자동화 연결",
      action: "에디터 액션 연동",
      event: "플러그인 이벤트 통신",
      performance: "성능 모니터링 데이터",
      plugin: "플러그인 생명주기 연동",
      ui: "에디터 UI 확장",
      unknown: "기타 플러그인 기능",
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
    releaseDiffAdded: "추가됨",
    releaseDiffRemoved: "제거됨",
    readmeUnavailable: "이 버전의 문서를 불러올 수 없습니다.",
    readmeLoading: "이 버전의 문서를 불러오는 중...",
    changelogTitle: "릴리스 노트 / 변경 로그",
    changelogLoading: "변경 로그를 불러오는 중...",
    changelogUnavailable: "이 버전의 인라인 변경 로그가 없습니다.",
    changelogLoadFailed: "변경 로그를 불러오지 못했습니다.",
    viewReleaseNotes: "Release 페이지",
    viewReleaseNotesForVersion: "v{version} 릴리스 페이지 열기",
    showChangelog: "변경 로그",
    hideChangelog: "접기",
    changelogColumnLabel: "변경 로그",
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
    likedFilterLabel: "좋아요",
    likedOnlyFilterLabel: "좋아요한 플러그인만",
    likedSyncLoading: "좋아요 목록을 동기화하는 중...",
    likedSyncErrorTitle: "좋아요한 플러그인을 불러오지 못했습니다.",
    likedSyncErrorGuidance:
      "지금은 좋아요 목록을 동기화할 수 없습니다. 다시 시도하거나 필터를 초기화해 전체 디렉터리를 둘러보세요.",
    directoryPageLoading: "플러그인 목록을 불러오는 중...",
    directoryPageErrorTitle: "플러그인 목록을 불러오지 못했습니다.",
    directoryPageErrorGuidance:
      "지금은 디렉터리 결과를 가져올 수 없습니다. 다시 시도하거나 필터를 초기화해 주세요.",
    noLikedPluginsTitle: "아직 좋아요한 플러그인이 없습니다.",
    noLikedPluginsGuidance: "플러그인 카드나 상세 페이지에서 하트를 눌러 즐겨찾기를 모아보세요.",
    noLikedMatchTitle: "현재 필터와 일치하는 좋아요한 플러그인이 없습니다.",
    noLikedMatchGuidance: "일부 필터를 해제하거나 검색어를 변경해 보세요.",
    sameAuthorPluginsTitle: "{author}의 다른 플러그인",
    relatedPluginsTitle: "관련 플러그인",
    browseAuthorPlugins: "{author}의 모든 플러그인 보기",
    browseCategoryPlugins: "{category} 전체 보기",
    relationReasonSameAuthor: "같은 작성자",
    relationReasonSameCategory: "같은 카테고리",
    relationReasonSharedTags: "공통 태그",
    relationReasonSameRuntime: "같은 런타임",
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
      loadingSession: "로그인 상태 확인 중...",
      signInWithGitHub: "GitHub로 로그인",
      signInWithDiscord: "Discord로 로그인",
      signInWithGoogle: "Google로 로그인",
      signInButton: "로그인",
      signInModalTitle: "로그인 방법 선택",
      closeModal: "닫기",
      devPreviewSignIn: "데모 계정 체험 (Dev Preview)",
      devPreviewBadge: "개발 프리뷰",
      mySubmissions: "내 제출 현황",
      likedPlugins: "좋아요",
      submitPluginAction: "플러그인 제출",
      signOut: "로그아웃",
      signingOut: "로그아웃 중...",
      oauthUnavailable: "현재 서버에 로그인 수단이 설정되어 있지 않습니다.",
      otherProvidersUnavailable: "다른 로그인 수단은 현재 환경에서 비활성화되어 있습니다.",
      oauthErrorTitle: "로그인을 완료하지 못했습니다",
      oauthErrorAccessDenied:
        "{provider} 인증이 취소되었습니다. 다시 시도하거나 다른 로그인 방법을 선택하세요.",
      oauthErrorAccessDeniedGeneric:
        "인증이 취소되었습니다. 다시 시도하거나 다른 로그인 방법을 선택하세요.",
      oauthErrorFlowInvalid:
        "로그인 세션이 만료되었거나 확인할 수 없습니다. 로그인을 다시 시작해 주세요.",
      oauthErrorNotConfigured:
        "현재 서버에 {provider} 로그인이 설정되어 있지 않습니다. 다른 로그인 방법을 선택하세요.",
      oauthErrorNotConfiguredGeneric:
        "현재 서버에 해당 로그인 방법이 설정되어 있지 않습니다. 다른 로그인 방법을 선택하세요.",
      oauthErrorExchangeFailed:
        "{provider} 로그인을 완료할 수 없습니다. 다시 시도하거나 다른 방법을 선택하세요.",
      oauthErrorExchangeFailedGeneric:
        "일시적으로 로그인할 수 없습니다. 다시 시도하거나 다른 방법을 선택하세요.",
      oauthErrorRetry: "다시 시도",
      oauthErrorSwitchMethod: "다른 방법으로 로그인",
      oauthErrorDismiss: "알림 닫기",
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
    notFoundEyebrow: "404",
    notFoundTitle: "That plugin is not listed.",
    notFoundDescription:
      "The listing may not exist, or may have been withdrawn from the directory.",
    notFoundAction: "Return to the directory",
    writePluginDocsLink: "How to write your own plugin?",
    tagsLabel: "Plugin tags",
    tagsSectionLabel: "Tags",
    tagsMatchAllHint: "Matches all selected tags",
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
    paginationNavLabel: "Plugin directory pagination",
    paginationTopNavLabel: "Top plugin directory pagination",
    paginationBottomNavLabel: "Bottom plugin directory pagination",
    paginationPrevious: "Previous",
    paginationNext: "Next",
    paginationPageLabel: "Page {page}",
    paginationPageStatus: "Page {page} of {total}",
    paginationRangeSummary: "Showing {start}–{end} of {total}",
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
    dismissLikeError: "Dismiss like error",
    dismissVisibilityNotice: "Dismiss visibility notice",
    downloadJar: "Download JAR",
    downloadZip: "Download ZIP",
    runtimeFilterLabel: "Runtime",
    allRuntimes: "All runtimes",
    runtimeJava: "Java",
    runtimePython: "Python",
    sortByLabel: "Sort",
    sortDirectionLabel: "Order",
    sortFieldLabel: "Sort by",
    sortAscending: "Ascending",
    sortDescending: "Descending",
    sortFieldPublished: "Newest release",
    sortFieldDownloads: "Downloads",
    sortFieldLikes: "Likes",
    sortFieldRating: "Rating",
    ratingBadgeLabel: "{rating} out of 5 stars ({count} reviews)",
    ratingNoReviews: "No reviews",
    jumpToReviewsLabel: "Jump to ratings and reviews",
    sortFieldName: "Name",
    cubismVersionFilterLabel: "Cubism version",
    allCubismVersions: "All Cubism versions",
    turboismApiFilterLabel: "Turboism API",
    turboismApiFilterPlaceholder: "e.g. 0.67.4",
    turboismApiUseStableLabel: "Use stable ({version})",
    turboismApiInvalidHint: "Use x.y.z format (e.g. 0.67.4). Filter is not applied yet.",
    turboismApiInvalidKeepingHint:
      "Use x.y.z format (e.g. 0.67.4). Not applied; still filtering by {version}.",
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
    reportAndSecurityLabel: "Report & security",
    reportThisPlugin: "Report this plugin",
    reportSecurityPrivately: "Report security issue privately",
    reportTriageHint:
      "Use the directory report for broken downloads, inaccurate metadata, or policy issues. Use private security advisories for suspected malicious code or vulnerabilities.",
    noneValue: "None",
    hotReloadLabel: "Hot update",
    requiresPythonLabel: "Python requirement",
    hotUpdateSupported: "Hot update supported",
    hotUpdateRequiredRestart: "Restart Cubism to apply updates",
    activeFiltersLabel: "Active filters:",
    clearAllFilters: "Clear all",
    clearSearchOnly: "Clear search only",
    removeFilterLabel: "Remove {filter} filter",
    authorFilterLabel: "Author",
    viewPublisherPage: "View publisher page",
    viewPublisherProfileAria: "View publisher page for {name}",
    licenseFilterLabel: "License",
    permissionsLabel: "Permissions",
    permissionScopeLabels: {
      application: "application scope",
      user: "user scope",
    },
    permissionRiskTierLabels: {
      system: "System access",
      model_data: "Model and project data",
      editor_ui: "Editor UI",
    },
    permissionRiskTierDescriptions: {
      system:
        "Can access local files, make network requests, run external processes, or use low-level host APIs.",
      model_data:
        "Reads or modifies Cubism models, project metadata, plugin settings, actions, or events.",
      editor_ui:
        "Adds or updates toolbars, menus, panels, overlays, dialogs, and visual hints inside the editor.",
    },
    permissionSystemAccessSummary: "System access: {count}",
    permissionNoSystemAccess: "No system access",
    permissionFilterLabel: "Permissions",
    permissionAccessAll: "All",
    permissionAccessEditorOnly: "Editor only",
    permissionAccessSystem: "System access",
    permissionNamespaceFilterLabel: "System capabilities",
    permissionNamespaceShortLabels: PERMISSION_NAMESPACE_SHORT_LABELS.en,
    permissionSwitchHint: PERMISSION_SWITCH_HINTS.en,
    permissionCardLinkAria: "View declared permissions for {name}: {summary}",
    permissionAuthorNoteLabel: "Author note",
    permissionJumpToSection: "Review declared permissions",
    permissionTitles: PERMISSION_TITLES.en,
    permissionNamespaceFallbackTitles: {
      process: "Run external process capability",
      network: "Network access capability",
      file: "Local filesystem capability",
      host: "Low-level host capability",
      cubism: "Cubism model or project capability",
      config: "Plugin configuration capability",
      mcp: "MCP automation capability",
      action: "Editor action capability",
      event: "Plugin event capability",
      performance: "Performance telemetry capability",
      plugin: "Plugin lifecycle capability",
      ui: "Editor UI extension",
      unknown: "Additional plugin capability",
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
    releaseDiffAdded: "Added",
    releaseDiffRemoved: "Removed",
    readmeUnavailable: "Documentation is unavailable for this version.",
    readmeLoading: "Loading documentation for this version...",
    changelogTitle: "Release Notes & Changelog",
    changelogLoading: "Loading release notes...",
    changelogUnavailable: "No inline release notes for this version.",
    changelogLoadFailed: "Failed to load release notes.",
    viewReleaseNotes: "Release Notes",
    viewReleaseNotesForVersion: "Open release notes for v{version}",
    showChangelog: "Notes",
    hideChangelog: "Hide",
    changelogColumnLabel: "Release Notes",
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
    likedFilterLabel: "Liked",
    likedOnlyFilterLabel: "Liked only",
    likedSyncLoading: "Syncing your liked plugins...",
    likedSyncErrorTitle: "Couldn't load your liked plugins.",
    likedSyncErrorGuidance:
      "We couldn't sync your liked plugins right now. Try again, or clear filters to browse the full directory.",
    directoryPageLoading: "Loading plugins...",
    directoryPageErrorTitle: "Couldn't load plugins.",
    directoryPageErrorGuidance:
      "We couldn't load directory results right now. Try again, or clear filters to return to the default list.",
    noLikedPluginsTitle: "No liked plugins yet.",
    noLikedPluginsGuidance:
      "Click the heart on any plugin card or detail page to save it here for quick access.",
    noLikedMatchTitle: "No liked plugins match these filters.",
    noLikedMatchGuidance: "Try removing some active filters or adjusting your search query.",
    sameAuthorPluginsTitle: "More from {author}",
    relatedPluginsTitle: "Related plugins",
    browseAuthorPlugins: "Browse all from {author}",
    browseCategoryPlugins: "Browse all in {category}",
    relationReasonSameAuthor: "Same author",
    relationReasonSameCategory: "Same category",
    relationReasonSharedTags: "Shared tags",
    relationReasonSameRuntime: "Same runtime",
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
      loadingSession: "Checking sign-in session...",
      signInWithGitHub: "Sign in with GitHub",
      signInWithDiscord: "Sign in with Discord",
      signInWithGoogle: "Sign in with Google",
      signInButton: "Sign in",
      signInModalTitle: "Choose sign-in method",
      closeModal: "Close",
      devPreviewSignIn: "Demo Sign-In (Dev Preview)",
      devPreviewBadge: "Dev Preview",
      mySubmissions: "My submissions",
      likedPlugins: "Liked",
      submitPluginAction: "Submit plugin",
      signOut: "Sign out",
      signingOut: "Signing out...",
      oauthUnavailable: "Sign-in providers are not configured on this server.",
      otherProvidersUnavailable: "Other sign-in methods are not enabled in this environment.",
      oauthErrorTitle: "Sign-in did not complete",
      oauthErrorAccessDenied:
        "{provider} authorization was canceled. You can try again or choose another sign-in method.",
      oauthErrorAccessDeniedGeneric:
        "Authorization was canceled. You can try again or choose another sign-in method.",
      oauthErrorFlowInvalid:
        "Your sign-in session expired or could not be verified. Please start sign-in again.",
      oauthErrorNotConfigured:
        "{provider} sign-in is not currently configured on this server. Please choose another sign-in method.",
      oauthErrorNotConfiguredGeneric:
        "This sign-in method is not currently configured on this server. Please choose another sign-in method.",
      oauthErrorExchangeFailed:
        "Could not complete sign-in with {provider}. Please try again or choose another method.",
      oauthErrorExchangeFailedGeneric:
        "Sign-in is temporarily unavailable. Please try again or choose another method.",
      oauthErrorRetry: "Try again",
      oauthErrorSwitchMethod: "Choose another method",
      oauthErrorDismiss: "Dismiss sign-in error",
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
    notFoundEyebrow: "404",
    notFoundTitle: "未找到该插件。",
    notFoundDescription: "该条目可能不存在，或已从插件目录中下架。",
    notFoundAction: "返回插件目录",
    writePluginDocsLink: "如何编写自己的插件？",
    tagsLabel: "插件标签",
    tagsSectionLabel: "标签",
    tagsMatchAllHint: "同时满足全部已选标签",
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
    paginationNavLabel: "插件目录分页导航",
    paginationTopNavLabel: "顶部插件目录分页导航",
    paginationBottomNavLabel: "底部插件目录分页导航",
    paginationPrevious: "上一页",
    paginationNext: "下一页",
    paginationPageLabel: "第 {page} 页",
    paginationPageStatus: "第 {page} / {total} 页",
    paginationRangeSummary: "显示第 {start}–{end} 项，共 {total} 个插件",
    noMatchTitle: "没有匹配的插件",
    noMatchGuidance: "请尝试其他关键词或清除筛选条件",
    emptyTitle: "暂无已收录插件",
    emptyExplanation:
      "目录已上线，正在等待首个符合收录条件的正式版本。我们不会用计划中或尚不可用的占位插件填充目录",
    nominateQualifying: "提交符合条件的第三方插件",
    official: "官方",
    reviewed: "第三方",
    thirdPartyNoticeTitle: "第三方插件免责声明",
    thirdPartyNoticeBody:
      "本插件由社区第三方开发者提交并通过机器人自动合入发布。Turboism 官方不保证第三方插件的安全性、稳定性及兼容性问题，安装前请自行核查插件声明的权限与来源信息",
    toggleNavigation: "切换导航",
    selectLanguage: "选择语言",
    latestVersionLabel: "最新版本",
    cubismVersionsLabel: "支持的 Cubism 版本",
    cubismIndependent: "不依赖特定 Cubism 版本",
    cubismAnyVersion: "不限 Cubism 版本",
    sha256Label: "SHA-256 校验和",
    dismissLikeError: "关闭点赞失败提示",
    dismissVisibilityNotice: "关闭可见性通知",
    downloadJar: "下载 JAR",
    downloadZip: "下载 ZIP",
    runtimeFilterLabel: "运行时",
    allRuntimes: "全部运行时",
    runtimeJava: "Java",
    runtimePython: "Python",
    sortByLabel: "排序",
    sortDirectionLabel: "排序方向",
    sortFieldLabel: "排序依据",
    sortAscending: "升序",
    sortDescending: "降序",
    sortFieldPublished: "最新发布",
    sortFieldDownloads: "下载量",
    sortFieldLikes: "点赞数",
    sortFieldRating: "综合评分",
    ratingBadgeLabel: "{rating} / 5 星（{count} 条评价）",
    ratingNoReviews: "暂无评分",
    jumpToReviewsLabel: "跳转到评分与评价",
    sortFieldName: "名称",
    cubismVersionFilterLabel: "Cubism 版本",
    allCubismVersions: "全部 Cubism 版本",
    turboismApiFilterLabel: "Turboism API",
    turboismApiFilterPlaceholder: "例如 0.67.4",
    turboismApiUseStableLabel: "使用稳定版 ({version})",
    turboismApiInvalidHint: "请使用 x.y.z 格式（如 0.67.4），当前输入尚未生效。",
    turboismApiInvalidKeepingHint:
      "请使用 x.y.z 格式（如 0.67.4），当前输入未生效，仍按 {version} 筛选。",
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
    reportAndSecurityLabel: "举报与安全",
    reportThisPlugin: "举报此插件",
    reportSecurityPrivately: "私密上报安全问题",
    reportTriageHint:
      "失效下载、元数据错误或合规问题请提交目录举报；疑似恶意代码或安全漏洞请通过私密安全公告上报",
    noneValue: "无",
    hotReloadLabel: "热更新",
    requiresPythonLabel: "Python 版本要求",
    hotUpdateSupported: "支持热更新",
    hotUpdateRequiredRestart: "更新后需重启 Cubism",
    activeFiltersLabel: "已启用的筛选：",
    clearAllFilters: "清除全部",
    clearSearchOnly: "仅清空搜索词",
    removeFilterLabel: "移除{filter}筛选",
    authorFilterLabel: "作者",
    viewPublisherPage: "查看发布者主页",
    viewPublisherProfileAria: "查看 {name} 的发布者主页",
    licenseFilterLabel: "许可证",
    permissionsLabel: "声明权限",
    permissionScopeLabels: {
      application: "应用级权限",
      user: "用户级权限",
    },
    permissionRiskTierLabels: {
      system: "系统访问",
      model_data: "模型与项目数据",
      editor_ui: "编辑器界面",
    },
    permissionRiskTierDescriptions: {
      system: "可访问本地文件、发起网络请求、运行外部进程或调用底层宿主能力",
      model_data: "读写 Cubism 模型与项目信息、插件配置、动作或事件数据",
      editor_ui: "在编辑器中添加或调整工具栏、菜单、面板、浮层、对话框及提示",
    },
    permissionSystemAccessSummary: "系统访问 {count} 项",
    permissionNoSystemAccess: "无系统访问权限",
    permissionFilterLabel: "权限级别",
    permissionAccessAll: "全部",
    permissionAccessEditorOnly: "仅编辑器内运行",
    permissionAccessSystem: "包含系统权限",
    permissionNamespaceFilterLabel: "系统权限类别",
    permissionNamespaceShortLabels: PERMISSION_NAMESPACE_SHORT_LABELS.zh,
    permissionSwitchHint: PERMISSION_SWITCH_HINTS.zh,
    permissionCardLinkAria: "查看 {name} 的声明权限：{summary}",
    permissionAuthorNoteLabel: "作者说明",
    permissionJumpToSection: "查看声明权限",
    permissionTitles: PERMISSION_TITLES.zh,
    permissionNamespaceFallbackTitles: {
      process: "外部进程能力",
      network: "网络访问能力",
      file: "本地文件访问能力",
      host: "底层宿主系统能力",
      cubism: "Cubism 模型与项目能力",
      config: "插件配置访问能力",
      mcp: "MCP 自动化连接能力",
      action: "编辑器动作集成能力",
      event: "插件事件通信能力",
      performance: "性能监控数据能力",
      plugin: "插件生命周期能力",
      ui: "编辑器界面扩展",
      unknown: "其他插件能力",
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
    releaseDiffAdded: "新增",
    releaseDiffRemoved: "移除",
    readmeUnavailable: "此版本文档暂不可用",
    readmeLoading: "正在加载此版本的文档...",
    changelogTitle: "版本更新日志",
    changelogLoading: "正在加载更新日志...",
    changelogUnavailable: "此版本暂无内联更新日志",
    changelogLoadFailed: "更新日志加载失败",
    viewReleaseNotes: "查看 Release",
    viewReleaseNotesForVersion: "打开 v{version} 的 Release 页面",
    showChangelog: "更新日志",
    hideChangelog: "收起",
    changelogColumnLabel: "更新日志",
    copySha256: "复制 SHA-256",
    sha256Copied: "已复制",
    sha256CopiedAnnouncement: "SHA-256 校验和已复制到剪贴板。",
    sha256CopyFailed: "复制失败",
    installGuideTitle: "如何安装",
    installGuideStepDownload: "在上方下载 JAR 文件，并可核对下方的 SHA-256 校验和",
    installGuideStepPlace: "将下载的 .jar 文件放入 Turboism 的 plugins 文件夹中",
    installGuideStepApplyHotReload: "支持热更新：无需重启 Cubism，Turboism 即可加载或更新此插件",
    installGuideStepApplyRestart:
      "需要重启：放入或更新此 JAR 后，请重启 Cubism Editor 以使更改生效",
    installGuideZipStepDownload:
      "在上方下载 Python 插件 .zip 压缩包，并可核对下方的 SHA-256 校验和",
    installGuideZipStepPlace:
      "在 Turboism 插件管理器中直接安装此 .zip 包，或将其解压到 Turboism 的 plugins 文件夹中",
    installGuideZipStepApplyRestart:
      "需要重启：安装或更新此 .zip 插件包后，请重启 Cubism Editor 以使更改生效",
    installGuideDocsLink: "查看安装文档",
    pluginDocumentationLabel: "插件文档",
    downloadsCountLabel: "下载量：{count}",
    likePluginLabel: "点赞 {name}",
    likeToggleFailed: "点赞状态更新失败，请重试。",
    likedFilterLabel: "已点赞",
    likedOnlyFilterLabel: "仅看已点赞",
    likedSyncLoading: "正在同步已点赞插件...",
    likedSyncErrorTitle: "无法加载已点赞插件",
    likedSyncErrorGuidance: "当前无法同步你的已点赞插件，请重试或清除筛选以浏览全部目录。",
    directoryPageLoading: "正在加载插件列表...",
    directoryPageErrorTitle: "无法加载插件列表",
    directoryPageErrorGuidance: "当前无法获取目录筛选结果，请重试或清除筛选返回默认列表。",
    noLikedPluginsTitle: "暂无已点赞插件",
    noLikedPluginsGuidance: "在插件卡片或详情页点击点赞按钮后，即可在此快速回看收藏的插件",
    noLikedMatchTitle: "当前筛选条件下没有已点赞插件",
    noLikedMatchGuidance: "尝试清除部分筛选条件或调整搜索关键词",
    sameAuthorPluginsTitle: "同作者其他插件",
    relatedPluginsTitle: "相关插件推荐",
    browseAuthorPlugins: "查看 {author} 全部插件",
    browseCategoryPlugins: "浏览 {category} 全部插件",
    relationReasonSameAuthor: "同作者",
    relationReasonSameCategory: "同分类",
    relationReasonSharedTags: "共同标签",
    relationReasonSameRuntime: "同运行时",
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
      loadingSession: "正在检查登录状态...",
      signInWithGitHub: "GitHub 登录",
      signInWithDiscord: "Discord 登录",
      signInWithGoogle: "Google 登录",
      signInButton: "登录",
      signInModalTitle: "选择登录方式",
      closeModal: "关闭",
      devPreviewSignIn: "演示账号一键体验 (Dev Preview)",
      devPreviewBadge: "开发预览",
      mySubmissions: "我的插件",
      likedPlugins: "已点赞",
      submitPluginAction: "提交插件",
      signOut: "退出",
      signingOut: "正在退出...",
      oauthUnavailable: "当前服务器尚未配置登录渠道。",
      otherProvidersUnavailable: "其他登录方式在当前环境暂未启用。",
      oauthErrorTitle: "登录未完成",
      oauthErrorAccessDenied: "你已取消 {provider} 授权。你可以重试登录或切换其他登录方式。",
      oauthErrorAccessDeniedGeneric: "授权已取消。你可以重试登录或切换其他登录方式。",
      oauthErrorFlowInvalid: "登录会话已过期或校验失败，请重新发起登录。",
      oauthErrorNotConfigured: "当前服务器尚未配置 {provider} 登录，请切换其他登录方式。",
      oauthErrorNotConfiguredGeneric: "当前服务器尚未配置该登录方式，请切换其他登录方式。",
      oauthErrorExchangeFailed: "{provider} 登录暂时不可用，请稍后重试或切换其他登录方式。",
      oauthErrorExchangeFailedGeneric: "登录暂时不可用，请稍后重试或切换其他登录方式。",
      oauthErrorRetry: "重试登录",
      oauthErrorSwitchMethod: "切换登录方式",
      oauthErrorDismiss: "关闭提示",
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
    notFoundEyebrow: "404",
    notFoundTitle: "そのプラグインは掲載されていません。",
    notFoundDescription: "この掲載は存在しないか、ディレクトリから取り下げられた可能性があります。",
    notFoundAction: "ディレクトリに戻る",
    writePluginDocsLink: "プラグインの作り方",
    tagsLabel: "プラグインタグ",
    tagsSectionLabel: "タグ",
    tagsMatchAllHint: "選択したタグをすべて満たす",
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
    paginationNavLabel: "プラグインディレクトリのページ移動",
    paginationTopNavLabel: "上部プラグインディレクトリのページ移動",
    paginationBottomNavLabel: "下部プラグインディレクトリのページ移動",
    paginationPrevious: "前へ",
    paginationNext: "次へ",
    paginationPageLabel: "{page}ページ",
    paginationPageStatus: "{page} / {total} ページ",
    paginationRangeSummary: "{total} 件中 {start}–{end} 件を表示",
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
    dismissLikeError: "いいねエラーを閉じる",
    dismissVisibilityNotice: "表示設定の通知を閉じる",
    downloadJar: "JAR をダウンロード",
    downloadZip: "ZIP をダウンロード",
    runtimeFilterLabel: "ランタイム",
    allRuntimes: "すべて",
    runtimeJava: "Java",
    runtimePython: "Python",
    sortByLabel: "並び替え",
    sortDirectionLabel: "並び順",
    sortFieldLabel: "並び替え基準",
    sortAscending: "昇順",
    sortDescending: "降順",
    sortFieldPublished: "最新リリース",
    sortFieldDownloads: "ダウンロード数",
    sortFieldLikes: "いいね数",
    sortFieldRating: "評価",
    ratingBadgeLabel: "5点満点中 {rating}（{count}件のレビュー）",
    ratingNoReviews: "レビューなし",
    jumpToReviewsLabel: "評価とレビューへ移動",
    sortFieldName: "名前",
    cubismVersionFilterLabel: "Cubism バージョン",
    allCubismVersions: "すべての Cubism バージョン",
    turboismApiFilterLabel: "Turboism API",
    turboismApiFilterPlaceholder: "例: 0.67.4",
    turboismApiUseStableLabel: "安定版を使用 ({version})",
    turboismApiInvalidHint:
      "x.y.z 形式（例: 0.67.4）で入力してください。入力内容はまだ適用されていません。",
    turboismApiInvalidKeepingHint:
      "x.y.z 形式（例: 0.67.4）で入力してください。未適用のため {version} で絞り込み中です。",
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
    reportAndSecurityLabel: "報告とセキュリティ",
    reportThisPlugin: "このプラグインを報告",
    reportSecurityPrivately: "セキュリティ問題を非公開で報告",
    reportTriageHint:
      "ダウンロード不良やメタデータ誤りなどはディレクトリ報告へ、悪意のあるコードや脆弱性の疑いは非公開のセキュリティアドバイザリから報告してください。",
    noneValue: "なし",
    hotReloadLabel: "ホットアップデート",
    requiresPythonLabel: "Python バージョン要件",
    hotUpdateSupported: "ホットアップデート対応",
    hotUpdateRequiredRestart: "更新の適用には Cubism の再起動が必要",
    activeFiltersLabel: "適用中のフィルター：",
    clearAllFilters: "すべてクリア",
    clearSearchOnly: "検索語のみクリア",
    removeFilterLabel: "{filter}フィルターを削除",
    authorFilterLabel: "作成者",
    viewPublisherPage: "公開者ページを見る",
    viewPublisherProfileAria: "{name} の公開者ページを見る",
    licenseFilterLabel: "ライセンス",
    permissionsLabel: "権限",
    permissionScopeLabels: {
      application: "アプリケーションスコープ",
      user: "ユーザースコープ",
    },
    permissionRiskTierLabels: {
      system: "システムアクセス",
      model_data: "モデル・プロジェクトデータ",
      editor_ui: "エディタ UI",
    },
    permissionRiskTierDescriptions: {
      system:
        "ローカルファイル、ネットワーク通信、外部プロセス、または低レベルなホスト機能にアクセスします。",
      model_data:
        "Cubism モデルやプロジェクト情報、プラグイン設定、アクション、イベントを読み書きします。",
      editor_ui:
        "ツールバー、メニュー、パネル、オーバーレイ、ダイアログなどのエディタ UI を拡張します。",
    },
    permissionSystemAccessSummary: "システムアクセス {count} 件",
    permissionNoSystemAccess: "システムアクセスなし",
    permissionFilterLabel: "権限レベル",
    permissionAccessAll: "すべて",
    permissionAccessEditorOnly: "エディタ内のみ",
    permissionAccessSystem: "システム権限あり",
    permissionNamespaceFilterLabel: "システム権限カテゴリ",
    permissionNamespaceShortLabels: PERMISSION_NAMESPACE_SHORT_LABELS.ja,
    permissionSwitchHint: PERMISSION_SWITCH_HINTS.ja,
    permissionCardLinkAria: "{name} の宣言された権限を見る: {summary}",
    permissionAuthorNoteLabel: "作者による説明",
    permissionJumpToSection: "宣言された権限を確認",
    permissionTitles: PERMISSION_TITLES.ja,
    permissionNamespaceFallbackTitles: {
      process: "外部プロセス制御機能",
      network: "ネットワークアクセス機能",
      file: "ローカルファイル操作機能",
      host: "低レベルホスト機能",
      cubism: "Cubism モデル・プロジェクト機能",
      config: "プラグイン設定機能",
      mcp: "MCP 自動化連携機能",
      action: "エディタアクション連携機能",
      event: "プラグインイベント通信機能",
      performance: "パフォーマンス監視機能",
      plugin: "プラグインライフサイクル機能",
      ui: "エディタ UI 拡張",
      unknown: "その他のプラグイン機能",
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
    releaseDiffAdded: "追加",
    releaseDiffRemoved: "削除",
    readmeUnavailable: "このバージョンのドキュメントは利用できません。",
    readmeLoading: "このバージョンのドキュメントを読み込み中...",
    changelogTitle: "変更履歴・リリースノート",
    changelogLoading: "変更履歴を読み込み中...",
    changelogUnavailable: "このバージョンのインライン変更履歴はありません。",
    changelogLoadFailed: "変更履歴の読み込みに失敗しました。",
    viewReleaseNotes: "リリースページ",
    viewReleaseNotesForVersion: "v{version} のリリースページを開く",
    showChangelog: "変更履歴",
    hideChangelog: "閉じる",
    changelogColumnLabel: "変更履歴",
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
    likedFilterLabel: "いいね済み",
    likedOnlyFilterLabel: "いいね済みのみ",
    likedSyncLoading: "いいね済みプラグインを同期中...",
    likedSyncErrorTitle: "いいね済みプラグインを読み込めませんでした。",
    likedSyncErrorGuidance:
      "現在、いいね済みプラグインを同期できませんでした。再試行するか、フィルターを解除してディレクトリ全体をご覧ください。",
    directoryPageLoading: "プラグイン一覧を読み込み中...",
    directoryPageErrorTitle: "プラグイン一覧を読み込めませんでした。",
    directoryPageErrorGuidance:
      "現在、ディレクトリ結果を取得できませんでした。再試行するか、フィルターを解除してください。",
    noLikedPluginsTitle: "いいね済みのプラグインはまだありません。",
    noLikedPluginsGuidance:
      "プラグインカードや詳細ページでハートを押すと、ここにまとめて表示されます。",
    noLikedMatchTitle: "現在の条件に一致するいいね済みプラグインがありません。",
    noLikedMatchGuidance: "一部のフィルターを解除するか、検索キーワードを変更してください。",
    sameAuthorPluginsTitle: "{author} の他のプラグイン",
    relatedPluginsTitle: "関連プラグイン",
    browseAuthorPlugins: "{author} のプラグイン一覧",
    browseCategoryPlugins: "{category} をすべて見る",
    relationReasonSameAuthor: "同じ作者",
    relationReasonSameCategory: "同じカテゴリ",
    relationReasonSharedTags: "共通タグ",
    relationReasonSameRuntime: "同じランタイム",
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
      loadingSession: "サインイン状態を確認中...",
      signInWithGitHub: "GitHub でサインイン",
      signInWithDiscord: "Discord でサインイン",
      signInWithGoogle: "Google でサインイン",
      signInButton: "ログイン",
      signInModalTitle: "ログイン方法を選択",
      closeModal: "閉じる",
      devPreviewSignIn: "デモアカウントで体験 (Dev Preview)",
      devPreviewBadge: "開発プレビュー",
      mySubmissions: "マイ提出一覧",
      likedPlugins: "いいね済み",
      submitPluginAction: "プラグインを提出",
      signOut: "サインアウト",
      signingOut: "サインアウト中...",
      oauthUnavailable: "このサーバーではサインイン方法が設定されていません。",
      otherProvidersUnavailable: "その他のサインイン方法は現在の環境では無効です。",
      oauthErrorTitle: "サインインが完了しませんでした",
      oauthErrorAccessDenied:
        "{provider} の認証がキャンセルされました。もう一度試すか、別のログイン方法を選択してください。",
      oauthErrorAccessDeniedGeneric:
        "認証がキャンセルされました。もう一度試すか、別のログイン方法を選択してください。",
      oauthErrorFlowInvalid:
        "サインインセッションの有効期限が切れたか、検証できませんでした。もう一度サインインをやり直してください。",
      oauthErrorNotConfigured:
        "このサーバーでは現在 {provider} ログインが設定されていません。別のログイン方法を選択してください。",
      oauthErrorNotConfiguredGeneric:
        "このログイン方法は現在サーバーで設定されていません。別のログイン方法を選択してください。",
      oauthErrorExchangeFailed:
        "{provider} でのサインインを完了できませんでした。もう一度試すか、別の方法を選択してください。",
      oauthErrorExchangeFailedGeneric:
        "現在サインインを利用できません。もう一度試すか、別の方法を選択してください。",
      oauthErrorRetry: "もう一度試す",
      oauthErrorSwitchMethod: "別の方法でログイン",
      oauthErrorDismiss: "通知を閉じる",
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
