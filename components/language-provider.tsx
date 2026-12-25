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

export type SubmitWizardCopy = {
  pageTitle: string;
  pageSubtitle: string;
  step1Label: string;
  step2Label: string;
  modeSwitchLabel: string;
  modeDirectUploadTitle: string;
  modeDirectUploadSubtitle: string;
  modeDirectUploadBadge: string;
  modeGitHubReleaseTitle: string;
  modeGitHubReleaseSubtitle: string;
  modeGitHubRequiresAuth: string;
  directDropzoneTitle: string;
  directDropzoneHint: string;
  selectArchiveButton: string;
  selectFolderButton: string;
  selectedPackageLabel: string;
  clearSelectedPackage: string;
  channelSelectLabel: string;
  channelStableOption: string;
  channelPreviewOption: string;
  normalizationModeLabels: Record<string, string>;
  authorOverrideLabel: string;
  authorOverridePlaceholder: string;
  authorOverrideHint: string;
  homepageUrlLabel: string;
  homepageUrlPlaceholder: string;
  homepageUrlHint: string;
  loginRequiredTitle: string;
  loginRequiredIntro: string;
  eligibilityTitle: string;
  eligibilityItems: string[];
  minimalPermissionsTitle: string;
  minimalPermissionsBody: string;
  selectRepositoryLabel: string;
  loadingRepos: string;
  repoDropdownLabel: string;
  repoDropdownPlaceholder: string;
  manualRepoLabel: string;
  manualRepoPlaceholder: string;
  loadReleasesButton: string;
  loadingReleases: string;
  verifiedOwnerBadge: string;
  verificationReasonLabels: Record<string, string>;
  publisherFailHelpTitle: string;
  publisherFailHelpBody: string;
  existingPluginNotice: string;
  noEligibleReleases: string;
  selectReleaseLabel: string;
  selectAssetLabel: string;
  optionalFieldsTitle: string;
  slugOverrideLabel: string;
  slugOverrideHint: string;
  categorySelectLabel: string;
  categoryFromManifestOption: string;
  tagsInputLabel: string;
  tagsInputPlaceholder: string;
  supportUrlLabel: string;
  supportUrlHint: string;
  summaryOverridesLabel: string;
  summaryOverridePlaceholder: string;
  summaryLocaleLabels: Record<"en" | "zh" | "ja" | "ko", string>;
  summaryLocalePlaceholders: Record<"en" | "zh" | "ja" | "ko", string>;
  runPreflightButton: string;
  runningPreflight: string;
  packingDirectoryProgress: string;
  uploadingChunksProgress: string;
  verifyingChunksProgress: string;
  preflightIssuesTitle: string;
  backToStep1: string;
  l1ContractTitle: string;
  firstClaimBadge: string;
  updateReleaseBadge: string;
  pluginIdLabel: string;
  slugLabel: string;
  versionLabel: string;
  publicAuthorLabel: string;
  projectUrlLabel: string;
  sourceRevisionLabel: string;
  artifactSizeLabel: string;
  pythonAuditNotice: string;
  l2AuditTitle: string;
  l2PythonAuditTitle: string;
  scannedClassesLabel: string;
  scannedPythonFilesLabel: string;
  vendoredPythonFilesLabel: string;
  riskLevelLabel: string;
  riskLevelLabels: Record<string, string>;
  undeclaredCapabilitiesWarning: string;
  declaredPermissionsTitle: string;
  noPermissionsDeclared: string;
  bytecodeFindingsTitle: string;
  pythonFindingsTitle: string;
  noSensitiveCallsDetected: string;
  noPythonSensitiveCallsDetected: string;
  matchedPermissionLabel: string;
  unmatchedCapabilityLabel: string;
  previewSectionTitle: string;
  cardPreviewLabel: string;
  readmePreviewLabel: string;
  noReadmeAvailable: string;
  acknowledgementTitle: string;
  acknowledgementText: string;
  acknowledgementDirectUploadText: string;
  submitPrButton: string;
  submittingPr: string;
  submitSuccessTitle: string;
  submitSuccessPrLink: string;
  submitActionLabels: Record<string, string>;
  simulatedPrBannerTitle: string;
  simulatedPrBannerBody: string;
  prTitleLabel: string;
  prBranchLabel: string;
  prFileLabel: string;
  prBodyLabel: string;
  goToDashboard: string;
  submitAnother: string;
};

export type DashboardCopy = {
  pageTitle: string;
  pageSubtitle: string;
  loginRequiredTitle: string;
  loginRequiredBody: string;
  loadingDashboard: string;
  refreshButton: string;
  prsSectionTitle: string;
  prIntegrationNotice: string;
  noPrsYet: string;
  prStatusLabels: Record<string, string>;
  prUpdatedLabel: string;
  openPrOnGitHub: string;
  claimedSectionTitle: string;
  noClaimedPlugins: string;
  claimedAtLabel: string;
  releasesCountLabel: string;
  directHostedBadge: string;
  submitNewReleaseButton: string;
  viewListingButton: string;
  submitFirstPluginButton: string;
  visibilityVisibleBadge: string;
  visibilityHiddenBadge: string;
  visibilityHideButton: string;
  visibilityShowButton: string;
  visibilityUpdatingLabel: string;
  visibilityHiddenHint: string;
  visibilityUpdatedHiddenNotice: string;
  visibilityUpdatedVisibleNotice: string;
  visibilitySimulatedSuffix: string;
  visibilityUndoButton: string;
  hideConfirmTitle: string;
  hideConfirmDescription: string;
  hideConfirmCancelButton: string;
  hideConfirmConfirmButton: string;
  editMetadataButton: string;
  editMetadataTitle: string;
  editMetadataSubtitle: string;
  editMetadataSaveButton: string;
  editMetadataSavingLabel: string;
  editMetadataCancelButton: string;
  editMetadataSuccessNotice: string;
  editMetadataNoChangeNotice: string;
  editMetadataSimulatedSuffix: string;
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
  sortByLabel: string;
  sortPublishedDesc: string;
  sortDownloadsDesc: string;
  sortLikesDesc: string;
  sortNameAsc: string;
  sortNameDesc: string;
  cubismVersionFilterLabel: string;
  allCubismVersions: string;
  turboismApiFilterLabel: string;
  turboismApiFilterPlaceholder: string;
  turboismApiUseStableLabel: string;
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
  permissionRiskTierLabels: Record<"system" | "model_data" | "editor_ui", string>;
  permissionRiskTierDescriptions: Record<"system" | "model_data" | "editor_ui", string>;
  permissionSystemAccessSummary: string;
  permissionNoSystemAccess: string;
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
  submit: SubmitWizardCopy;
  dashboard: DashboardCopy;
  submissionErrors: Record<string, string>;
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
    sortByLabel: "정렬",
    sortPublishedDesc: "최신순",
    sortDownloadsDesc: "다운로드순",
    sortLikesDesc: "좋아요순",
    sortNameAsc: "이름 (A–Z)",
    sortNameDesc: "이름 (Z–A)",
    cubismVersionFilterLabel: "Cubism 버전",
    allCubismVersions: "모든 Cubism 버전",
    turboismApiFilterLabel: "Turboism API",
    turboismApiFilterPlaceholder: "예: 0.67.4",
    turboismApiUseStableLabel: "안정 버전 사용 ({version})",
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
    permissionAuthorNoteLabel: "작성자 설명",
    permissionJumpToSection: "선언된 권한 확인하기",
    permissionTitles: {
      "turboism.process.run": "외부 프로세스 실행",
      "turboism.network.fetch": "네트워크 연결 및 웹 요청",
      "turboism.file.read": "로컬 파일 읽기",
      "turboism.file.write": "로컬 파일 쓰기 및 수정",
      "turboism.host.unsafe": "고급 호스트·네이티브 접근",
      "turboism.action.invoke": "다른 플러그인 액션 실행",
      "turboism.action.register": "사용자 지정 에디터 액션 등록",
      "turboism.config.plugin.read": "플러그인 설정 읽기",
      "turboism.config.plugin.write": "플러그인 설정 저장",
      "turboism.cubism.backup.observe": "백업 이벤트 관찰 및 백업 데이터 읽기",
      "turboism.cubism.edit": "Cubism 모델 편집 실행",
      "turboism.cubism.mesh.automesh.contribute": "자동 메시 생성 알고리즘 추가",
      "turboism.cubism.model.intercept": "모델 파라미터 변경 가로채기",
      "turboism.cubism.model.observe": "모델 생명주기 이벤트 관찰",
      "turboism.cubism.model.read": "Cubism 모델 데이터 읽기",
      "turboism.cubism.model.write": "Cubism 모델 데이터 수정",
      "turboism.cubism.parameter.read": "모델 파라미터 목록 읽기",
      "turboism.cubism.project.read": "현재 프로젝트 및 문서 정보 읽기",
      "turboism.cubism.recent-file.read": "최근 파일 목록 읽기",
      "turboism.cubism.selection.observe": "에디터 선택 상태 변화 관찰",
      "turboism.event.publish": "다른 플러그인으로 이벤트 발행",
      "turboism.event.subscribe": "에디터 및 플러그인 이벤트 구독",
      "turboism.mcp.connection.publish": "로컬 MCP 자동화 엔드포인트 공개",
      "turboism.mcp.connection.read": "로컬 MCP 자동화 엔드포인트 읽기",
      "turboism.performance.stats.read": "에디터 성능 통계 읽기",
      "turboism.plugin.lifecycle.observe": "플러그인 로드·언로드 이벤트 관찰",
      "turboism.ui.appearance.modify": "에디터 UI 외관 및 테마 수정",
      "turboism.ui.canvas.hint": "캔버스 안내 힌트 표시",
      "turboism.ui.context-menu.contribute": "우클릭 컨텍스트 메뉴 항목 추가",
      "turboism.ui.context-source.read": "컨텍스트 메뉴 선택 대상 읽기",
      "turboism.ui.dialog.contribute": "확인·입력 대화 상자 표시",
      "turboism.ui.file-chooser.request": "파일 선택 창 열기",
      "turboism.ui.menu.contribute": "에디터 메뉴 항목 추가",
      "turboism.ui.overlay.contribute": "캔버스 오버레이 컨트롤 추가",
      "turboism.ui.panel.contribute": "에디터 패널 섹션 추가",
      "turboism.ui.recent-preview.contribute": "최근 파일 미리보기 팝업 표시",
      "turboism.ui.recent-preview.manage": "최근 파일 미리보기 캐시 관리",
      "turboism.ui.scene-table.observe": "씬 팔레트 테이블 변경 관찰",
      "turboism.ui.settings.contribute": "플러그인 설정 화면 추가",
      "turboism.ui.status.notify": "상태 알림 표시",
      "turboism.ui.toolbar.contribute": "에디터 툴바 버튼 추가",
      "turboism.ui.toolbar.main.contribute": "메인 툴바 버튼 추가",
      "turboism.ui.toolbar.mesh.contribute": "메시 툴바 컨트롤 추가",
      "turboism.ui.toolbar.palette.contribute": "팔레트 툴바 컨트롤 추가",
      "turboism.ui.viewport.read": "에디터 뷰포트 화면 읽기",
    },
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
    submit: {
      pageTitle: "서드파티 플러그인 제출",
      pageSubtitle:
        "Git 없이 .jar / .zip / 폴더를 직접 업로드하거나 GitHub 릴리스를 가져오면 매니페스트 검증 후 App Bot이 자동으로 병합 및 게시합니다.",
      step1Label: "1단계 · 패키지 업로드 또는 릴리스 선택",
      step2Label: "2단계 · 사전 검사 리포트 및 자동 게시",
      modeSwitchLabel: "제출 방식 선택",
      modeDirectUploadTitle: "패키지 직접 업로드 (.jar / .zip / 폴더)",
      modeDirectUploadSubtitle:
        "Git 저장소나 Release 태그를 만들 필요 없이 빌드된 파일을 바로 업로드합니다",
      modeDirectUploadBadge: "간편 제출",
      modeGitHubReleaseTitle: "GitHub Release에서 가져오기",
      modeGitHubReleaseSubtitle:
        "공개 GitHub 저장소의 기존 Release 태그와 .jar 또는 .zip 자산을 연결합니다",
      modeGitHubRequiresAuth: "GitHub로 로그인해야 가져올 수 있습니다",
      directDropzoneTitle: ".jar, .zip 파일 또는 빌드된 플러그인 폴더를 여기에 끌어다 놓으세요",
      directDropzoneHint:
        "원본 분할 업로드는 최대 128 MiB입니다. 정규화 디렉터리 패키지는 Java .jar 최대 100 MiB, Python .zip 최대 32 MiB(압축 해제 128 MiB, 2,048개 항목)입니다(현재 데스크톱 카탈로그 검증기 호환을 위해 카탈로그 배포 패키지는 16 MiB 이하 권장)",
      selectArchiveButton: ".jar / .zip 파일 선택",
      selectFolderButton: "폴더 선택",
      selectedPackageLabel: "선택된 패키지",
      clearSelectedPackage: "다시 선택",
      channelSelectLabel: "배포 채널",
      channelStableOption: "안정판 (stable)",
      channelPreviewOption: "프리뷰 (preview)",
      normalizationModeLabels: {
        "passthrough-jar": "표준 JAR 원본 유지",
        "passthrough-zip": "표준 Python ZIP 원본 유지",
        "unwrapped-nested-jar": "압축 패키지 내부 JAR 자동 추출",
        "repacked-archive": "폴더/ZIP 구조 자동 정규화 패키징",
        "repacked-zip": "폴더/ZIP 구조 자동 정규화 Python ZIP 패키징",
      },
      authorOverrideLabel: "표시 닉네임 / 스튜디오명 (선택)",
      authorOverridePlaceholder: "예: Studio Aria (비워 두면 plugin.json 작성자명 사용)",
      authorOverrideHint:
        "공개 목록에 표시되는 이름입니다. 소유권은 인증된 GitHub 계정에 안전하게 귀속됩니다.",
      homepageUrlLabel: "사용자 지정 홈페이지 / 프로젝트 URL (선택)",
      homepageUrlPlaceholder: "https://example.com 또는 Bilibili / Booth / 문서 페이지",
      homepageUrlHint:
        "HTTPS URL만 허용됩니다. GitHub 저장소가 없는 직접 업로드 시 소개 페이지로 표시됩니다.",
      loginRequiredTitle: "계속하려면 로그인하세요",
      loginRequiredIntro:
        "Turboism 플러그인 디렉터리는 검토 기반 큐레이션 디렉터리입니다. Git을 몰라도 로그인 후 .jar / .zip / 폴더를 직접 업로드하면 봇이 심사 PR을 자동으로 생성합니다.",
      eligibilityTitle: "제출 요건",
      eligibilityItems: [
        "직접 업로드(.jar / .zip / 폴더) 또는 공개 GitHub Release 중 원하는 방식을 사용할 수 있습니다.",
        "패키지(정규화 후 Java .jar 100 MiB 이하, Python .zip 32 MiB 이하·압축 해제 128 MiB·2,048개 항목 이하; 현재 데스크톱 카탈로그 검증기 호환을 위해 16 MiB 이하 권장)에 Java Schema v3/v4/v5 META-INF/turboism/plugin.json 또는 Python Schema v2/v3/v4/v5 plugin.json과 명확한 라이선스가 포함되어야 합니다.",
        "역방향 도메인 ID는 dev.turboism.* 또는 예약된 경로명을 사용할 수 없으며, 공식 사칭 닉네임은 차단됩니다.",
      ],
      minimalPermissionsTitle: "최소 권한 안내",
      minimalPermissionsBody:
        "로그인 시 공개 GitHub 프로필(read:user)만 읽으며 저장소 쓰기 권한은 요구하지 않습니다. 호스팅 릴리스 스테이징과 심사 PR은 디렉터리 봇이 대신 처리합니다.",
      selectRepositoryLabel: "저장소 선택",
      loadingRepos: "공개 저장소 목록을 불러오는 중...",
      repoDropdownLabel: "내 공개 저장소",
      repoDropdownPlaceholder: "저장소 선택...",
      manualRepoLabel: "또는 owner/repo / GitHub URL 직접 입력",
      manualRepoPlaceholder: "owner/repo 또는 https://github.com/owner/repo",
      loadReleasesButton: "릴리스 불러오기",
      loadingReleases: "권한 및 릴리스 확인 중...",
      verifiedOwnerBadge: "게시 권한 확인됨",
      verificationReasonLabels: {
        repo_owner: "저장소 소유자",
        org_public_member: "조직 공개 멤버",
        publishers_manifest: "게시자 매니페스트(.github/turboism-publishers.json)",
        direct_package_upload: "인증된 제작자 직접 업로드",
      },
      publisherFailHelpTitle: "저장소 게시 권한을 확인할 수 없습니다",
      publisherFailHelpBody:
        '조직이 비공개 멤버십을 사용하거나 공동 메인테이너인 경우, 기본 브랜치의 .github/turboism-publishers.json 파일에 { "publishers": ["your-github-login"] } 형식으로 등록하세요.',
      existingPluginNotice:
        "이미 등록된 플러그인({pluginId}, slug: {slug})이 감지되었습니다. 새 상위 버전 릴리스를 제출합니다.",
      noEligibleReleases:
        "허용 용량 이내의 .jar 또는 .zip 자산이 포함된 공개(non-draft) GitHub 릴리스가 없습니다.",
      selectReleaseLabel: "대상 릴리스 태그",
      selectAssetLabel: "플러그인 자산 (.jar / .zip)",
      optionalFieldsTitle: "플러그인 라우팅 및 표시 정보",
      slugOverrideLabel: "디렉터리 슬러그 (필수)",
      categorySelectLabel: "플러그인 분류",
      categoryFromManifestOption: "plugin.json 기본값 유지",
      tagsInputLabel: "커스텀 태그 (선택, 쉼표 구분)",
      tagsInputPlaceholder: "예: rigging, symmetry, helper (최대 12개)",
      slugOverrideHint:
        "소문자 kebab-case. 비워 두면 플러그인 ID 또는 저장소 이름에서 자동 생성됩니다.",
      supportUrlLabel: "지원 / 피드백 URL (선택)",
      supportUrlHint: "HTTPS URL만 허용됩니다 (예: 피드백 폼, 커뮤니티, Issues 링크).",
      summaryOverridesLabel: "I18N 한 줄 소개",
      summaryOverridePlaceholder: "이것은 제 첫 번째 플러그인으로, Hello World 기능을 제공합니다.",
      summaryLocaleLabels: { zh: "중국어", en: "영어", ja: "일본어", ko: "한국어" },
      summaryLocalePlaceholders: {
        zh: "这是我的第一个插件, 提供了Hello World功能",
        en: "This is my first plugin, providing Hello World functionality.",
        ja: "これは私の最初のプラグインで、Hello World 機能を提供します。",
        ko: "이것은 제 첫 번째 플러그인으로, Hello World 기능을 제공합니다.",
      },
      runPreflightButton: "온라인 사전 검사 실행",
      runningPreflight: "패키지 정규화 및 바이트코드 정적 분석 중...",
      packingDirectoryProgress: "로컬에서 폴더를 ZIP으로 정리 중...",
      uploadingChunksProgress: "대용량 패키지 분할 업로드 중 ({current}/{total} 조각)...",
      verifyingChunksProgress: "조각 병합 및 바이트코드 사전 검사 중...",
      preflightIssuesTitle: "사전 검사 항목을 통과하지 못했습니다",
      backToStep1: "1단계로 돌아가기",
      l1ContractTitle: "L1 계약 및 소유권 잠금 검증",
      firstClaimBadge: "최초 소유권 등록",
      updateReleaseBadge: "기존 소유 플러그인 버전 업데이트",
      pluginIdLabel: "플러그인 ID",
      slugLabel: "URL 슬러그",
      versionLabel: "버전 / 채널",
      publicAuthorLabel: "표시 작성자 닉네임",
      projectUrlLabel: "프로젝트 / 홈페이지 URL",
      sourceRevisionLabel: "소스 / 스테이징 커밋 SHA",
      artifactSizeLabel: "패키지 크기 / SHA-256",
      pythonAuditNotice:
        "Python 패키지는 L2 Python AST 정적 기능 스캔(파일당 2 MiB, 전체 Python 소스 16 MiB, 최대 512개 파일, AST 깊이 128)을 거쳐 감지된 민감 호출과 선언 권한을 대조합니다.",
      l2AuditTitle: "L2 바이트코드 정적 권한 감사",
      l2PythonAuditTitle: "L2 Python AST 정적 권한 감사",
      scannedClassesLabel: "검사된 클래스 수",
      scannedPythonFilesLabel: "검사된 .py 파일 수",
      vendoredPythonFilesLabel: "건너뛴 외부 의존성 파일 수",
      riskLevelLabel: "위험 등급",
      riskLevelLabels: {
        none: "없음 (None)",
        low: "낮음 (Low)",
        medium: "보통 (Medium)",
        high: "높음 (High)",
      },
      undeclaredCapabilitiesWarning: "선언되지 않은 민감 API 호출 감지됨:",
      declaredPermissionsTitle: "선언된 권한",
      noPermissionsDeclared: "이 릴리스는 추가 권한을 선언하지 않았습니다.",
      bytecodeFindingsTitle: "감지된 민감 API 호출",
      pythonFindingsTitle: "감지된 민감 Python API 호출",
      noSensitiveCallsDetected: "감지된 민감 API 호출이 없습니다.",
      noPythonSensitiveCallsDetected: "감지된 민감 Python API 호출이 없습니다.",
      matchedPermissionLabel: "선언 일치",
      unmatchedCapabilityLabel: "미선언 호출",
      previewSectionTitle: "디렉터리 카드 및 README 미리보기",
      cardPreviewLabel: "목록 카드 미리보기",
      readmePreviewLabel: "서버 정제 README 미리보기",
      noReadmeAvailable: "추출된 README 문서가 없습니다.",
      acknowledgementTitle: "제출 확인 및 약관 동의",
      acknowledgementText:
        "본인은 이 저장소의 합법적 게시 권한을 보유하고 있으며, Turboism이 서드파티 플러그인의 보안성이나 문제를 보증하지 않음을 이해하고, 게시된 릴리스의 .jar/.zip 자산을 교체하지 않을 것을 확인합니다.",
      acknowledgementDirectUploadText:
        "본인은 업로드한 플러그인 패키지의 합법적 배포 권한을 보유하고 있으며, Turboism이 서드파티 플러그인의 보안성이나 문제를 보증하지 않음을 이해하고 자동 호스팅 및 게시에 동의합니다.",
      submitPrButton: "자동 병합 및 게시하기",
      submittingPr: "패키지 호스팅 및 App Bot 자동 병합 중...",
      submitSuccessTitle: "자동 병합 및 게시가 트리거되었습니다",
      submitSuccessPrLink: "GitHub에서 Pull Request 보기",
      submitActionLabels: {
        created: "새 PR 생성됨",
        updated: "기존 PR 업데이트됨",
        merged: "App Bot 자동 병합 완료",
      },
      simulatedPrBannerTitle: "Dev Mock 시뮬레이션 결과",
      simulatedPrBannerBody:
        "개발 프리뷰 모드에서는 실제 GitHub PR을 생성하지 않고 생성될 PR 제목과 본문을 미리 보여줍니다.",
      prTitleLabel: "PR 제목",
      prBranchLabel: "브랜치",
      prFileLabel: "매니페스트 경로",
      prBodyLabel: "PR 본문",
      goToDashboard: "내 제출 현황으로 이동",
      submitAnother: "다른 릴리스 제출하기",
    },
    dashboard: {
      pageTitle: "게시자 콘솔",
      pageSubtitle: "내 GitHub 계정에 귀속된 플러그인과 진행 중인 제출 Pull Request를 관리합니다.",
      loginRequiredTitle: "게시자 콘솔을 보려면 로그인하세요",
      loginRequiredBody:
        "GitHub 계정으로 로그인하면 제출한 심사 PR 상태와 소유가 확인된 디렉터리 플러그인을 확인할 수 있습니다.",
      loadingDashboard: "제출 내역 및 소유 플러그인을 불러오는 중...",
      refreshButton: "새로 고침",
      prsSectionTitle: "제출 기록",
      prIntegrationNotice:
        "이 환경에는 GitHub App PR 조회 자격 증명이 설정되어 있지 않아 로컬에 등재된 소유 플러그인만 표시됩니다.",
      noPrsYet: "아직 제출된 Pull Request 기록이 없습니다.",
      prStatusLabels: {
        open: "검토 중 (Open)",
        merged: "병합됨 (Merged)",
        closed: "닫힘 (Closed)",
      },
      prUpdatedLabel: "최근 업데이트",
      openPrOnGitHub: "PR 열기",
      claimedSectionTitle: "게시된 플러그인",
      noClaimedPlugins: "아직 이 계정에 귀속된 디렉터리 플러그인이 없습니다.",
      claimedAtLabel: "등록일",
      releasesCountLabel: "활성 릴리스 수",
      directHostedBadge: "디렉터리 직접 호스팅",
      submitNewReleaseButton: "새 버전 제출",
      viewListingButton: "목록 페이지",
      submitFirstPluginButton: "첫 플러그인 제출하기",
      visibilityVisibleBadge: "마켓 공개",
      visibilityHiddenBadge: "숨김",
      visibilityHideButton: "숨기기",
      visibilityShowButton: "다시 표시",
      visibilityUpdatingLabel: "저장 중...",
      visibilityHiddenHint: "현재 공개 플러그인 마켓에서 숨겨져 있습니다.",
      visibilityUpdatedHiddenNotice:
        "플러그인을 마켓에서 숨김 처리했습니다. 카탈로그 동기화 후 반영됩니다.",
      visibilityUpdatedVisibleNotice:
        "플러그인을 마켓에 다시 표시하도록 설정했습니다. 카탈로그 동기화 후 반영됩니다.",
      visibilitySimulatedSuffix: "(로컬 미리보기 시뮬레이션)",
      visibilityUndoButton: "실행 취소",
      hideConfirmTitle: "공개 디렉터리에서 플러그인을 숨기시겠습니까?",
      hideConfirmDescription:
        "이 플러그인을 숨기면 공개 플러그인 디렉터리에서 즉시 제외됩니다. 이 콘솔에서 언제든지 다시 표시할 수 있습니다.",
      hideConfirmCancelButton: "취소",
      hideConfirmConfirmButton: "플러그인 숨기기",
      editMetadataButton: "정보 편집",
      editMetadataTitle: "플러그인 기본 정보 편집",
      editMetadataSubtitle: "업로드 시 수동으로 입력한 표시 정보를 수정합니다.",
      editMetadataSaveButton: "변경 사항 저장",
      editMetadataSavingLabel: "저장 중...",
      editMetadataCancelButton: "취소",
      editMetadataSuccessNotice: "플러그인 기본 정보가 업데이트되었습니다.",
      editMetadataNoChangeNotice: "변경된 내용이 없습니다.",
      editMetadataSimulatedSuffix: "(로컬 미리보기 시뮬레이션)",
    },
    submissionErrors: {
      unauthorized: "로그인이 만료되었거나 인증되지 않았습니다. 다시 로그인해 주세요.",
      csrf_origin_mismatch: "요청 출처 검증에 실패했습니다. 페이지를 새로 고친 후 다시 시도하세요.",
      invalid_repository:
        "저장소 형식이 올바르지 않습니다. owner/repo 또는 https://github.com/owner/repo 형식을 사용하세요.",
      invalid_release_tag: "대상 릴리스 태그를 선택해 주세요.",
      invalid_preview_overrides:
        "닉네임(공식 사칭 금지), 홈페이지/지원 HTTPS URL 또는 요약 형식을 확인해 주세요.",
      publisher_verification_failed: "이 저장소에 대한 게시 권한 검증에 실패했습니다.",
      release_not_found: "선택한 태그의 공개 릴리스를 찾을 수 없습니다.",
      asset_not_found: "선택한 .jar 또는 .zip 자산을 릴리스에서 찾을 수 없습니다.",
      ambiguous_asset:
        "릴리스에 여러 .jar 또는 .zip 자산이 있습니다. 하나를 명시적으로 선택하세요.",
      preflight_failed:
        "플러그인 패키지가 하나 이상의 계약 또는 보안 사전 검사를 통과하지 못했습니다.",
      submission_rate_limited:
        "열려 있는 제출 PR 수가 한도를 초과했습니다. 기존 PR 처리 후 다시 시도하세요.",
      github_oauth_config_missing: "서버에 GitHub OAuth가 구성되어 있지 않습니다.",
      github_app_config_missing: "서버에 제출용 GitHub App 봇이 구성되어 있지 않습니다.",
      github_api_error: "GitHub API 통신 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.",
      untrusted_download_host:
        "릴리스 자산 다운로드 호스트가 신뢰할 수 있는 GitHub 도메인이 아닙니다.",
      redirect_limit_exceeded: "다운로드 리디렉션 횟수 제한을 초과했습니다.",
      artifact_size_invalid:
        "플러그인 자산 크기가 허용 범위(.jar 100 MiB / Python .zip 32 MiB)를 벗어났습니다.",
      artifact_hash_conflict:
        "동일 버전의 호스팅 릴리스가 이미 다른 바이트로 존재합니다. plugin.json 버전을 올려 주세요.",
      tag_resolution_failed: "릴리스 태그의 40자리 커밋 SHA를 확인할 수 없습니다.",
      unsupported_rar_archive:
        "RAR는 독점 압축 포맷입니다. 빌드된 .jar 파일, .zip 압축 파일 또는 압축 해제된 폴더를 직접 업로드해 주세요.",
      unsupported_7z_archive:
        "7z 압축은 지원되지 않습니다. .jar, .zip 또는 폴더를 직접 업로드해 주세요.",
      unsupported_tar_gz_archive:
        "tar.gz 압축은 지원되지 않습니다. .jar, .zip 또는 폴더를 직접 업로드해 주세요.",
      empty_package: "업로드된 패키지가 비어 있습니다.",
      package_too_large:
        "업로드된 패키지가 허용 한도(Java .jar 100 MiB, Python .zip 32 MiB 압축 / 128 MiB 압축 해제 / 2,048개 항목 / plugin.json 64 KiB)를 초과했습니다.",
      invalid_archive_format: "올바른 .jar 또는 .zip 아카이브 파일이 아닙니다.",
      ambiguous_nested_jars:
        "압축 파일/폴더 안에 여러 개의 플러그인 .jar가 있습니다. 제출할 .jar 하나만 선택해 주세요.",
      uncompiled_java_source:
        "컴파일되지 않은 .java 소스 폴더입니다. 먼저 ./gradlew build (또는 gradlew.bat build)를 실행한 뒤 build/libs/의 .jar 파일을 업로드해 주세요.",
      python_script_not_standalone_plugin:
        "독립 플러그인 매니페스트(META-INF/turboism/plugin.json)가 없는 스크립트 파일입니다.",
      missing_plugin_descriptor:
        "패키지 내부에서 META-INF/turboism/plugin.json을 찾을 수 없습니다.",
      unsafe_entry_path: "아카이브 내부에 허용되지 않는 상대 경로가 포함되어 있습니다.",
      invalid_chunk_upload: "분할 업로드 요청 매개변수가 올바르지 않습니다.",
      invalid_chunked_upload: "분할 업로드 메타데이터가 올바르지 않습니다.",
      invalid_chunk_receipt:
        "분할 업로드 토큰이 만료되었거나 유효하지 않습니다. 다시 검증해 주세요.",
      chunk_integrity_failed: "분할 업로드 SHA-256 무결성 검증에 실패했습니다. 다시 시도해 주세요.",
      invalid_visibility_request: "공개 상태 변경 요청 형식이 올바르지 않습니다.",
      invalid_metadata_request:
        "플러그인 기본 정보 수정 요청이 올바르지 않습니다. 표시 이름, HTTPS URL, 카테고리, 태그 및 요약을 확인해 주세요.",
      catalog_signing_not_configured:
        "서버에 카탈로그 서명 키가 구성되어 있지 않아 즉시 업데이트할 수 없습니다.",
      plugin_not_found: "디렉터리에서 해당 플러그인을 찾을 수 없습니다.",
      not_plugin_owner: "이 플러그인의 공개 상태를 변경할 권한이 없습니다.",
      slug_collision:
        "해당 디렉터리 슬러그는 이미 다른 작성자가 사용 중입니다. 다른 슬러그를 입력해 주세요.",
      unknown: "요청을 처리하는 중 예기치 않은 오류가 발생했습니다.",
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
    sortByLabel: "Sort",
    sortPublishedDesc: "Newest",
    sortDownloadsDesc: "Most downloaded",
    sortLikesDesc: "Most liked",
    sortNameAsc: "Name (A–Z)",
    sortNameDesc: "Name (Z–A)",
    cubismVersionFilterLabel: "Cubism version",
    allCubismVersions: "All Cubism versions",
    turboismApiFilterLabel: "Turboism API",
    turboismApiFilterPlaceholder: "e.g. 0.67.4",
    turboismApiUseStableLabel: "Use stable ({version})",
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
    permissionAuthorNoteLabel: "Author note",
    permissionJumpToSection: "Review declared permissions",
    permissionTitles: {
      "turboism.process.run": "Run external processes",
      "turboism.network.fetch": "Access network and web URLs",
      "turboism.file.read": "Read local files",
      "turboism.file.write": "Write or modify local files",
      "turboism.host.unsafe": "Unrestricted host or native access",
      "turboism.action.invoke": "Invoke actions from other plugins",
      "turboism.action.register": "Register custom editor actions",
      "turboism.config.plugin.read": "Read plugin settings",
      "turboism.config.plugin.write": "Save plugin settings",
      "turboism.cubism.backup.observe": "Observe backups and read backup artifacts",
      "turboism.cubism.edit": "Edit Cubism model geometry and authoring data",
      "turboism.cubism.mesh.automesh.contribute": "Add Auto Mesh generation algorithm",
      "turboism.cubism.model.intercept": "Intercept model parameter edits",
      "turboism.cubism.model.observe": "Observe model lifecycle events",
      "turboism.cubism.model.read": "Read Cubism model properties",
      "turboism.cubism.model.write": "Modify Cubism model properties",
      "turboism.cubism.parameter.read": "Read model parameters",
      "turboism.cubism.project.read": "Read active project and document info",
      "turboism.cubism.recent-file.read": "Read recent files list",
      "turboism.cubism.selection.observe": "Observe editor selection changes",
      "turboism.event.publish": "Publish events to other plugins",
      "turboism.event.subscribe": "Subscribe to editor and plugin events",
      "turboism.mcp.connection.publish": "Publish local MCP automation endpoint",
      "turboism.mcp.connection.read": "Read local MCP automation endpoint",
      "turboism.performance.stats.read": "Read editor performance metrics",
      "turboism.plugin.lifecycle.observe": "Observe plugin load and unload events",
      "turboism.ui.appearance.modify": "Modify editor UI appearance",
      "turboism.ui.canvas.hint": "Display canvas hint banner",
      "turboism.ui.context-menu.contribute": "Add context menu items",
      "turboism.ui.context-source.read": "Read context menu selection target",
      "turboism.ui.dialog.contribute": "Show editor dialogs",
      "turboism.ui.file-chooser.request": "Open file picker dialog",
      "turboism.ui.menu.contribute": "Add editor menu items",
      "turboism.ui.overlay.contribute": "Add canvas overlay controls",
      "turboism.ui.panel.contribute": "Add editor panel sections",
      "turboism.ui.recent-preview.contribute": "Show recent file preview popups",
      "turboism.ui.recent-preview.manage": "Manage recent file preview cache",
      "turboism.ui.scene-table.observe": "Observe Scene palette table changes",
      "turboism.ui.settings.contribute": "Add plugin settings panel",
      "turboism.ui.status.notify": "Show status notifications",
      "turboism.ui.toolbar.contribute": "Add editor toolbar controls",
      "turboism.ui.toolbar.main.contribute": "Add main toolbar button",
      "turboism.ui.toolbar.mesh.contribute": "Add mesh toolbar controls",
      "turboism.ui.toolbar.palette.contribute": "Add palette toolbar controls",
      "turboism.ui.viewport.read": "Read editor viewport surface",
    },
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
    submit: {
      pageTitle: "Submit a Third-Party Plugin",
      pageSubtitle:
        "Upload a .jar, .zip, or plugin folder directly—no Git commands required—or import from a GitHub Release. Validated packages are automatically merged and published by the App Bot.",
      step1Label: "Step 1 · Upload Package or Pick Release",
      step2Label: "Step 2 · Preflight & Auto-Publish",
      modeSwitchLabel: "Submission method",
      modeDirectUploadTitle: "Direct Package Upload (.jar / .zip / Folder)",
      modeDirectUploadSubtitle:
        "No Git repository or Release tag needed. Drop your built package directly",
      modeDirectUploadBadge: "Zero-Git",
      modeGitHubReleaseTitle: "Import from GitHub Release",
      modeGitHubReleaseSubtitle:
        "Link an existing tag and .jar or .zip asset from your public GitHub repository",
      modeGitHubRequiresAuth: "Sign in with GitHub to import a release",
      directDropzoneTitle: "Drop a .jar file, .zip archive, or unpacked plugin folder here",
      directDropzoneHint:
        "Raw chunked upload up to 128 MiB; normalized directory artifact up to 100 MiB for Java .jar or 32 MiB compressed (128 MiB uncompressed, 2,048 entries) for Python .zip (keep catalog-distributed artifacts <= 16 MiB for the current desktop verifier)",
      selectArchiveButton: "Choose .jar / .zip",
      selectFolderButton: "Choose Folder",
      selectedPackageLabel: "Selected package",
      clearSelectedPackage: "Clear",
      channelSelectLabel: "Release channel",
      channelStableOption: "Stable (stable)",
      channelPreviewOption: "Preview (preview)",
      normalizationModeLabels: {
        "passthrough-jar": "Exact JAR bytes preserved",
        "passthrough-zip": "Exact Python ZIP bytes preserved",
        "unwrapped-nested-jar": "Extracted inner plugin JAR from archive/folder",
        "repacked-archive": "Normalized & packed from folder / ZIP tree",
        "repacked-zip": "Normalized & packed into a Python ZIP from folder / ZIP tree",
      },
      authorOverrideLabel: "Custom display nickname / studio name (optional)",
      authorOverridePlaceholder: "e.g. Studio Aria (defaults to plugin.json author)",
      authorOverrideHint:
        "Shown publicly on directory cards while keeping ownership bound to your verified GitHub ID.",
      homepageUrlLabel: "Custom project / homepage URL (optional)",
      homepageUrlPlaceholder: "https://example.com, Booth, Bilibili, docs, or GitHub URL",
      homepageUrlHint:
        "Any public HTTPS URL. Defaults to your repository or plugin.json website when omitted.",
      loginRequiredTitle: "Sign in to continue",
      loginRequiredIntro:
        "Turboism Plugins is a Curated Plugin Directory. Sign in once to verify your identity—you can then upload a .jar, .zip, or folder directly without knowing Git, and our bot opens the review pull request for you.",
      eligibilityTitle: "Admission requirements",
      eligibilityItems: [
        "Submit either via Direct Package Upload (.jar, .zip, or unpacked folder) or from an active public GitHub Release.",
        "Built plugin package (normalized Java .jar <= 100 MiB; Python .zip <= 32 MiB compressed, 128 MiB uncompressed, 2,048 entries; <= 16 MiB recommended for the current desktop catalog verifier) containing Java Schema v3/v4/v5 META-INF/turboism/plugin.json or Python Schema v2/v3/v4/v5 plugin.json and a clear license.",
        "Reverse-domain plugin id outside dev.turboism.* and retired first-party IDs; display nicknames cannot impersonate official brands.",
      ],
      minimalPermissionsTitle: "Least-privilege OAuth scope",
      minimalPermissionsBody:
        "Sign-in requests read:user only to verify your public GitHub identity. We never request repository write access; the directory bot stages hosted releases and opens the review pull request.",
      selectRepositoryLabel: "Choose repository",
      loadingRepos: "Loading your public repositories...",
      repoDropdownLabel: "Your public repositories",
      repoDropdownPlaceholder: "Select a repository...",
      manualRepoLabel: "Or enter owner/repo or GitHub URL",
      manualRepoPlaceholder: "owner/repo or https://github.com/owner/repo",
      loadReleasesButton: "Load releases",
      loadingReleases: "Verifying ownership & loading releases...",
      verifiedOwnerBadge: "Publisher verified",
      verificationReasonLabels: {
        repo_owner: "Repository owner",
        org_public_member: "Public organization member",
        publishers_manifest: "Publishers manifest (.github/turboism-publishers.json)",
        direct_package_upload: "Verified creator direct upload",
      },
      publisherFailHelpTitle: "Repository publishing authority could not be verified",
      publisherFailHelpBody:
        'If your organization membership is private or you are a collaborator, commit .github/turboism-publishers.json on the default branch with { "publishers": ["your-github-login"] }.',
      existingPluginNotice:
        "Existing cataloged plugin detected ({pluginId}, slug: {slug}). Submitting a new higher release version.",
      noEligibleReleases: "No eligible non-draft releases with a .jar or .zip asset were found.",
      selectReleaseLabel: "Target release tag",
      selectAssetLabel: "Release asset (.jar / .zip)",
      optionalFieldsTitle: "Plugin routing & creator profile",
      slugOverrideLabel: "Directory slug (required)",
      categorySelectLabel: "Plugin category",
      categoryFromManifestOption: "Use category from plugin.json",
      tagsInputLabel: "Custom tags (optional, comma-separated)",
      tagsInputPlaceholder: "e.g. rigging, symmetry, helper (up to 12)",
      slugOverrideHint:
        "Lowercase kebab-case. Derived automatically from plugin ID or repo name if left blank.",
      supportUrlLabel: "Custom support / feedback URL (optional)",
      supportUrlHint: "Public HTTPS URL (e.g. feedback page, community link, or GitHub Issues).",
      summaryOverridesLabel: "I18N single-sentence summary",
      summaryOverridePlaceholder: "This is my first plugin, providing Hello World functionality.",
      summaryLocaleLabels: { zh: "Chinese", en: "English", ja: "Japanese", ko: "Korean" },
      summaryLocalePlaceholders: {
        zh: "这是我的第一个插件, 提供了Hello World功能",
        en: "This is my first plugin, providing Hello World functionality.",
        ja: "これは私の最初のプラグインで、Hello World 機能を提供します。",
        ko: "이것은 제 첫 번째 플러그인으로, Hello World 기능을 제공합니다.",
      },
      runPreflightButton: "Run preflight inspection",
      runningPreflight: "Normalizing package and auditing bytecode...",
      packingDirectoryProgress: "Packing folder locally into a clean archive...",
      uploadingChunksProgress: "Uploading package in chunks ({current}/{total})...",
      verifyingChunksProgress: "Reassembling chunks & auditing bytecode...",
      preflightIssuesTitle: "Preflight inspection failed",
      backToStep1: "Back to Step 1",
      l1ContractTitle: "L1 Contract & Ownership Lock",
      firstClaimBadge: "First-time plugin claim",
      updateReleaseBadge: "New release for claimed plugin",
      pluginIdLabel: "Plugin ID",
      slugLabel: "Slug",
      versionLabel: "Version / Channel",
      publicAuthorLabel: "Public author display name",
      projectUrlLabel: "Project / Homepage URL",
      sourceRevisionLabel: "Source / Staging commit SHA",
      artifactSizeLabel: "Package size / SHA-256",
      pythonAuditNotice:
        "Python packages undergo the L2 Python AST capability scan (up to 2 MiB per .py file, 16 MiB total Python source, 512 files, AST depth 128) to check detected sensitive calls against declared permissions.",
      l2AuditTitle: "L2 Bytecode Capability Audit",
      l2PythonAuditTitle: "L2 Python AST Capability Audit",
      scannedClassesLabel: "Scanned .class files",
      scannedPythonFilesLabel: "Scanned .py files",
      vendoredPythonFilesLabel: "Skipped vendored files",
      riskLevelLabel: "Risk level",
      riskLevelLabels: {
        none: "None",
        low: "Low",
        medium: "Medium",
        high: "High",
      },
      undeclaredCapabilitiesWarning: "Undeclared sensitive capabilities detected:",
      declaredPermissionsTitle: "Declared permissions",
      noPermissionsDeclared: "No permissions declared in plugin descriptor.",
      bytecodeFindingsTitle: "Detected sensitive bytecode references",
      pythonFindingsTitle: "Detected sensitive Python API references",
      noSensitiveCallsDetected: "No sensitive bytecode calls detected.",
      noPythonSensitiveCallsDetected: "No sensitive Python API calls detected.",
      matchedPermissionLabel: "Declared",
      unmatchedCapabilityLabel: "Undeclared",
      previewSectionTitle: "Directory Card & README Preview",
      cardPreviewLabel: "Directory card preview",
      readmePreviewLabel: "Server-sanitized README preview",
      noReadmeAvailable: "No README documentation found for this release.",
      acknowledgementTitle: "Publisher declaration",
      acknowledgementText:
        "I confirm that I hold lawful publishing authority for this repository, understand that Turboism provides no guarantee regarding the security or issues of third-party plugins, and commit not to replace the published .jar or .zip asset.",
      acknowledgementDirectUploadText:
        "I confirm that I hold lawful distribution rights for this plugin package, understand that Turboism provides no guarantee regarding the security or issues of third-party plugins, and authorize automated hosting and publication.",
      submitPrButton: "Publish plugin automatically",
      submittingPr: "Staging package & auto-merging via App Bot...",
      submitSuccessTitle: "Plugin auto-merged & queued for publication",
      submitSuccessPrLink: "View pull request on GitHub",
      submitActionLabels: {
        created: "Created",
        updated: "Updated",
        merged: "Auto-merged by App Bot",
      },
      simulatedPrBannerTitle: "Dev Mock Simulated Pull Request",
      simulatedPrBannerBody:
        "In Dev Preview mode, no remote GitHub PR is created. Below is the exact pull request payload that would be opened.",
      prTitleLabel: "PR Title",
      prBranchLabel: "Branch",
      prFileLabel: "Manifest path",
      prBodyLabel: "PR Body",
      goToDashboard: "Go to My submissions",
      submitAnother: "Submit another release",
    },
    dashboard: {
      pageTitle: "Publisher Console",
      pageSubtitle:
        "Track your submission pull requests and manage third-party plugins claimed by your GitHub account.",
      loginRequiredTitle: "Sign in to view your publisher console",
      loginRequiredBody:
        "Authenticate with GitHub to inspect your active review pull requests and release updates for plugins claimed under your account.",
      loadingDashboard: "Loading your submissions and claimed plugins...",
      refreshButton: "Refresh",
      prsSectionTitle: "Submission History",
      prIntegrationNotice:
        "GitHub App pull request integration is not configured in this environment. Only locally cataloged claimed plugins are shown below.",
      noPrsYet: "No submission pull requests found for your account yet.",
      prStatusLabels: {
        open: "Open",
        merged: "Merged",
        closed: "Closed",
      },
      prUpdatedLabel: "Updated",
      openPrOnGitHub: "Open PR",
      claimedSectionTitle: "Published Plugins",
      noClaimedPlugins: "No directory plugins are currently claimed by your GitHub account.",
      claimedAtLabel: "Claimed",
      releasesCountLabel: "Active releases",
      directHostedBadge: "Directory-hosted package",
      submitNewReleaseButton: "Submit new release",
      viewListingButton: "View listing",
      submitFirstPluginButton: "Submit a plugin",
      visibilityVisibleBadge: "Visible",
      visibilityHiddenBadge: "Hidden",
      visibilityHideButton: "Hide",
      visibilityShowButton: "Show",
      visibilityUpdatingLabel: "Saving...",
      visibilityHiddenHint: "Currently hidden from the public plugin directory.",
      visibilityUpdatedHiddenNotice:
        "Plugin marked as hidden. The public directory will update after catalog sync completes.",
      visibilityUpdatedVisibleNotice:
        "Plugin marked as visible. The public directory will update after catalog sync completes.",
      visibilitySimulatedSuffix: "(local preview simulation)",
      visibilityUndoButton: "Undo",
      hideConfirmTitle: "Hide plugin from public directory?",
      hideConfirmDescription:
        "Hiding this plugin removes it from the public plugin directory immediately. You can make it visible again at any time from this console.",
      hideConfirmCancelButton: "Cancel",
      hideConfirmConfirmButton: "Hide plugin",
      editMetadataButton: "Edit info",
      editMetadataTitle: "Edit plugin basic info",
      editMetadataSubtitle:
        "Update the editable listing details that can be filled in during upload.",
      editMetadataSaveButton: "Save changes",
      editMetadataSavingLabel: "Saving...",
      editMetadataCancelButton: "Cancel",
      editMetadataSuccessNotice: "Plugin basic info updated.",
      editMetadataNoChangeNotice: "No changes detected.",
      editMetadataSimulatedSuffix: "(local preview simulation)",
    },
    submissionErrors: {
      unauthorized: "Authentication required or session expired. Please sign in again.",
      csrf_origin_mismatch: "Same-origin check failed. Reload the page and retry.",
      invalid_repository:
        "Invalid repository format. Use owner/repo or https://github.com/owner/repo.",
      invalid_release_tag: "Please select a target release tag.",
      invalid_preview_overrides:
        "Check your custom nickname (no official brand impersonation), HTTPS homepage/support URLs, or summary overrides.",
      publisher_verification_failed: "Publisher verification failed for this repository.",
      release_not_found: "Eligible non-draft release for this tag was not found.",
      asset_not_found: "Selected .jar or .zip asset was not found on this release.",
      ambiguous_asset: "Multiple .jar or .zip assets exist on this release. Select one explicitly.",
      preflight_failed: "Plugin package failed one or more preflight contract or security checks.",
      submission_rate_limited:
        "You have reached the maximum number of open submission pull requests.",
      github_oauth_config_missing: "GitHub OAuth credentials are not configured on this server.",
      github_app_config_missing:
        "GitHub submission bot credentials are not configured on this server.",
      github_api_error: "GitHub API request failed. Please try again shortly.",
      untrusted_download_host: "Release download redirected to an untrusted host.",
      redirect_limit_exceeded: "Release download exceeded the redirect limit.",
      artifact_size_invalid:
        "Plugin asset size is outside the allowed range (<= 100 MiB for .jar, <= 32 MiB for Python .zip).",
      artifact_hash_conflict:
        "A hosted release for this version already exists with different bytes. Bump the version in plugin.json first.",
      tag_resolution_failed: "Could not resolve the 40-character commit SHA for this release tag.",
      unsupported_rar_archive:
        "RAR uses proprietary compression. Please upload the built .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
      unsupported_7z_archive:
        "7z archives are not supported. Please upload a .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
      unsupported_tar_gz_archive:
        "Gzip/tar archives are not supported. Please upload a .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
      empty_package: "Uploaded package contains no plugin files.",
      package_too_large:
        "Uploaded package exceeds the allowed limits (Java .jar <= 100 MiB; Python .zip <= 32 MiB compressed, 128 MiB uncompressed, 2,048 entries, 64 KiB plugin.json).",
      invalid_archive_format: "Uploaded file is not a valid .jar or .zip archive.",
      ambiguous_nested_jars:
        "Multiple plugin .jar files were found inside the archive/folder. Please upload only the target .jar file.",
      uncompiled_java_source:
        "This package contains uncompiled .java source files without compiled .class bytecode. Run './gradlew build' (or 'gradlew.bat build') first and upload the .jar from build/libs/.",
      python_script_not_standalone_plugin:
        "Detected script files without META-INF/turboism/plugin.json. Standalone directory plugins require a valid plugin descriptor and entrypoint.",
      missing_plugin_descriptor:
        "Missing required META-INF/turboism/plugin.json inside the uploaded package.",
      unsafe_entry_path: "Archive or folder contains an unsafe relative file path.",
      invalid_chunk_upload: "Chunk upload parameters are invalid or out of bounds.",
      invalid_chunked_upload: "Chunked upload manifest is invalid.",
      invalid_chunk_receipt:
        "Staged upload receipt expired or is invalid. Please re-run verification.",
      chunk_integrity_failed: "Chunk SHA-256 integrity check failed during transfer. Please retry.",
      slug_collision:
        "This directory slug is already claimed by another author. Please choose a unique slug.",
      invalid_visibility_request: "Invalid visibility update request payload.",
      invalid_metadata_request:
        "Invalid plugin metadata update request. Check display name, HTTPS URLs, category, tags, and summaries.",
      catalog_signing_not_configured:
        "Catalog signing key is not configured on this server for instant metadata updates.",
      plugin_not_found: "This plugin could not be found in the directory registry.",
      not_plugin_owner: "You do not have permission to change visibility for this plugin.",
      unknown: "An unexpected error occurred while processing your request.",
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
    sortByLabel: "排序",
    sortPublishedDesc: "最新发布",
    sortDownloadsDesc: "最多下载",
    sortLikesDesc: "最多点赞",
    sortNameAsc: "名称 (A–Z)",
    sortNameDesc: "名称 (Z–A)",
    cubismVersionFilterLabel: "Cubism 版本",
    allCubismVersions: "全部 Cubism 版本",
    turboismApiFilterLabel: "Turboism API",
    turboismApiFilterPlaceholder: "例如 0.67.4",
    turboismApiUseStableLabel: "使用稳定版 ({version})",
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
    permissionRiskTierLabels: {
      system: "系统访问",
      model_data: "模型与项目数据",
      editor_ui: "编辑器界面",
    },
    permissionRiskTierDescriptions: {
      system: "可访问本地文件、发起网络请求、运行外部进程或调用底层宿主能力。",
      model_data: "读写 Cubism 模型与项目信息、插件配置、动作或事件数据。",
      editor_ui: "在编辑器中添加或调整工具栏、菜单、面板、浮层、对话框及提示。",
    },
    permissionSystemAccessSummary: "系统访问 {count} 项",
    permissionNoSystemAccess: "无系统访问权限",
    permissionAuthorNoteLabel: "作者说明",
    permissionJumpToSection: "查看声明权限",
    permissionTitles: {
      "turboism.process.run": "运行外部进程",
      "turboism.network.fetch": "访问网络与网页链接",
      "turboism.file.read": "读取本地文件",
      "turboism.file.write": "写入或修改本地文件",
      "turboism.host.unsafe": "底层宿主或原生访问",
      "turboism.action.invoke": "调用其他插件动作",
      "turboism.action.register": "注册自定义编辑器动作",
      "turboism.config.plugin.read": "读取插件配置",
      "turboism.config.plugin.write": "保存插件配置",
      "turboism.cubism.backup.observe": "监听备份事件并读取备份数据",
      "turboism.cubism.edit": "编辑 Cubism 模型与创作数据",
      "turboism.cubism.mesh.automesh.contribute": "扩展自动网格生成算法",
      "turboism.cubism.model.intercept": "拦截模型参数修改",
      "turboism.cubism.model.observe": "监听模型生命周期事件",
      "turboism.cubism.model.read": "读取 Cubism 模型属性",
      "turboism.cubism.model.write": "修改 Cubism 模型属性",
      "turboism.cubism.parameter.read": "读取模型参数列表",
      "turboism.cubism.project.read": "读取当前项目与文档信息",
      "turboism.cubism.recent-file.read": "读取最近打开的文件列表",
      "turboism.cubism.selection.observe": "监听编辑器选中项变化",
      "turboism.event.publish": "向其他插件发布事件",
      "turboism.event.subscribe": "订阅编辑器与插件事件",
      "turboism.mcp.connection.publish": "公开本地 MCP 自动化接口",
      "turboism.mcp.connection.read": "读取本地 MCP 自动化接口",
      "turboism.performance.stats.read": "读取编辑器性能统计",
      "turboism.plugin.lifecycle.observe": "监听插件加载与卸载事件",
      "turboism.ui.appearance.modify": "修改编辑器界面外观",
      "turboism.ui.canvas.hint": "在画布上显示提示信息",
      "turboism.ui.context-menu.contribute": "添加右键上下文菜单项",
      "turboism.ui.context-source.read": "读取右键菜单选中对象",
      "turboism.ui.dialog.contribute": "显示编辑器对话框",
      "turboism.ui.file-chooser.request": "打开文件选择对话框",
      "turboism.ui.menu.contribute": "添加编辑器菜单项",
      "turboism.ui.overlay.contribute": "添加画布浮层控件",
      "turboism.ui.panel.contribute": "添加编辑器面板区域",
      "turboism.ui.recent-preview.contribute": "显示最近文件预览弹窗",
      "turboism.ui.recent-preview.manage": "管理最近文件预览缓存",
      "turboism.ui.scene-table.observe": "监听场景面板列表变化",
      "turboism.ui.settings.contribute": "添加插件设置界面",
      "turboism.ui.status.notify": "显示状态通知",
      "turboism.ui.toolbar.contribute": "添加编辑器工具栏控件",
      "turboism.ui.toolbar.main.contribute": "添加主工具栏按钮",
      "turboism.ui.toolbar.mesh.contribute": "添加网格工具栏控件",
      "turboism.ui.toolbar.palette.contribute": "添加面板工具栏控件",
      "turboism.ui.viewport.read": "读取编辑器视口画面",
    },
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
    submit: {
      pageTitle: "提交第三方插件",
      pageSubtitle:
        "直接拖入包含插件清单的 .jar / .zip / 文件夹（或从 GitHub Release 导入），通过清单预检后将由 App 机器人自动合入并签名发布。",
      step1Label: "第一步 · 直接上传插件包或选择 Release",
      step2Label: "第二步 · 预检报告与自动发布",
      modeSwitchLabel: "选择提交方式",
      modeDirectUploadTitle: "直接上传插件包（.jar / .zip / 文件夹）",
      modeDirectUploadSubtitle:
        "无需自己建 GitHub 仓库或打 Release 标签，拖入本地构建包即可一键提交",
      modeDirectUploadBadge: "零 Git 门槛",
      modeGitHubReleaseTitle: "从 GitHub Release 导入",
      modeGitHubReleaseSubtitle:
        "关联您公开 GitHub 仓库中已发布的 Release 标签与 .jar 或 .zip 资产",
      modeGitHubRequiresAuth: "需使用 GitHub 登录后才能导入",
      directDropzoneTitle: "将 .jar、.zip 压缩包或打包好的插件文件夹拖拽到此处",
      directDropzoneHint:
        "原始分片上传最大 128 MiB；规范化目录产物 Java .jar 最大 100 MiB，Python .zip 最大 32 MiB 压缩（128 MiB 解压、2,048 个条目）（为兼容当前桌面端目录校验器，通过目录分发的插件包建议控制在 16 MiB 以内）",
      selectArchiveButton: "选择 .jar / .zip 文件",
      selectFolderButton: "直接选择文件夹",
      selectedPackageLabel: "已选插件包",
      clearSelectedPackage: "重新选择",
      channelSelectLabel: "发布通道",
      channelStableOption: "正式版 (stable)",
      channelPreviewOption: "预览版 (preview)",
      normalizationModeLabels: {
        "passthrough-jar": "标准 JAR 原字节直通",
        "passthrough-zip": "标准 Python ZIP 原字节直通",
        "unwrapped-nested-jar": "已从压缩包/目录中自动提取目标 JAR",
        "repacked-archive": "已将文件夹/ZIP 目录树自动标准化封装为 JAR",
        "repacked-zip": "已将文件夹/ZIP 目录树自动标准化封装为 Python ZIP",
      },
      authorOverrideLabel: "自定义展示昵称 / 社团工作室名（可选）",
      authorOverridePlaceholder: "例如：星海建模工坊（留空则默认使用 plugin.json 作者名）",
      authorOverrideHint:
        "在插件市场与桌面端公开展示的创作者昵称；底层归属权仍安全绑定至您登录的 GitHub 账号 ID。",
      homepageUrlLabel: "自定义项目主页 URL（可选）",
      homepageUrlPlaceholder: "https://...（支持 Bilibili、Booth、个人主页、文档页或 GitHub 链接）",
      homepageUrlHint:
        "支持任意公开 HTTPS 网址；未建 GitHub 仓库直接上传时可用于展示您的作品主页或发布帖。",
      loginRequiredTitle: "请先登录后提交",
      loginRequiredIntro:
        "本站点是经审核的插件目录（Curated Plugin Directory）。只需登录一次核验创作者身份，无需会用 Git 命令行或建库发版，直接上传 .jar / .zip / 文件夹即可由机器人自动创建审核 PR。",
      eligibilityTitle: "目录准入要求",
      eligibilityItems: [
        "支持「直接上传本地 .jar / .zip / 文件夹」或「从公开 GitHub Release 导入」两种方式。",
        "构建产物（规范化后 Java .jar <= 100 MiB，Python .zip <= 32 MiB 压缩 / 128 MiB 解压 / 2,048 个条目；兼容当前桌面端目录校验器建议 <= 16 MiB）须内含合法的 Java Schema v3/v4/v5 META-INF/turboism/plugin.json 或 Python Schema v2/v3/v4/v5 plugin.json 与明确许可证。",
        "反向域名 plugin.id 不得占用 dev.turboism.* 等保留命名空间，自定义昵称不得冒充官方标识。",
      ],
      minimalPermissionsTitle: "最小权限说明",
      minimalPermissionsBody:
        "GitHub 登录仅请求 read:user 读取公开身份，绝不申请仓库写入权限；托管 Release 归档与审核 Pull Request 均由目录机器人自动代劳。",
      selectRepositoryLabel: "选择仓库",
      loadingRepos: "正在加载公开仓库列表...",
      repoDropdownLabel: "我的公开仓库",
      repoDropdownPlaceholder: "选择仓库...",
      manualRepoLabel: "或手动输入 owner/repo 或 GitHub 仓库链接",
      manualRepoPlaceholder: "owner/repo 或 https://github.com/owner/repo",
      loadReleasesButton: "加载 Release",
      loadingReleases: "正在校验归属并加载 Release...",
      verifiedOwnerBadge: "发布权限已核验",
      verificationReasonLabels: {
        repo_owner: "仓库所有者",
        org_public_member: "组织公开成员",
        publishers_manifest: "发布者清单 (.github/turboism-publishers.json)",
        direct_package_upload: "已认证创作者直传包",
      },
      publisherFailHelpTitle: "无法核验该仓库的发布归属权",
      publisherFailHelpBody:
        '若您属于组织私有成员或协作者，请在仓库默认分支根目录提交 .github/turboism-publishers.json，内容格式为 { "publishers": ["your-github-login"] }。',
      existingPluginNotice:
        "检测到已收录插件（{pluginId}，slug: {slug}），本次提交将作为更高版本更新审核。",
      noEligibleReleases: "未找到包含符合体积限制的 .jar 或 .zip 资产的非草稿 GitHub Release。",
      selectReleaseLabel: "目标 Release Tag",
      selectAssetLabel: "构建产物 (.jar / .zip)",
      optionalFieldsTitle: "目录路由与展示信息配置",
      slugOverrideLabel: "目录路由 Slug（必填）",
      categorySelectLabel: "插件分类",
      categoryFromManifestOption: "保持 plugin.json 中的分类",
      tagsInputLabel: "自定义 Tags（可选，中英文逗号分隔）",
      tagsInputPlaceholder: "例如: rigging, symmetry, helper（最多 12 个小写标签）",
      slugOverrideHint: "小写 kebab-case；留空则根据插件 ID 或仓库名自动推导。",
      supportUrlLabel: "自定义反馈 / 支持 URL（可选）",
      supportUrlHint: "支持任意公开 HTTPS 链接（如问答贴、社区主页、反馈表单或 Issues）。",
      summaryOverridesLabel: "I18N 单句介绍",
      summaryOverridePlaceholder: "这是我的第一个插件, 提供了Hello World功能",
      summaryLocaleLabels: { zh: "中文", en: "英文", ja: "日文", ko: "韩文" },
      summaryLocalePlaceholders: {
        zh: "这是我的第一个插件, 提供了Hello World功能",
        en: "This is my first plugin, providing Hello World functionality.",
        ja: "これは私の最初のプラグインで、Hello World 機能を提供します。",
        ko: "이것은 제 첫 번째 플러그인으로, Hello World 기능을 제공합니다.",
      },
      runPreflightButton: "运行在线预检",
      runningPreflight: "正在标准化包结构并执行契约与字节码审计...",
      packingDirectoryProgress: "正在本地过滤无关文件并打包文件夹...",
      uploadingChunksProgress: "正在分片上传大体积插件包（第 {current}/{total} 片）...",
      verifyingChunksProgress: "正在服务端重组分片并执行字节码安全预检...",
      preflightIssuesTitle: "预检未通过",
      backToStep1: "返回上一步",
      l1ContractTitle: "L1 契约与归属锁定校验",
      firstClaimBadge: "首次认领插件",
      updateReleaseBadge: "已认领插件新版本",
      pluginIdLabel: "插件 ID",
      slugLabel: "路由 Slug",
      versionLabel: "版本 / 通道",
      publicAuthorLabel: "公开展示作者昵称",
      projectUrlLabel: "项目主页 URL",
      sourceRevisionLabel: "源码 / 托管锚点 SHA",
      artifactSizeLabel: "包体积 / SHA-256",
      pythonAuditNotice:
        "Python 插件包会执行 L2 Python AST 静态能力扫描（单 .py 文件 2 MiB、Python 源码总计 16 MiB、最多 512 个文件、AST 深度 128），核对检测到的敏感调用与已声明权限。",
      l2AuditTitle: "L2 字节码静态能力审计",
      l2PythonAuditTitle: "L2 Python AST 静态能力审计",
      scannedClassesLabel: "已扫描 .class 数量",
      scannedPythonFilesLabel: "已扫描 .py 文件数",
      vendoredPythonFilesLabel: "已跳过第三方依赖文件数",
      riskLevelLabel: "风险等级",
      riskLevelLabels: {
        none: "无 (None)",
        low: "低 (Low)",
        medium: "中 (Medium)",
        high: "高 (High)",
      },
      undeclaredCapabilitiesWarning: "检测到未声明的敏感能力调用：",
      declaredPermissionsTitle: "插件声明权限",
      noPermissionsDeclared: "当前描述符未声明额外权限。",
      bytecodeFindingsTitle: "检测到的敏感字节码调用",
      pythonFindingsTitle: "检测到的敏感 Python 调用",
      noSensitiveCallsDetected: "未检测到敏感系统/网络/反射调用。",
      noPythonSensitiveCallsDetected: "未检测到敏感 Python API 调用。",
      matchedPermissionLabel: "已声明匹配",
      unmatchedCapabilityLabel: "未声明调用",
      previewSectionTitle: "目录卡片与 README 实时预览",
      cardPreviewLabel: "目录卡片预览",
      readmePreviewLabel: "服务端安全渲染 README 预览",
      noReadmeAvailable: "该版本未附带 README 文档。",
      acknowledgementTitle: "发布者声明与确认",
      acknowledgementText:
        "本人确认拥有该插件的合法发布权，知悉第三方插件由机器人自动合入发布（Turboism 不保证插件的安全性及任何潜在问题），并承诺不替换已发布 Release 中的同名 .jar 或 .zip 资产。",
      acknowledgementDirectUploadText:
        "本人确认拥有所上传插件包的合法分发权，知悉第三方插件由机器人自动合入发布（Turboism 不保证插件的安全性及任何潜在问题），并授权通过插件目录仓库进行不可变 Release 托管分发。",
      submitPrButton: "确认并自动合入发布",
      submittingPr: "正在托管插件包并由 App Bot 自动合入发布...",
      submitSuccessTitle: "已由 App Bot 自动合入并触发签名发布",
      submitSuccessPrLink: "前往 GitHub 查看 Pull Request",
      submitActionLabels: {
        created: "已新建",
        updated: "已更新",
        merged: "App Bot 已自动合入",
      },
      simulatedPrBannerTitle: "Dev Mock 本地模拟 PR 预览",
      simulatedPrBannerBody:
        "当前处于开发预览模拟模式，未向 GitHub 发起真实 PR；下方展示实际将生成的完整 PR 标题、路径与正文。",
      prTitleLabel: "PR 标题",
      prBranchLabel: "目标分支",
      prFileLabel: "清单文件路径",
      prBodyLabel: "PR 正文预览",
      goToDashboard: "前往我的提交",
      submitAnother: "继续提交其他版本",
    },
    dashboard: {
      pageTitle: "发布者控制台",
      pageSubtitle: "查看由您发起的插件审核 Pull Request，并管理名下已认领上架的第三方插件。",
      loginRequiredTitle: "登录后查看发布者控制台",
      loginRequiredBody:
        "使用 GitHub 登录后，可统一追踪待审核 PR 状态并一键为已认领插件提交新版本。",
      loadingDashboard: "正在加载提交记录与名下插件...",
      refreshButton: "刷新状态",
      prsSectionTitle: "提交记录",
      prIntegrationNotice:
        "当前服务端未配置 GitHub App PR 查询凭证，此处仅展示本地已收录归属您的插件。",
      noPrsYet: "暂无与您账号关联的插件提交 Pull Request。",
      prStatusLabels: {
        open: "审核中 (Open)",
        merged: "已合并 (Merged)",
        closed: "已关闭 (Closed)",
      },
      prUpdatedLabel: "更新时间",
      openPrOnGitHub: "查看 PR",
      claimedSectionTitle: "已发布插件",
      noClaimedPlugins: "当前 GitHub 账号名下暂无已认领上架的目录插件。",
      claimedAtLabel: "认领时间",
      releasesCountLabel: "已收录版本数",
      directHostedBadge: "目录直传托管",
      submitNewReleaseButton: "提交新版本",
      viewListingButton: "查看目录页",
      submitFirstPluginButton: "去提交首个插件",
      visibilityVisibleBadge: "市场可见",
      visibilityHiddenBadge: "已隐藏",
      visibilityHideButton: "隐藏插件",
      visibilityShowButton: "恢复显示",
      visibilityUpdatingLabel: "保存中...",
      visibilityHiddenHint: "该插件当前已在公开插件市场中隐藏。",
      visibilityUpdatedHiddenNotice: "已将插件设为隐藏，目录自动同步完成后生效。",
      visibilityUpdatedVisibleNotice: "已恢复插件在市场中的显示，目录自动同步完成后生效。",
      visibilitySimulatedSuffix: "（本地预览模拟）",
      visibilityUndoButton: "撤销",
      hideConfirmTitle: "确定从公开目录中隐藏此插件吗？",
      hideConfirmDescription:
        "隐藏后，该插件将立即从公开插件目录中移除。您可以随时在此控制台恢复显示。",
      hideConfirmCancelButton: "取消",
      hideConfirmConfirmButton: "确认隐藏",
      editMetadataButton: "编辑信息",
      editMetadataTitle: "编辑插件基本信息",
      editMetadataSubtitle: "修改上传时可手动填写的展示信息。",
      editMetadataSaveButton: "保存修改",
      editMetadataSavingLabel: "保存中...",
      editMetadataCancelButton: "取消",
      editMetadataSuccessNotice: "插件基本信息已更新。",
      editMetadataNoChangeNotice: "未检测到内容变更。",
      editMetadataSimulatedSuffix: "（本地预览模拟）",
    },
    submissionErrors: {
      unauthorized: "登录状态已失效或未登录，请重新使用 GitHub 登录。",
      csrf_origin_mismatch: "同源校验未通过，请刷新页面后重试。",
      invalid_repository: "仓库格式无效，请输入 owner/repo 或 https://github.com/owner/repo。",
      invalid_release_tag: "请选择目标 Release Tag。",
      invalid_preview_overrides:
        "请检查自定义昵称（禁止包含官方保留字样）、自定义 HTTPS 网址或多语言简介格式。",
      publisher_verification_failed: "无法核验您对该仓库的发布归属权限。",
      release_not_found: "未找到对应 Tag 的可用公开 Release。",
      asset_not_found: "在该 Release 下未找到所选 .jar 或 .zip 资产。",
      ambiguous_asset: "该 Release 包含多个 .jar 或 .zip 资产，请明确指定其中一个。",
      preflight_failed: "插件包未通过契约或安全预检，请根据下方明细修正。",
      submission_rate_limited: "您当前待审核的提交 PR 数量已达上限，请等待现有 PR 处理完成。",
      github_oauth_config_missing: "服务端尚未配置 GitHub OAuth 凭证。",
      github_app_config_missing: "服务端尚未配置提交机器人 GitHub App 凭证。",
      github_api_error: "GitHub API 调用失败，请稍后重试。",
      untrusted_download_host: "Release 下载重定向到了不受信任的主机。",
      redirect_limit_exceeded: "Release 资产下载重定向次数超出安全限制。",
      artifact_size_invalid: "插件资产大小超出允许范围（.jar <= 100 MiB，Python .zip <= 32 MiB）。",
      artifact_hash_conflict:
        "该版本的托管 Release 已存在且文件内容不同，请先在 plugin.json 中升级版本号后再提交。",
      tag_resolution_failed: "无法解析该 Release Tag 对应的 40 位提交 SHA。",
      unsupported_rar_archive:
        "RAR 属于私有压缩格式；请直接上传编译好的 .jar、改压为 .zip，或解压后直接拖入整个插件文件夹！",
      unsupported_7z_archive: "暂不支持 7z 压缩格式；请直接上传 .jar、.zip 或解压后的插件文件夹。",
      unsupported_tar_gz_archive:
        "暂不支持 tar.gz 压缩格式；请直接上传 .jar、.zip 或解压后的插件文件夹。",
      empty_package: "上传的文件或文件夹为空，未找到有效插件文件。",
      package_too_large:
        "上传的插件包超出允许上限（Java .jar <= 100 MiB；Python .zip <= 32 MiB 压缩、128 MiB 解压、2,048 个条目、64 KiB plugin.json）。",
      invalid_archive_format: "上传的文件不是有效的 .jar 或 .zip 压缩归档。",
      ambiguous_nested_jars:
        "压缩包或文件夹内检测到多个插件 .jar 文件，请仅选择您需要提交的那一个 .jar 文件。",
      uncompiled_java_source:
        "检测到未编译的 .java 源码工程（缺少 .class 字节码与构建清单）。请先运行 ./gradlew build（Windows 下运行 gradlew.bat build），然后上传 build/libs/ 目录下的 .jar 文件。",
      python_script_not_standalone_plugin:
        "检测到脚本文件但缺少独立插件清单 META-INF/turboism/plugin.json。",
      missing_plugin_descriptor: "在上传的包或文件夹中未找到必需的 META-INF/turboism/plugin.json。",
      unsafe_entry_path: "压缩包或文件夹中包含不安全的相对路径条目。",
      invalid_chunk_upload: "分片上传参数无效或超出分片大小上限。",
      invalid_chunked_upload: "分片上传清单格式无效。",
      invalid_chunk_receipt: "分片上传凭据已过期或校验失败，请重新点击预检上传。",
      chunk_integrity_failed: "分片传输 SHA-256 完整性校验不一致，请重试。",
      slug_collision: "该目录路由 Slug 已被其他作者占用，请更换一个不冲突的 Slug。",
      invalid_visibility_request: "可见性修改请求参数无效。",
      invalid_metadata_request:
        "插件基本信息修改请求无效，请检查展示昵称、HTTPS 链接、分类、标签与多语言简介格式。",
      catalog_signing_not_configured: "当前服务器尚未配置目录签名密钥，暂无法即时保存插件元数据。",
      plugin_not_found: "在目录归属清单中未找到该插件。",
      not_plugin_owner: "您不是该插件的认领所有者，无权调整其可见性。",
      unknown: "处理请求时发生未知错误，请稍后重试。",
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
    sortByLabel: "並び替え",
    sortPublishedDesc: "新着順",
    sortDownloadsDesc: "ダウンロード数順",
    sortLikesDesc: "いいね数順",
    sortNameAsc: "名前 (A–Z)",
    sortNameDesc: "名前 (Z–A)",
    cubismVersionFilterLabel: "Cubism バージョン",
    allCubismVersions: "すべての Cubism バージョン",
    turboismApiFilterLabel: "Turboism API",
    turboismApiFilterPlaceholder: "例: 0.67.4",
    turboismApiUseStableLabel: "安定版を使用 ({version})",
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
    permissionAuthorNoteLabel: "作者による説明",
    permissionJumpToSection: "宣言された権限を確認",
    permissionTitles: {
      "turboism.process.run": "外部プロセスの実行",
      "turboism.network.fetch": "ネットワーク接続・Web ページアクセス",
      "turboism.file.read": "ローカルファイルの読み取り",
      "turboism.file.write": "ローカルファイルへの書き込み・変更",
      "turboism.host.unsafe": "高度なホスト・ネイティブ機能アクセス",
      "turboism.action.invoke": "他プラグインのアクション実行",
      "turboism.action.register": "カスタムエディタアクションの登録",
      "turboism.config.plugin.read": "プラグイン設定の読み取り",
      "turboism.config.plugin.write": "プラグイン設定の保存",
      "turboism.cubism.backup.observe": "バックアップ完了の監視とデータ読み取り",
      "turboism.cubism.edit": "Cubism モデル形状・編集操作の実行",
      "turboism.cubism.mesh.automesh.contribute": "自動メッシュ生成アルゴリズムの追加",
      "turboism.cubism.model.intercept": "モデルパラメータ変更のインターセプト",
      "turboism.cubism.model.observe": "モデルライフサイクルイベントの監視",
      "turboism.cubism.model.read": "Cubism モデル情報の読み取り",
      "turboism.cubism.model.write": "Cubism モデル情報の更新",
      "turboism.cubism.parameter.read": "モデルパラメータ一覧の読み取り",
      "turboism.cubism.project.read": "アクティブなプロジェクト・ドキュメント情報の読み取り",
      "turboism.cubism.recent-file.read": "最近使用したファイル一覧の読み取り",
      "turboism.cubism.selection.observe": "エディタの選択状態変更の監視",
      "turboism.event.publish": "他プラグインへのイベント配信",
      "turboism.event.subscribe": "エディタ・プラグインイベントの購読",
      "turboism.mcp.connection.publish": "ローカル MCP 自動化エンドポイントの公開",
      "turboism.mcp.connection.read": "ローカル MCP 自動化エンドポイントの読み取り",
      "turboism.performance.stats.read": "エディタのパフォーマンス統計の読み取り",
      "turboism.plugin.lifecycle.observe": "プラグインの読み込み・終了イベントの監視",
      "turboism.ui.appearance.modify": "エディタ UI 外観の変更",
      "turboism.ui.canvas.hint": "キャンバス上のヒント表示",
      "turboism.ui.context-menu.contribute": "右クリックコンテキストメニュー項目の追加",
      "turboism.ui.context-source.read": "コンテキストメニュー選択対象の読み取り",
      "turboism.ui.dialog.contribute": "確認・入力ダイアログの表示",
      "turboism.ui.file-chooser.request": "ファイル選択ダイアログの表示",
      "turboism.ui.menu.contribute": "エディタメニュー項目の追加",
      "turboism.ui.overlay.contribute": "キャンバスオーバーレイコントロールの追加",
      "turboism.ui.panel.contribute": "エディタパネルセクションの追加",
      "turboism.ui.recent-preview.contribute": "最近のファイルプレビューポップアップの表示",
      "turboism.ui.recent-preview.manage": "最近のファイルプレビューキャッシュの管理",
      "turboism.ui.scene-table.observe": "シーンパレットテーブル変更の監視",
      "turboism.ui.settings.contribute": "プラグイン設定画面の追加",
      "turboism.ui.status.notify": "ステータス通知の表示",
      "turboism.ui.toolbar.contribute": "エディタツールバーコントロールの追加",
      "turboism.ui.toolbar.main.contribute": "メインツールバーボタンの追加",
      "turboism.ui.toolbar.mesh.contribute": "メッシュツールバーコントロールの追加",
      "turboism.ui.toolbar.palette.contribute": "パレットツールバーコントロールの追加",
      "turboism.ui.viewport.read": "エディタビューポート画面の読み取り",
    },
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
    submit: {
      pageTitle: "サードパーティプラグインを提出",
      pageSubtitle:
        "Git 操作不要で .jar / .zip / フォルダを直接アップロードするか、GitHub リリースからインポートすると、検証後に App Bot が自動でマージ・公開します。",
      step1Label: "ステップ 1 · パッケージアップロードまたはリリース選択",
      step2Label: "ステップ 2 · 事前検査レポートと自動公開",
      modeSwitchLabel: "提出方法を選択",
      modeDirectUploadTitle: "パッケージを直接アップロード（.jar / .zip / フォルダ）",
      modeDirectUploadSubtitle:
        "GitHub リポジトリやリリースタグの作成は不要。ビルド済みファイルをそのままドロップできます",
      modeDirectUploadBadge: "Git 不要",
      modeGitHubReleaseTitle: "GitHub リリースからインポート",
      modeGitHubReleaseSubtitle:
        "公開 GitHub リポジトリの既存リリースタグと .jar または .zip アセットを連携します",
      modeGitHubRequiresAuth: "GitHub でサインインするとインポートできます",
      directDropzoneTitle: ".jar、.zip ファイル、またはパッケージ済みフォルダをここにドロップ",
      directDropzoneHint:
        "生の分割アップロードは最大 128 MiB です。正規化済みディレクトリ成果物は Java .jar 最大 100 MiB、Python .zip 最大 32 MiB 圧縮（展開後 128 MiB、2,048 エントリ）です（現行デスクトップカタログ検証器との互換性のため、カタログ配布物は 16 MiB 以下を推奨）",
      selectArchiveButton: ".jar / .zip を選択",
      selectFolderButton: "フォルダを選択",
      selectedPackageLabel: "選択中のパッケージ",
      clearSelectedPackage: "クリア",
      channelSelectLabel: "リリースチャンネル",
      channelStableOption: "安定版 (stable)",
      channelPreviewOption: "プレビュー版 (preview)",
      normalizationModeLabels: {
        "passthrough-jar": "標準 JAR バイトをそのまま維持",
        "passthrough-zip": "標準 Python ZIP バイトをそのまま維持",
        "unwrapped-nested-jar": "アーカイブ/フォルダ内からプラグイン JAR を自動抽出",
        "repacked-archive": "フォルダ / ZIP ツリーから正規化 JAR を自動生成",
        "repacked-zip": "フォルダ / ZIP ツリーから正規化 Python ZIP を自動生成",
      },
      authorOverrideLabel: "カスタム表示ニックネーム / サークル・スタジオ名（任意）",
      authorOverridePlaceholder: "例: Studio Aria（空欄時は plugin.json の作成者名を使用）",
      authorOverrideHint:
        "ディレクトリ上で公開表示される名前です。所有権は認証済み GitHub ID に安全に紐づきます。",
      homepageUrlLabel: "カスタムホームページ / プロジェクト URL（任意）",
      homepageUrlPlaceholder: "https://example.com（Booth、Bilibili、ドキュメント、GitHub など）",
      homepageUrlHint:
        "任意の公開 HTTPS URL を指定できます。GitHub リポジトリを使わない直接アップロード時に便利です。",
      loginRequiredTitle: "続行するにはサインインしてください",
      loginRequiredIntro:
        "サインインして本人確認を行えば、Git の知識がなくても .jar / .zip / フォルダを直接アップロードして App Bot 経由で自動公開できます。",
      eligibilityTitle: "掲載要件",
      eligibilityItems: [
        "直接パッケージアップロード（.jar / .zip / フォルダ）または公開 GitHub リリースのいずれかで提出できます。",
        "パッケージ（正規化後 Java .jar 100 MiB 以下、Python .zip 圧縮 32 MiB 以下・展開後 128 MiB 以下・2,048 エントリ以下、現行デスクトップカタログ検証器向けに 16 MiB 以下推奨）に Java Schema v3/v4/v5 の META-INF/turboism/plugin.json または Python Schema v2/v3/v4/v5 の plugin.json と明確なライセンスが含まれていること。",
        "逆ドメイン ID が dev.turboism.* 等の予約領域と重複せず、表示名が公式ブランドを詐称していないこと。",
      ],
      minimalPermissionsTitle: "最小権限ポリシー",
      minimalPermissionsBody:
        "サインインでは公開 GitHub プロフィール（read:user）のみを取得し、リポジトリへの書き込み権限は要求しません。リリースホスティングと審査用 PR 作成はディレクトリボットが代行します。",
      selectRepositoryLabel: "リポジトリを選択",
      loadingRepos: "公開リポジトリを読み込み中...",
      repoDropdownLabel: "公開リポジトリ一覧",
      repoDropdownPlaceholder: "リポジトリを選択...",
      manualRepoLabel: "または owner/repo / GitHub URL を入力",
      manualRepoPlaceholder: "owner/repo または https://github.com/owner/repo",
      loadReleasesButton: "リリースを読み込む",
      loadingReleases: "権限確認とリリース読み込み中...",
      verifiedOwnerBadge: "公開権限を確認済み",
      verificationReasonLabels: {
        repo_owner: "リポジトリ所有者",
        org_public_member: "組織の公開メンバー",
        publishers_manifest: "公開者マニフェスト (.github/turboism-publishers.json)",
        direct_package_upload: "認証済み制作者による直接アップロード",
      },
      publisherFailHelpTitle: "リポジトリの公開権限を確認できませんでした",
      publisherFailHelpBody:
        '組織メンバーシップが非公開の場合や共同メンテナーの場合は、デフォルトブランチに .github/turboism-publishers.json を { "publishers": ["your-github-login"] } 形式で配置してください。',
      existingPluginNotice:
        "既存の掲載プラグイン（{pluginId}、slug: {slug}）を検出しました。より新しいバージョンの提出として扱われます。",
      noEligibleReleases:
        "サイズ上限内の .jar または .zip アセットを含む非ドラフトリリースが見つかりませんでした。",
      selectReleaseLabel: "対象リリースタグ",
      selectAssetLabel: "リリースアセット (.jar / .zip)",
      optionalFieldsTitle: "ディレクトリスラッグ・表示情報の設定",
      slugOverrideLabel: "ディレクトリスラッグ（必須）",
      categorySelectLabel: "プラグイン分類",
      categoryFromManifestOption: "plugin.json の分類を使用",
      tagsInputLabel: "カスタムタグ（任意・カンマ区切り）",
      tagsInputPlaceholder: "例: rigging, symmetry, helper（最大 12 個）",
      slugOverrideHint:
        "小文字の kebab-case。空欄の場合はプラグイン ID またはリポジトリ名から自動生成されます。",
      supportUrlLabel: "カスタムサポート / フィードバック URL（任意）",
      supportUrlHint:
        "公開 HTTPS URL のみ有効です（フィードバックフォーム、コミュニティ、Issues など）。",
      summaryOverridesLabel: "I18N 一文紹介",
      summaryOverridePlaceholder: "これは私の最初のプラグインで、Hello World 機能を提供します。",
      summaryLocaleLabels: { zh: "中国語", en: "英語", ja: "日本語", ko: "韓国語" },
      summaryLocalePlaceholders: {
        zh: "这是我的第一个插件, 提供了Hello World功能",
        en: "This is my first plugin, providing Hello World functionality.",
        ja: "これは私の最初のプラグインで、Hello World 機能を提供します。",
        ko: "이것은 제 첫 번째 플러그인으로, Hello World 기능을 제공합니다.",
      },
      runPreflightButton: "オンライン事前検査を実行",
      runningPreflight: "パッケージを正規化して静的解析を実行中...",
      packingDirectoryProgress: "ローカルでフォルダをクリーンなアーカイブに圧縮中...",
      uploadingChunksProgress: "大容量パッケージを分割アップロード中 ({current}/{total})...",
      verifyingChunksProgress: "チャンクを再結合してバイトコード事前検査を実行中...",
      preflightIssuesTitle: "事前検査で問題が検出されました",
      backToStep1: "ステップ 1 に戻る",
      l1ContractTitle: "L1 契約・所有権ロック検証",
      firstClaimBadge: "初回プラグイン登録",
      updateReleaseBadge: "登録済みプラグインの新バージョン",
      pluginIdLabel: "プラグイン ID",
      slugLabel: "スラッグ",
      versionLabel: "バージョン / チャンネル",
      publicAuthorLabel: "公開表示作成者名",
      projectUrlLabel: "プロジェクト / ホームページ URL",
      sourceRevisionLabel: "ソース / ステージング SHA",
      artifactSizeLabel: "パッケージサイズ / SHA-256",
      pythonAuditNotice:
        "Python パッケージは L2 Python AST 静的機能スキャン（1 .py ファイル 2 MiB、Python ソース合計 16 MiB、最大 512 ファイル、AST 深度 128）の対象となり、検出された機密呼び出しと宣言済み権限が照合されます。",
      l2AuditTitle: "L2 バイトコード静的権限監査",
      l2PythonAuditTitle: "L2 Python AST 静的権限監査",
      scannedClassesLabel: "検査済み .class 数",
      scannedPythonFilesLabel: "検査済み .py ファイル数",
      vendoredPythonFilesLabel: "スキップ済み依存ファイル数",
      riskLevelLabel: "リスクレベル",
      riskLevelLabels: {
        none: "なし (None)",
        low: "低 (Low)",
        medium: "中 (Medium)",
        high: "高 (High)",
      },
      undeclaredCapabilitiesWarning: "未宣言の機密 API 呼び出しが検出されました：",
      declaredPermissionsTitle: "宣言された権限",
      noPermissionsDeclared: "権限は宣言されていません。",
      bytecodeFindingsTitle: "検出されたバイトコード参照",
      pythonFindingsTitle: "検出された機密 Python API 呼び出し",
      noSensitiveCallsDetected: "機密 API 呼び出しは検出されませんでした。",
      noPythonSensitiveCallsDetected: "機密 Python API 呼び出しは検出されませんでした。",
      matchedPermissionLabel: "宣言一致",
      unmatchedCapabilityLabel: "未宣言",
      previewSectionTitle: "ディレクトリカード・README プレビュー",
      cardPreviewLabel: "カードプレビュー",
      readmePreviewLabel: "サーバー無害化済み README プレビュー",
      noReadmeAvailable: "このリリースには README が含まれていません。",
      acknowledgementTitle: "提出者の同意事項",
      acknowledgementText:
        "私はこのプラグインの正当な公開権限を保持していること、Turboism がサードパーティ製プラグインの安全性や不具合を保証しないことを理解し、公開済み .jar または .zip アセットを差し替えないことを約束します。",
      acknowledgementDirectUploadText:
        "私はアップロードしたプラグインパッケージの正当な配布権限を保持していること、Turboism がサードパーティ製プラグインの安全性や不具合を保証しないことを理解し、自動ホスティングおよび公開に同意します。",
      submitPrButton: "自動マージして公開する",
      submittingPr: "パッケージをステージングし App Bot で自動マージ中...",
      submitSuccessTitle: "App Bot による自動マージと公開が開始されました",
      submitSuccessPrLink: "GitHub で Pull Request を開く",
      submitActionLabels: {
        created: "新規作成",
        updated: "更新済み",
        merged: "App Bot 自動マージ完了",
      },
      simulatedPrBannerTitle: "Dev Mock シミュレーションプレビュー",
      simulatedPrBannerBody:
        "開発プレビューモードのため実際の PR は作成されません。以下に生成される PR のタイトルと本文を表示します。",
      prTitleLabel: "PR タイトル",
      prBranchLabel: "ブランチ",
      prFileLabel: "マニフェストパス",
      prBodyLabel: "PR 本文",
      goToDashboard: "マイ提出一覧へ移動",
      submitAnother: "別のリリースを提出する",
    },
    dashboard: {
      pageTitle: "パブリッシャーコンソール",
      pageSubtitle:
        "提出した審査 Pull Request と、あなたの GitHub アカウントに紐づく掲載プラグインを管理します。",
      loginRequiredTitle: "コンソールを表示するにはサインインしてください",
      loginRequiredBody:
        "GitHub でサインインすると、審査中の PR 状況や所有登録済みプラグインの新バージョン提出を行えます。",
      loadingDashboard: "提出履歴と登録済みプラグインを読み込み中...",
      refreshButton: "更新",
      prsSectionTitle: "提出履歴",
      prIntegrationNotice:
        "この環境では GitHub App 連携が設定されていないため、ローカルに登録済みの所有プラグインのみ表示されています。",
      noPrsYet: "このアカウントに関連する提出 Pull Request はまだありません。",
      prStatusLabels: {
        open: "審査中 (Open)",
        merged: "マージ済み (Merged)",
        closed: "クローズ (Closed)",
      },
      prUpdatedLabel: "更新日時",
      openPrOnGitHub: "PR を開く",
      claimedSectionTitle: "公開済みプラグイン",
      noClaimedPlugins: "この GitHub アカウントに紐づく掲載プラグインはまだありません。",
      claimedAtLabel: "登録日時",
      releasesCountLabel: "有効リリース数",
      directHostedBadge: "ディレクトリ直接ホスティング",
      submitNewReleaseButton: "新バージョンを提出",
      viewListingButton: "詳細ページ",
      submitFirstPluginButton: "最初のプラグインを提出",
      visibilityVisibleBadge: "公開中",
      visibilityHiddenBadge: "非表示",
      visibilityHideButton: "非表示にする",
      visibilityShowButton: "再表示する",
      visibilityUpdatingLabel: "保存中...",
      visibilityHiddenHint: "現在、公開プラグインディレクトリでは非表示です。",
      visibilityUpdatedHiddenNotice:
        "プラグインを非表示に設定しました。カタログ同期後に反映されます。",
      visibilityUpdatedVisibleNotice:
        "プラグインを再表示に設定しました。カタログ同期後に反映されます。",
      visibilitySimulatedSuffix: "（ローカルプレビュー）",
      visibilityUndoButton: "元に戻す",
      hideConfirmTitle: "公開ディレクトリからプラグインを非表示にしますか？",
      hideConfirmDescription:
        "このプラグインを非表示にすると、公開プラグインディレクトリから直ちに除外されます。このコンソールからいつでも再表示できます。",
      hideConfirmCancelButton: "キャンセル",
      hideConfirmConfirmButton: "非表示にする",
      editMetadataButton: "基本情報を編集",
      editMetadataTitle: "プラグイン基本情報の編集",
      editMetadataSubtitle: "アップロード時に手動入力した表示情報を更新します。",
      editMetadataSaveButton: "変更を保存",
      editMetadataSavingLabel: "保存中...",
      editMetadataCancelButton: "キャンセル",
      editMetadataSuccessNotice: "プラグインの基本情報を更新しました。",
      editMetadataNoChangeNotice: "変更はありませんでした。",
      editMetadataSimulatedSuffix: "（ローカルプレビュー）",
    },
    submissionErrors: {
      unauthorized: "認証が必要かセッションの有効期限が切れています。再度サインインしてください。",
      csrf_origin_mismatch: "同一オリジン検証に失敗しました。ページを再読み込みしてください。",
      invalid_repository:
        "リポジトリ形式が無効です。owner/repo または https://github.com/owner/repo を指定してください。",
      invalid_release_tag: "対象リリースタグを選択してください。",
      invalid_preview_overrides:
        "カスタム表示名（公式ブランドの詐称禁止）、HTTPS URL、またはサマリー上書きを確認してください。",
      publisher_verification_failed: "このリポジトリに対する公開権限を確認できませんでした。",
      release_not_found: "該当タグの非ドラフトリリースが見つかりませんでした。",
      asset_not_found: "選択された .jar または .zip アセットが見つかりませんでした。",
      ambiguous_asset:
        "複数の .jar または .zip アセットが存在します。1 つを明示的に選択してください。",
      preflight_failed:
        "プラグインパッケージが事前検査の契約またはセキュリティ要件を満たしていません。",
      submission_rate_limited: "オープン中の提出 PR 数が上限に達しています。",
      github_oauth_config_missing: "サーバーに GitHub OAuth 認証情報が設定されていません。",
      github_app_config_missing: "サーバーに提出ボット用 GitHub App が設定されていません。",
      github_api_error: "GitHub API リクエストに失敗しました。しばらくしてから再試行してください。",
      untrusted_download_host: "ダウンロードリダイレクト先が信頼されたホストではありません。",
      redirect_limit_exceeded: "ダウンロードのリダイレクト回数が上限を超えました。",
      artifact_size_invalid:
        "アセットサイズが許可範囲外です（.jar は 100 MiB 以下、Python .zip は 32 MiB 以下）。",
      artifact_hash_conflict:
        "同じバージョンのホスティング済みリリースが異なる内容で既に存在します。plugin.json のバージョンを上げてください。",
      tag_resolution_failed: "リリースタグの 40 文字コミット SHA を解決できませんでした。",
      unsupported_rar_archive:
        "RAR は独自圧縮形式のためサポートされていません。ビルド済み .jar、.zip ファイル、または解凍したフォルダを直接アップロードしてください。",
      unsupported_7z_archive:
        "7z 形式はサポートされていません。.jar、.zip、または解凍済みフォルダをアップロードしてください。",
      unsupported_tar_gz_archive:
        "tar.gz 形式はサポートされていません。.jar、.zip、または解凍済みフォルダをアップロードしてください。",
      empty_package: "アップロードされたパッケージに有効なファイルがありません。",
      package_too_large:
        "アップロードされたパッケージが上限を超えています（Java .jar は 100 MiB 以下、Python .zip は圧縮 32 MiB・展開後 128 MiB・2,048 エントリ・plugin.json 64 KiB 以下）。",
      invalid_archive_format: "有効な .jar または .zip アーカイブではありません。",
      ambiguous_nested_jars:
        "複数のプラグイン .jar が検出されました。提出する .jar ファイル 1 つだけを選択してください。",
      uncompiled_java_source:
        "未コンパイルの .java ソースが含まれています。先に ./gradlew build（Windows は gradlew.bat build）を実行し、build/libs/ 内の .jar をアップロードしてください。",
      python_script_not_standalone_plugin:
        "META-INF/turboism/plugin.json を持たないスクリプトファイルが検出されました。",
      missing_plugin_descriptor:
        "パッケージ内に必須の META-INF/turboism/plugin.json が見つかりません。",
      unsafe_entry_path: "アーカイブまたはフォルダ内に安全でない相対パスが含まれています。",
      invalid_chunk_upload: "分割アップロードのパラメータが無効です。",
      invalid_chunked_upload: "分割アップロードのマニフェストが無効です。",
      invalid_chunk_receipt:
        "分割アップロードのトークンの有効期限が切れました。再度検証を実行してください。",
      chunk_integrity_failed:
        "チャンク転送中の SHA-256 整合性チェックに失敗しました。再試行してください。",
      slug_collision:
        "このディレクトリスラッグは既に他の作成者に使用されています。別のスラッグを指定してください。",
      invalid_visibility_request: "公開設定のリクエスト内容が無効です。",
      invalid_metadata_request:
        "プラグイン基本情報の更新リクエストが無効です。表示名、HTTPS URL、カテゴリ、タグ、紹介文を確認してください。",
      catalog_signing_not_configured:
        "サーバーにカタログ署名鍵が設定されていないため、即時更新できません。",
      plugin_not_found: "対象のプラグインがディレクトリに見つかりませんでした。",
      not_plugin_owner: "このプラグインの公開設定を変更する権限がありません。",
      unknown: "リクエストの処理中に予期しないエラーが発生しました。",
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
