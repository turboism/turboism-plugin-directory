import type { Language } from "@/components/language-provider";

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
  authorOverrideHint: string;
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
  existingPluginOidcHint: string;
  existingPluginOidcLink: string;
  noEligibleReleases: string;
  selectReleaseLabel: string;
  selectAssetLabel: string;
  optionalFieldsTitle: string;
  optionalFieldsConfiguredBadge: string;
  optionalFieldsCollapsedHint: string;
  expandOptionalFieldsButton: string;
  collapseOptionalFieldsButton: string;
  slugOverrideLabel: string;
  slugOverridePlaceholder: string;
  slugExistingLockedHint: string;
  slugCollisionRecoveryTitle: string;
  slugCollisionRetryButton: string;
  slugCollisionRetrying: string;
  slugOverrideHint: string;
  categoryFromManifestOption: string;
  supportUrlHint: string;
  summaryOverridePlaceholder: string;
  runPreflightButton: string;
  runningPreflight: string;
  packingDirectoryProgress: string;
  uploadingChunksProgress: string;
  verifyingChunksProgress: string;
  uploadProgressLabel: string;
  uploadProgressChunksCount: string;
  uploadProgressBytesCount: string;
  uploadProgressResumedNotice: string;
  uploadProgressRetryingNotice: string;
  cancelUploadButton: string;
  uploadCancelledNotice: string;
  draftRestoredNotice: string;
  clearDraftButton: string;
  draftClearedNotice: string;
  preflightIssuesTitle: string;
  preflightCategoryLabels: {
    overrides: string;
    descriptor: string;
    packaging: string;
  };
  preflightLocateFieldButton: string;
  preflightManifestExampleTitle: string;
  preflightManifestExampleHint: string;
  preflightPackagingHint: string;
  copySnippetButton: string;
  copiedSnippetStatus: string;
  backToStep1: string;
  l1ContractTitle: string;
  firstClaimBadge: string;
  updateReleaseBadge: string;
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
  nativeExtensionFilesLabel: string;
  nativeExtensionFilesWarningTitle: string;
  nativeExtensionFilesReviewHint: string;
  riskLevelLabel: string;
  riskLevelLabels: Record<string, string>;
  undeclaredCapabilitiesWarning: string;
  undeclaredCapabilitiesReviewHint: string;
  undeclaredCapabilitiesRequiredPermissionsLabel: string;
  undeclaredCapabilitiesManifestHint: string;
  undeclaredCapabilitiesSnippetTitle: string;
  capabilityCategoryLabels: Record<string, string>;
  capabilityCategoryHints: Record<string, string>;
  capabilityPermissionReasons: Record<string, string>;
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
  changelogFieldLabel: string;
  changelogFieldHint: string;
  changelogPlaceholder: string;
  changelogEditTab: string;
  changelogPreviewTab: string;
  changelogEmptyPreview: string;
  changelogPrefilledNotice: string;
  changelogPreviewLabel: string;
  noChangelogAvailable: string;
  acknowledgementTitle: string;
  acknowledgementText: string;
  acknowledgementDirectUploadText: string;
  submitPrButton: string;
  submittingPr: string;
  submitManualReviewButton: string;
  submittingManualReviewPr: string;
  preflightManualReviewBannerTitle: string;
  preflightManualReviewBannerBody: string;
  submitSuccessTitle: string;
  submitManualReviewTitle: string;
  submitManualReviewBody: string;
  submitManualReviewNextStepsHint: string;
  manualReviewReasonsTitle: string;
  manualReviewReasonLabels: Record<string, string>;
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

const submitWizardCopy: Record<Language, SubmitWizardCopy> = {
  ko: {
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
      "원본 분할 업로드는 최대 128 MiB입니다. 정규화 디렉터리 패키지는 Java .jar 최대 32 MiB(압축 해제 128 MiB), Python .zip 최대 32 MiB(압축 해제 128 MiB, 2,048개 항목)입니다(Beta 0.70.19-beta.1 이상 데스크톱 검증기는 32 MiB 지원; Stable 0.70.16 이하 호환이 필요한 경우에만 16 MiB 이하 권장)",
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
    authorOverrideHint:
      "디렉터리 카드, 상세 페이지, 게시자 페이지의 공개 작성자 이름은 계정 작성자 정보에서 일괄 관리됩니다. plugin.json의 author 값은 매니페스트 기록 및 게시자 페이지의 이전 명의로만 유지됩니다.",
    homepageUrlHint:
      "HTTPS URL만 허용됩니다. GitHub 저장소가 없는 직접 업로드 시 소개 페이지로 표시됩니다.",
    loginRequiredTitle: "계속하려면 로그인하세요",
    loginRequiredIntro:
      "Turboism 플러그인 디렉터리는 큐레이션 플러그인 디렉터리입니다. 지원하는 계정으로 로그인해 본인 확인을 마치면 Git을 몰라도 .jar / .zip / 폴더를 직접 업로드할 수 있으며, App Bot이 자동으로 검증·병합하여 게시합니다.",
    eligibilityTitle: "제출 요건",
    eligibilityItems: [
      "직접 업로드(.jar / .zip / 폴더) 또는 공개 GitHub Release 중 원하는 방식을 사용할 수 있습니다.",
      "패키지(정규화 후 Java .jar 32 MiB 이하·압축 해제 128 MiB 이하, Python .zip 32 MiB 이하·압축 해제 128 MiB·2,048개 항목 이하; Beta 0.70.19-beta.1 이상 데스크톱 검증기는 32 MiB 지원, Stable 0.70.16 이하 호환 시 16 MiB 이하 권장)에 유효한 META-INF/turboism/plugin.json 또는 plugin.json 매니페스트 파일과 명확한 라이선스가 포함되어야 합니다.",
      "역방향 도메인 ID는 dev.turboism.* 또는 예약된 경로명을 사용할 수 없으며, 공식 사칭 닉네임은 차단됩니다.",
    ],
    minimalPermissionsTitle: "최소 권한 안내",
    minimalPermissionsBody:
      "로그인 시 게시자 계정 확인을 위한 기본 공개 프로필 정보만 요청하며 저장소 쓰기 권한은 요구하지 않습니다. 호스팅 릴리스 스테이징과 자동 검증·병합 게시는 디렉터리 App Bot이 대신 처리합니다.",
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
      '조직이 비공개 멤버십을 사용하거나 공동 메인테이너인 경우, 기본 브랜치의 .github/turboism-publishers.json 파일에 { "publishers": ["your-github-login"], "trustedWorkflows": [".github/workflows/turboism-release.yml"] } 형식으로 등록하세요. trustedWorkflows를 추가하면 GitHub Actions OIDC 자동 릴리스도 활성화할 수 있습니다.',
    existingPluginNotice:
      "이미 등록된 플러그인({pluginId}, slug: {slug})이 감지되었습니다. 새 상위 버전 릴리스를 제출합니다.",
    existingPluginOidcHint: "GitHub Release 시 자동으로 새 버전을 게시하고 싶다면",
    existingPluginOidcLink: "게시자 콘솔에서 OIDC 설정 템플릿 생성하기",
    noEligibleReleases:
      "허용 용량 이내의 .jar 또는 .zip 자산이 포함된 공개(non-draft) GitHub 릴리스가 없습니다.",
    selectReleaseLabel: "대상 릴리스 태그",
    selectAssetLabel: "플러그인 자산 (.jar / .zip)",
    optionalFieldsTitle: "플러그인 라우팅 및 표시 정보",
    optionalFieldsConfiguredBadge: "{count}개 설정됨",
    optionalFieldsCollapsedHint:
      "매니페스트 메타데이터가 이미 완전하다면 바로 사전 검사를 실행할 수 있습니다. 슬러그, 표시 이름, 미디어 또는 변경 로그를 덮어쓰려면 펼치세요.",
    expandOptionalFieldsButton: "옵션 펼치기",
    collapseOptionalFieldsButton: "옵션 접기",
    slugOverrideLabel: "디렉터리 슬러그 (선택)",
    slugOverridePlaceholder: "예: my-plugin",
    slugExistingLockedHint: "기존 등록 플러그인 슬러그({slug})를 사용합니다.",
    slugCollisionRecoveryTitle: "다른 디렉터리 슬러그를 입력하고 다시 시도",
    slugCollisionRetryButton: "다시 검증 후 게시",
    slugCollisionRetrying: "다시 검증 후 게시 중...",
    categoryFromManifestOption: "plugin.json 기본값 유지",
    slugOverrideHint:
      "소문자 kebab-case. 비워 두면 플러그인 ID 또는 저장소 이름에서 자동 생성됩니다.",
    supportUrlHint: "HTTPS URL만 허용됩니다 (예: 피드백 폼, 커뮤니티, Issues 링크).",
    summaryOverridePlaceholder: "이것은 제 첫 번째 플러그인으로, Hello World 기능을 제공합니다.",
    runPreflightButton: "온라인 사전 검사 실행",
    runningPreflight: "패키지 정규화 및 바이트코드 정적 분석 중...",
    packingDirectoryProgress: "로컬에서 폴더를 ZIP으로 정리 중...",
    uploadingChunksProgress: "대용량 패키지 분할 업로드 중 ({current}/{total} 조각)...",
    verifyingChunksProgress: "조각 병합 및 바이트코드 사전 검사 중...",
    uploadProgressLabel: "업로드 및 사전 검사 진행률",
    uploadProgressChunksCount: "{completed} / {total} 조각 완료",
    uploadProgressBytesCount: "{uploaded} / {total}",
    uploadProgressResumedNotice: "이전 업로드 조각 {count}개를 이어서 재사용했습니다",
    uploadProgressRetryingNotice: "{chunk}번 조각 재시도 중 ({attempt}/{max})...",
    cancelUploadButton: "업로드 취소",
    uploadCancelledNotice:
      "업로드가 취소되었습니다. 완료된 조각은 이 브라우저 세션에 유지되므로 같은 패키지로 다시 시도하면 이어서 업로드됩니다.",
    draftRestoredNotice: "이 브라우저에 저장된 이전 입력 임시 저장을 복원했습니다.",
    clearDraftButton: "임시 저장 지우기",
    draftClearedNotice: "저장된 임시 입력을 지웠습니다.",
    preflightIssuesTitle: "사전 검사 항목을 통과하지 못했습니다",
    preflightCategoryLabels: {
      overrides: "선택 입력값 오류",
      descriptor: "플러그인 매니페스트 계약 오류",
      packaging: "패키지 및 아카이브 형식 오류",
    },
    preflightLocateFieldButton: "해당 필드로 이동",
    preflightManifestExampleTitle: "권장 매니페스트 수정 예시 ({file})",
    preflightManifestExampleHint:
      "패키지 내 {file} 파일이 표준 객체 형식(authors, permissions[].id 및 reason 포함)을 따르는지 확인하세요.",
    preflightPackagingHint:
      "빌드된 .jar, 표준 Python .zip 또는 컴파일된 플러그인 폴더를 업로드했는지 확인한 뒤 다시 사전 검사를 실행하세요.",
    copySnippetButton: "JSON 복사",
    copiedSnippetStatus: "JSON 예시를 클립보드에 복사했습니다",
    backToStep1: "1단계로 돌아가기",
    l1ContractTitle: "패키지 및 소유권 확인",
    firstClaimBadge: "최초 소유권 등록",
    updateReleaseBadge: "기존 소유 플러그인 버전 업데이트",
    slugLabel: "URL 슬러그",
    versionLabel: "버전 / 채널",
    publicAuthorLabel: "표시 작성자 닉네임",
    projectUrlLabel: "프로젝트 / 홈페이지 URL",
    sourceRevisionLabel: "소스 / 스테이징 커밋 SHA",
    artifactSizeLabel: "패키지 크기 / SHA-256",
    pythonAuditNotice:
      "Python 패키지는 자동 정적 보안 검사(파일당 2 MiB, 전체 Python 소스 16 MiB, 최대 512개 파일, 구문 깊이 128)를 거쳐 감지된 민감 호출과 선언 권한을 대조합니다.",
    l2AuditTitle: "Java 보안 및 권한 정적 검사",
    l2PythonAuditTitle: "Python 보안 및 권한 정적 검사",
    scannedClassesLabel: "검사된 클래스 수",
    scannedPythonFilesLabel: "검사된 .py 파일 수",
    vendoredPythonFilesLabel: "건너뛴 외부 의존성 파일 수",
    nativeExtensionFilesLabel: "네이티브 바이너리 확장",
    nativeExtensionFilesWarningTitle: "네이티브 바이너리 확장 파일이 감지되었습니다",
    nativeExtensionFilesReviewHint:
      "이 패키지에는 컴파일된 네이티브 바이너리(.so/.pyd/.dll/.dylib)가 포함되어 있습니다. 제출 시 자동 병합을 건너뛰고 유지 관리자 수동 보안 검토 대기열에 등록됩니다.",
    riskLevelLabel: "위험 등급",
    riskLevelLabels: {
      none: "없음 (None)",
      low: "낮음 (Low)",
      medium: "보통 (Medium)",
      high: "높음 (High)",
    },
    undeclaredCapabilitiesWarning: "선언되지 않은 민감 API 호출 감지됨:",
    undeclaredCapabilitiesReviewHint:
      "이 상태로 계속 제출하면 자동 병합을 건너뛰고 유지 관리자 수동 보안 검토 대기열에 등록됩니다. 자동 병합을 통과하려면 아래 필수 권한을 매니페스트에 선언한 뒤 다시 업로드하세요.",
    undeclaredCapabilitiesRequiredPermissionsLabel: "추가할 권한 ID",
    undeclaredCapabilitiesManifestHint: "패키지의 {file} 파일에 아래 권한 객체 배열을 추가하세요.",
    undeclaredCapabilitiesSnippetTitle: "{file} 권한 선언 예시",
    capabilityCategoryLabels: {
      process_execution: "외부 프로세스 실행",
      network_io: "네트워크 통신",
      filesystem_io: "파일 시스템 접근",
      native_or_unsafe: "네이티브 / Unsafe 저수준 호출",
      dynamic_loading_or_reflection: "동적 로딩 / 리플렉션",
    },
    capabilityCategoryHints: {
      process_execution: "외부 명령이나 하위 프로세스를 실행하는 호출이 감지되었습니다.",
      network_io: "외부 HTTP 요청이나 소켓 네트워크 연결 호출이 감지되었습니다.",
      filesystem_io: "로컬 파일 읽기 또는 쓰기 호출이 감지되었습니다.",
      native_or_unsafe:
        "네이티브 라이브러리 로드, JNI/ctypes 또는 Unsafe 메모리 호출이 감지되었습니다.",
      dynamic_loading_or_reflection:
        "동적 코드 실행, 클래스 로더 또는 리플렉션 호출이 감지되었습니다.",
    },
    capabilityPermissionReasons: {
      "turboism.process.run": "플러그인 기능 수행을 위해 필요한 외부 명령을 실행합니다.",
      "turboism.network.fetch": "플러그인 기능에 필요한 원격 API 또는 리소스에 접근합니다.",
      "turboism.file.read": "사용자가 지정한 프로젝트 또는 설정 파일을 읽습니다.",
      "turboism.file.write": "플러그인 결과물 또는 설정 파일을 로컬에 저장합니다.",
      "turboism.host.unsafe": "저수준 호스트 연동 또는 동적 확장 기능을 사용합니다.",
    },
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
    changelogFieldLabel: "릴리스 변경 로그 (Markdown, 선택)",
    changelogFieldHint:
      "선택 사항 · 최대 64 KiB. 비워 두면 패키지의 CHANGELOG.md 또는 GitHub 릴리스 노트가 자동으로 사용됩니다.",
    changelogPlaceholder: "### 변경 사항\n- 새로운 기능 추가\n- 버그 수정",
    changelogEditTab: "편집",
    changelogPreviewTab: "미리보기",
    changelogEmptyPreview: "입력된 변경 로그가 없습니다.",
    changelogPrefilledNotice: "선택한 GitHub 릴리스 노트에서 자동으로 불러왔습니다.",
    changelogPreviewLabel: "서버 정제 변경 로그 미리보기",
    noChangelogAvailable: "이 릴리스에 포함된 변경 로그가 없습니다.",
    acknowledgementTitle: "제출 확인 및 약관 동의",
    acknowledgementText:
      "본인은 이 저장소의 합법적 게시 권한을 보유하고 있으며, Turboism이 서드파티 플러그인의 보안성이나 문제를 보증하지 않음을 이해하고, 게시된 릴리스의 .jar/.zip 자산을 교체하지 않을 것을 확인합니다.",
    acknowledgementDirectUploadText:
      "본인은 업로드한 플러그인 패키지의 합법적 배포 권한을 보유하고 있으며, Turboism이 서드파티 플러그인의 보안성이나 문제를 보증하지 않음을 이해하고 자동 호스팅 및 게시에 동의합니다.",
    submitPrButton: "자동 병합 및 게시하기",
    submittingPr: "패키지 호스팅 및 App Bot 자동 병합 중...",
    submitManualReviewButton: "제출하고 수동 보안 검토 요청",
    submittingManualReviewPr: "패키지 호스팅 및 수동 보안 검토 PR 생성 중...",
    preflightManualReviewBannerTitle: "제출 시 수동 보안 검토가 필요합니다",
    preflightManualReviewBannerBody:
      "이 패키지는 아래 보안 게이트 조건에 해당합니다. 계속 제출하면 자동 병합 대신 유지 관리자 수동 보안 검토용 Pull Request가 생성됩니다.",
    submitSuccessTitle: "자동 병합 및 게시가 트리거되었습니다",
    submitManualReviewTitle: "PR이 생성되었으며 수동 보안 검토 대기 중입니다",
    submitManualReviewBody:
      "자동 병합이 보안 게이트에 의해 보류되었습니다. 유지 관리자가 아래 항목을 검토한 후 병합 여부를 결정합니다.",
    submitManualReviewNextStepsHint:
      "아래 검토 사유 목록과 GitHub Pull Request에서 진행 상태를 확인할 수 있습니다.",
    manualReviewReasonsTitle: "수동 보안 검토 사유",
    manualReviewReasonLabels: {
      missing_security_audit: "정적 보안 감사 리포트가 누락됨",
      high_risk_level: "정적 감사 위험 등급이 높음(high)으로 평가됨",
      undeclared_capabilities: "선언되지 않은 민감 권한 호출이 감지됨",
      native_extension_binaries: "네이티브 바이너리 확장 파일이 포함됨",
      skipped_python_audit: "Python 정적 AST 감사가 건너뛰어짐",
    },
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
  en: {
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
      "Raw chunked upload up to 128 MiB; normalized directory artifact up to 32 MiB compressed (128 MiB uncompressed) for Java .jar or 32 MiB compressed (128 MiB uncompressed, 2,048 entries) for Python .zip (Beta >= 0.70.19-beta.1 desktop verifier supports up to 32 MiB; keep <= 16 MiB only when targeting Stable <= 0.70.16)",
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
    authorOverrideHint:
      "Public attribution on directory cards, detail pages, and your publisher page is managed in your account author profile. The author field in plugin.json is kept only as manifest metadata and historical alias on your publisher page.",
    homepageUrlHint:
      "Any public HTTPS URL. Defaults to your repository or plugin.json website when omitted.",
    loginRequiredTitle: "Sign in to continue",
    loginRequiredIntro:
      "Turboism Plugins is a Curated Plugin Directory. Sign in with any supported provider to verify your identity—you can then upload a .jar, .zip, or folder directly without knowing Git, and our App Bot validates, merges, and publishes it automatically.",
    eligibilityTitle: "Admission requirements",
    eligibilityItems: [
      "Submit either via Direct Package Upload (.jar, .zip, or unpacked folder) or from an active public GitHub Release.",
      "Built plugin package (normalized Java .jar <= 32 MiB compressed, 128 MiB uncompressed; Python .zip <= 32 MiB compressed, 128 MiB uncompressed, 2,048 entries; Beta >= 0.70.19-beta.1 desktop verifier supports 32 MiB, keep <= 16 MiB only for Stable <= 0.70.16 compatibility) containing a valid META-INF/turboism/plugin.json or plugin.json descriptor and a clear license.",
      "Reverse-domain plugin id outside dev.turboism.* and retired first-party IDs; display nicknames cannot impersonate official brands.",
    ],
    minimalPermissionsTitle: "Least-privilege OAuth scope",
    minimalPermissionsBody:
      "Sign-in only requests basic profile identity to verify your publisher account and never asks for repository write access. Our App Bot handles hosted release staging, automated checks, and publication.",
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
      'If your organization membership is private or you are a collaborator, commit .github/turboism-publishers.json on the default branch with { "publishers": ["your-github-login"], "trustedWorkflows": [".github/workflows/turboism-release.yml"] }. Adding trustedWorkflows also authorizes headless GitHub Actions OIDC auto-releases.',
    existingPluginNotice:
      "Existing cataloged plugin detected ({pluginId}, slug: {slug}). Submitting a new higher release version.",
    existingPluginOidcHint: "Want future GitHub Releases to publish automatically?",
    existingPluginOidcLink: "Generate an OIDC setup template in Publisher Console",
    noEligibleReleases: "No eligible non-draft releases with a .jar or .zip asset were found.",
    selectReleaseLabel: "Target release tag",
    selectAssetLabel: "Release asset (.jar / .zip)",
    optionalFieldsTitle: "Plugin routing & creator profile",
    optionalFieldsConfiguredBadge: "{count} configured",
    optionalFieldsCollapsedHint:
      "Your manifest already covers default metadata. Expand only if you want to override the slug, author, media, or changelog.",
    expandOptionalFieldsButton: "Show options",
    collapseOptionalFieldsButton: "Hide options",
    slugOverrideLabel: "Directory slug (optional)",
    slugOverridePlaceholder: "e.g. my-plugin",
    slugExistingLockedHint: "Using existing cataloged plugin slug ({slug}).",
    slugCollisionRecoveryTitle: "Choose a different directory slug",
    slugCollisionRetryButton: "Re-verify & publish",
    slugCollisionRetrying: "Re-verifying & publishing...",
    categoryFromManifestOption: "Use category from plugin.json",
    slugOverrideHint:
      "Lowercase kebab-case. Derived automatically from plugin ID or repo name if left blank.",
    supportUrlHint: "Public HTTPS URL (e.g. feedback page, community link, or GitHub Issues).",
    summaryOverridePlaceholder: "This is my first plugin, providing Hello World functionality.",
    runPreflightButton: "Run preflight inspection",
    runningPreflight: "Normalizing package and auditing bytecode...",
    packingDirectoryProgress: "Packing folder locally into a clean archive...",
    uploadingChunksProgress: "Uploading package in chunks ({current}/{total})...",
    verifyingChunksProgress: "Reassembling chunks & auditing bytecode...",
    uploadProgressLabel: "Upload and preflight progress",
    uploadProgressChunksCount: "{completed} / {total} chunks",
    uploadProgressBytesCount: "{uploaded} / {total}",
    uploadProgressResumedNotice: "Resumed {count} previously uploaded chunks",
    uploadProgressRetryingNotice: "Retrying chunk {chunk} ({attempt}/{max})...",
    cancelUploadButton: "Cancel upload",
    uploadCancelledNotice:
      "Upload cancelled. Completed chunks remain cached in this session so retrying the same package will resume automatically.",
    draftRestoredNotice: "Restored your saved metadata draft from this browser.",
    clearDraftButton: "Clear draft",
    draftClearedNotice: "Saved metadata draft cleared.",
    preflightIssuesTitle: "Preflight inspection failed",
    preflightCategoryLabels: {
      overrides: "Optional override inputs",
      descriptor: "Plugin manifest contract",
      packaging: "Package & archive format",
    },
    preflightLocateFieldButton: "Jump to field",
    preflightManifestExampleTitle: "Minimal valid manifest example ({file})",
    preflightManifestExampleHint:
      "Verify that {file} inside your package uses the canonical object format (including object authors and permissions with id and reason).",
    preflightPackagingHint:
      "Ensure you uploaded a compiled .jar, standard Python .zip, or unpacked plugin directory, then run preflight inspection again.",
    copySnippetButton: "Copy JSON",
    copiedSnippetStatus: "JSON snippet copied to clipboard",
    backToStep1: "Back to Step 1",
    l1ContractTitle: "Package & Ownership Check",
    firstClaimBadge: "First-time plugin claim",
    updateReleaseBadge: "New release for claimed plugin",
    slugLabel: "Slug",
    versionLabel: "Version / Channel",
    publicAuthorLabel: "Public author display name",
    projectUrlLabel: "Project / Homepage URL",
    sourceRevisionLabel: "Source / Staging commit SHA",
    artifactSizeLabel: "Package size / SHA-256",
    pythonAuditNotice:
      "Python packages undergo automated static security analysis (up to 2 MiB per .py file, 16 MiB total Python source, 512 files, syntax depth 128) to compare detected sensitive calls against declared permissions.",
    l2AuditTitle: "Java Security & Permission Static Check",
    l2PythonAuditTitle: "Python Security & Permission Static Check",
    scannedClassesLabel: "Scanned .class files",
    scannedPythonFilesLabel: "Scanned .py files",
    vendoredPythonFilesLabel: "Skipped vendored files",
    nativeExtensionFilesLabel: "Native extension binaries",
    nativeExtensionFilesWarningTitle: "Native extension binaries detected in package",
    nativeExtensionFilesReviewHint:
      "This archive bundles compiled native binaries (.so/.pyd/.dll/.dylib). Submitting this release will skip auto-merge and queue it for manual maintainer security review.",
    riskLevelLabel: "Risk level",
    riskLevelLabels: {
      none: "None",
      low: "Low",
      medium: "Medium",
      high: "High",
    },
    undeclaredCapabilitiesWarning: "Undeclared sensitive capabilities detected:",
    undeclaredCapabilitiesReviewHint:
      "Submitting with undeclared sensitive capabilities will skip auto-merge and queue this release for manual maintainer security review. Declare the required permissions in your manifest and re-upload to stay eligible for auto-merge.",
    undeclaredCapabilitiesRequiredPermissionsLabel: "Required permission IDs",
    undeclaredCapabilitiesManifestHint:
      "Add the following canonical permissions entries to {file} in your package.",
    undeclaredCapabilitiesSnippetTitle: "Permissions snippet for {file}",
    capabilityCategoryLabels: {
      process_execution: "Process execution",
      network_io: "Network I/O",
      filesystem_io: "Filesystem I/O",
      native_or_unsafe: "Native / Unsafe host access",
      dynamic_loading_or_reflection: "Dynamic loading / reflection",
    },
    capabilityCategoryHints: {
      process_execution: "Detected calls that spawn external commands or child processes.",
      network_io: "Detected outbound HTTP requests or socket network connections.",
      filesystem_io: "Detected local filesystem read or write operations.",
      native_or_unsafe: "Detected native library loading, JNI/ctypes, or unsafe low-level calls.",
      dynamic_loading_or_reflection:
        "Detected dynamic code loading, classloaders, or reflection calls.",
    },
    capabilityPermissionReasons: {
      "turboism.process.run": "Runs an external helper command required by this plugin.",
      "turboism.network.fetch": "Fetches remote data or APIs required by this plugin.",
      "turboism.file.read": "Reads user-selected project or configuration files.",
      "turboism.file.write": "Writes generated output or plugin settings to disk.",
      "turboism.host.unsafe": "Uses low-level native or dynamic host capabilities.",
    },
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
    changelogFieldLabel: "Release changelog (Markdown, optional)",
    changelogFieldHint:
      "Optional · max 64 KiB. Leave blank to auto-extract CHANGELOG.md from your package or use GitHub Release notes.",
    changelogPlaceholder: "### What's Changed\n- Added ...\n- Fixed ...",
    changelogEditTab: "Edit",
    changelogPreviewTab: "Preview",
    changelogEmptyPreview: "No changelog content entered yet.",
    changelogPrefilledNotice: "Auto-prefilled from the selected GitHub Release notes.",
    changelogPreviewLabel: "Server-sanitized changelog preview",
    noChangelogAvailable: "No changelog provided for this release.",
    acknowledgementTitle: "Publisher declaration",
    acknowledgementText:
      "I confirm that I hold lawful publishing authority for this repository, understand that Turboism provides no guarantee regarding the security or issues of third-party plugins, and commit not to replace the published .jar or .zip asset.",
    acknowledgementDirectUploadText:
      "I confirm that I hold lawful distribution rights for this plugin package, understand that Turboism provides no guarantee regarding the security or issues of third-party plugins, and authorize automated hosting and publication.",
    submitPrButton: "Publish plugin automatically",
    submittingPr: "Staging package & auto-merging via App Bot...",
    submitManualReviewButton: "Submit for manual security review",
    submittingManualReviewPr: "Staging package & submitting for manual security review...",
    preflightManualReviewBannerTitle: "Manual security review required on submission",
    preflightManualReviewBannerBody:
      "This package triggers the security gate below. Submitting will open a pull request for maintainer review instead of auto-merging.",
    submitSuccessTitle: "Plugin auto-merged & queued for publication",
    submitManualReviewTitle: "Pull request created — awaiting manual security review",
    submitManualReviewBody:
      "Automatic merge was skipped by the security gate. Maintainers will review the items below before deciding whether to merge.",
    submitManualReviewNextStepsHint:
      "Review the reasons listed below and track progress on the GitHub pull request.",
    manualReviewReasonsTitle: "Reasons manual security review is required",
    manualReviewReasonLabels: {
      missing_security_audit: "Static security audit report is missing",
      high_risk_level: "Static audit reported high risk level",
      undeclared_capabilities: "Undeclared sensitive capabilities detected",
      native_extension_binaries: "Package contains native extension binaries",
      skipped_python_audit: "Python static AST audit was skipped",
    },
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
  zh: {
    pageTitle: "提交第三方插件",
    pageSubtitle:
      "直接拖入包含插件清单的 .jar / .zip / 文件夹（或从 GitHub Release 导入），通过清单预检后将由 App 机器人自动合入并签名发布。",
    step1Label: "第一步 · 直接上传插件包或选择 Release",
    step2Label: "第二步 · 预检报告与自动发布",
    modeSwitchLabel: "选择提交方式",
    modeDirectUploadTitle: "直接上传插件包（.jar / .zip / 文件夹）",
    modeDirectUploadSubtitle: "无需自己建 GitHub 仓库或打 Release 标签，拖入本地构建包即可一键提交",
    modeDirectUploadBadge: "零 Git 门槛",
    modeGitHubReleaseTitle: "从 GitHub Release 导入",
    modeGitHubReleaseSubtitle: "关联您公开 GitHub 仓库中已发布的 Release 标签与 .jar 或 .zip 资产",
    modeGitHubRequiresAuth: "需使用 GitHub 登录后才能导入",
    directDropzoneTitle: "将 .jar、.zip 压缩包或打包好的插件文件夹拖拽到此处",
    directDropzoneHint:
      "原始分片上传最大 128 MiB；规范化目录产物 Java .jar 最大 32 MiB 压缩（128 MiB 解压），Python .zip 最大 32 MiB 压缩（128 MiB 解压、2,048 个条目）（Beta >= 0.70.19-beta.1 桌面端校验器已支持 32 MiB；仅需兼容 Stable <= 0.70.16 时建议控制在 16 MiB 以内）",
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
    authorOverrideHint:
      "目录卡片、插件详情页与发布者主页的公开署名由账号作者信息统一控制；plugin.json 中的 author 仅作为清单记录与发布者主页的历史署名来源。",
    homepageUrlHint:
      "支持任意公开 HTTPS 网址；未建 GitHub 仓库直接上传时可用于展示您的作品主页或发布帖。",
    loginRequiredTitle: "请先登录后提交",
    loginRequiredIntro:
      "Turboism 插件目录是面向社区的精选插件目录。使用任意已启用的账号登录核验身份后，无需掌握 Git 命令行，直接上传 .jar / .zip / 文件夹即可由 App 机器人自动校验、合入并发布。",
    eligibilityTitle: "目录准入要求",
    eligibilityItems: [
      "支持「直接上传本地 .jar / .zip / 文件夹」或「从公开 GitHub Release 导入」两种方式。",
      "构建产物（规范化后 Java .jar <= 32 MiB 压缩 / 128 MiB 解压，Python .zip <= 32 MiB 压缩 / 128 MiB 解压 / 2,048 个条目；Beta >= 0.70.19-beta.1 桌面端校验器支持 32 MiB，仅兼容 Stable <= 0.70.16 时建议 <= 16 MiB）须内含合法的 META-INF/turboism/plugin.json 或 plugin.json 描述文件与明确许可证。",
      "反向域名 plugin.id 不得占用 dev.turboism.* 等保留命名空间，自定义昵称不得冒充官方标识。",
    ],
    minimalPermissionsTitle: "最小权限说明",
    minimalPermissionsBody:
      "登录仅请求基础公开身份信息用于核验发布者账号，绝不申请仓库写入权限；托管 Release 归档、自动校验与合入发布均由目录 App 机器人代劳。",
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
      '若您属于组织私有成员或协作者，请在仓库默认分支提交 .github/turboism-publishers.json，例如 { "publishers": ["your-github-login"], "trustedWorkflows": [".github/workflows/turboism-release.yml"] }。配置 trustedWorkflows 还可启用 GitHub Actions OIDC 自动发版。',
    existingPluginNotice:
      "检测到已收录插件（{pluginId}，slug: {slug}），本次提交将作为更高版本更新审核。",
    existingPluginOidcHint: "希望后续发布 GitHub Release 时自动同步版本？",
    existingPluginOidcLink: "前往发布者控制台生成 OIDC 配置模板",
    noEligibleReleases: "未找到包含符合体积限制的 .jar 或 .zip 资产的非草稿 GitHub Release。",
    selectReleaseLabel: "目标 Release Tag",
    selectAssetLabel: "构建产物 (.jar / .zip)",
    optionalFieldsTitle: "目录路由与展示信息配置",
    optionalFieldsConfiguredBadge: "已配置 {count} 项",
    optionalFieldsCollapsedHint:
      "若插件清单元数据已完整，可直接运行预检；仅在需要覆写路由 Slug、作者、媒体或更新日志时展开。",
    expandOptionalFieldsButton: "展开配置",
    collapseOptionalFieldsButton: "收起配置",
    slugOverrideLabel: "目录路由 Slug（可选）",
    slugOverridePlaceholder: "例如：my-plugin",
    slugExistingLockedHint: "当前将沿用已收录插件的路由 Slug（{slug}）。",
    slugCollisionRecoveryTitle: "更换目录路由 Slug 后重试",
    slugCollisionRetryButton: "重新验证并提交",
    slugCollisionRetrying: "正在重新验证并提交...",
    categoryFromManifestOption: "保持 plugin.json 中的分类",
    slugOverrideHint: "小写 kebab-case；留空则根据插件 ID 或仓库名自动推导。",
    supportUrlHint: "支持任意公开 HTTPS 链接（如问答贴、社区主页、反馈表单或 Issues）。",
    summaryOverridePlaceholder: "这是我的第一个插件, 提供了Hello World功能",
    runPreflightButton: "运行在线预检",
    runningPreflight: "正在标准化包结构并执行契约与字节码审计...",
    packingDirectoryProgress: "正在本地过滤无关文件并打包文件夹...",
    uploadingChunksProgress: "正在分片上传大体积插件包（第 {current}/{total} 片）...",
    verifyingChunksProgress: "正在服务端重组分片并执行字节码安全预检...",
    uploadProgressLabel: "上传与预检进度",
    uploadProgressChunksCount: "已完成 {completed} / {total} 片",
    uploadProgressBytesCount: "{uploaded} / {total}",
    uploadProgressResumedNotice: "已续传复用此前完成的 {count} 个分片",
    uploadProgressRetryingNotice: "正在自动重试第 {chunk} 片（第 {attempt}/{max} 次）...",
    cancelUploadButton: "取消上传",
    uploadCancelledNotice:
      "已取消本次上传。已完成的分片回执仍保留在当前会话中，再次提交同一插件包时将自动续传。",
    draftRestoredNotice: "已自动恢复本地保存的元数据覆写草稿。",
    clearDraftButton: "清除草稿",
    draftClearedNotice: "已清除本地保存的草稿。",
    preflightIssuesTitle: "预检未通过",
    preflightCategoryLabels: {
      overrides: "可选覆写字段校验",
      descriptor: "插件清单契约校验",
      packaging: "插件包与压缩格式校验",
    },
    preflightLocateFieldButton: "定位字段",
    preflightManifestExampleTitle: "标准清单修复示例（{file}）",
    preflightManifestExampleHint:
      "请检查插件包内的 {file} 是否符合规范对象格式（authors 为对象数组，permissions 各项包含 id 与 reason）。",
    preflightPackagingHint:
      "请确认上传的是已编译的 .jar、标准 Python .zip 或插件目录，修复打包结构后重新运行预检。",
    copySnippetButton: "复制 JSON",
    copiedSnippetStatus: "已复制 JSON 示例到剪贴板",
    backToStep1: "返回上一步",
    l1ContractTitle: "插件包与归属确认",
    firstClaimBadge: "首次认领插件",
    updateReleaseBadge: "已认领插件新版本",
    slugLabel: "路由 Slug",
    versionLabel: "版本 / 通道",
    publicAuthorLabel: "公开展示作者昵称",
    projectUrlLabel: "项目主页 URL",
    sourceRevisionLabel: "源码 / 托管锚点 SHA",
    artifactSizeLabel: "包体积 / SHA-256",
    pythonAuditNotice:
      "Python 插件包会执行静态安全检查（单 .py 文件 2 MiB、Python 源码总计 16 MiB、最多 512 个文件、语法深度 128），核对检测到的敏感调用与已声明权限。",
    l2AuditTitle: "Java 安全与权限静态检查",
    l2PythonAuditTitle: "Python 安全与权限静态检查",
    scannedClassesLabel: "已扫描 .class 数量",
    scannedPythonFilesLabel: "已扫描 .py 文件数",
    vendoredPythonFilesLabel: "已跳过第三方依赖文件数",
    nativeExtensionFilesLabel: "原生二进制扩展",
    nativeExtensionFilesWarningTitle: "检测到原生二进制扩展文件",
    nativeExtensionFilesReviewHint:
      "当前插件包内包含原生编译二进制文件（.so/.pyd/.dll/.dylib）。提交后将跳过自动合并，并进入维护者人工安全审查队列。",
    riskLevelLabel: "风险等级",
    riskLevelLabels: {
      none: "无 (None)",
      low: "低 (Low)",
      medium: "中 (Medium)",
      high: "高 (High)",
    },
    undeclaredCapabilitiesWarning: "检测到未声明的敏感能力调用：",
    undeclaredCapabilitiesReviewHint:
      "若在未声明这些能力的情况下继续提交，本次发布将跳过自动合并并进入维护者人工安全审核队列。建议先在插件清单中补全对应权限后重新上传。",
    undeclaredCapabilitiesRequiredPermissionsLabel: "需补充的权限 ID",
    undeclaredCapabilitiesManifestHint:
      "请在插件包的 {file} 中补充以下规范对象格式的 permissions 声明：",
    undeclaredCapabilitiesSnippetTitle: "{file} 权限声明示例",
    capabilityCategoryLabels: {
      process_execution: "外部进程执行",
      network_io: "网络通信",
      filesystem_io: "本地文件读写",
      native_or_unsafe: "原生扩展 / Unsafe 低层调用",
      dynamic_loading_or_reflection: "动态加载 / 反射调用",
    },
    capabilityCategoryHints: {
      process_execution: "检测到启动外部命令或子进程的调用。",
      network_io: "检测到发起网络请求或 Socket 连接的调用。",
      filesystem_io: "检测到读取或写入本地文件的操作。",
      native_or_unsafe: "检测到加载原生库、JNI/ctypes 或 Unsafe 低层调用。",
      dynamic_loading_or_reflection: "检测到动态加载代码、类加载器或反射调用。",
    },
    capabilityPermissionReasons: {
      "turboism.process.run": "用于执行插件功能所需的外部辅助命令。",
      "turboism.network.fetch": "用于访问插件功能所需的远程接口或资源。",
      "turboism.file.read": "用于读取用户指定的项目或配置文件。",
      "turboism.file.write": "用于将插件输出或配置写入本地磁盘。",
      "turboism.host.unsafe": "用于调用底层原生扩展或动态宿主能力。",
    },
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
    changelogFieldLabel: "版本更新日志 (Markdown，可选)",
    changelogFieldHint:
      "可选 · 上限 64 KiB。留空时将自动提取插件包中的 CHANGELOG.md 或 GitHub Release 说明。",
    changelogPlaceholder: "### 更新内容\n- 新增...\n- 修复...",
    changelogEditTab: "编辑",
    changelogPreviewTab: "预览",
    changelogEmptyPreview: "尚未填写更新日志内容。",
    changelogPrefilledNotice: "已从所选 GitHub Release 说明自动预填。",
    changelogPreviewLabel: "服务端安全渲染更新日志预览",
    noChangelogAvailable: "该版本未提供更新日志。",
    acknowledgementTitle: "发布者声明与确认",
    acknowledgementText:
      "本人确认拥有该插件的合法发布权，知悉第三方插件由机器人自动合入发布（Turboism 不保证插件的安全性及任何潜在问题），并承诺不替换已发布 Release 中的同名 .jar 或 .zip 资产。",
    acknowledgementDirectUploadText:
      "本人确认拥有所上传插件包的合法分发权，知悉第三方插件由机器人自动合入发布（Turboism 不保证插件的安全性及任何潜在问题），并授权通过插件目录仓库进行不可变 Release 托管分发。",
    submitPrButton: "确认并自动合入发布",
    submittingPr: "正在托管插件包并由 App Bot 自动合入发布...",
    submitManualReviewButton: "提交并等待人工安全审查",
    submittingManualReviewPr: "正在托管插件包并提交人工安全审查 PR...",
    preflightManualReviewBannerTitle: "提交后将进入人工安全审查",
    preflightManualReviewBannerBody:
      "当前插件包触发了以下安全门禁策略。继续提交将创建 Pull Request 并等待维护者人工安全复核，不会自动合入发布。",
    submitSuccessTitle: "已由 App Bot 自动合入并触发签名发布",
    submitManualReviewTitle: "PR 已创建，等待人工安全审查",
    submitManualReviewBody:
      "由于触发安全门禁策略，本次提交已跳过自动合并并附加安全审查标签，等待维护者人工复核后决定是否合入。",
    submitManualReviewNextStepsHint:
      "请查看下方人工审核原因清单，并前往 GitHub Pull Request 跟踪后续审查进度。",
    manualReviewReasonsTitle: "触发人工安全审查的原因",
    manualReviewReasonLabels: {
      missing_security_audit: "缺少静态安全审计报告",
      high_risk_level: "静态安全审计风险等级为高风险（high）",
      undeclared_capabilities: "检测到未在清单中声明的敏感能力调用",
      native_extension_binaries: "插件包内包含原生二进制扩展文件",
      skipped_python_audit: "Python 静态 AST 审计被跳过",
    },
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
  ja: {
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
      "生の分割アップロードは最大 128 MiB です。正規化済みディレクトリ成果物は Java .jar 最大 32 MiB 圧縮（展開後 128 MiB）、Python .zip 最大 32 MiB 圧縮（展開後 128 MiB、2,048 エントリ）です（Beta 0.70.19-beta.1 以降のデスクトップ検証器は 32 MiB に対応；Stable 0.70.16 以下との互換性が必要な場合のみ 16 MiB 以下を推奨）",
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
    authorOverrideHint:
      "ディレクトリカード・詳細ページ・公開者ページの公開作者名はアカウントの作者情報で統一管理されます。plugin.json の author はマニフェスト記録および公開者ページの過去名義として保持されます。",
    homepageUrlHint:
      "任意の公開 HTTPS URL を指定できます。GitHub リポジトリを使わない直接アップロード時に便利です。",
    loginRequiredTitle: "続行するにはサインインしてください",
    loginRequiredIntro:
      "対応するアカウントでサインインして本人確認を行えば、Git の知識がなくても .jar / .zip / フォルダを直接アップロードし、App Bot による自動検証・マージで公開できます。",
    eligibilityTitle: "掲載要件",
    eligibilityItems: [
      "直接パッケージアップロード（.jar / .zip / フォルダ）または公開 GitHub リリースのいずれかで提出できます。",
      "パッケージ（正規化後 Java .jar 圧縮 32 MiB 以下・展開後 128 MiB 以下、Python .zip 圧縮 32 MiB 以下・展開後 128 MiB 以下・2,048 エントリ以下；Beta 0.70.19-beta.1 以降のデスクトップ検証器は 32 MiB に対応、Stable 0.70.16 以下向けのみ 16 MiB 以下推奨）に有効な META-INF/turboism/plugin.json または plugin.json 記述ファイルと明確なライセンスが含まれていること。",
      "逆ドメイン ID が dev.turboism.* 等の予約領域と重複せず、表示名が公式ブランドを詐称していないこと。",
    ],
    minimalPermissionsTitle: "最小権限ポリシー",
    minimalPermissionsBody:
      "サインインでは公開者アカウントの確認に必要な基本プロフィール情報のみを取得し、リポジトリへの書き込み権限は要求しません。リリースのホスティング、自動検証、マージ公開はディレクトリ App Bot が代行します。",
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
      '組織メンバーシップが非公開の場合や共同メンテナーの場合は、デフォルトブランチに .github/turboism-publishers.json を { "publishers": ["your-github-login"], "trustedWorkflows": [".github/workflows/turboism-release.yml"] } 形式で配置してください。trustedWorkflows を併記すると GitHub Actions OIDC 自動リリースも有効化できます。',
    existingPluginNotice:
      "既存の掲載プラグイン（{pluginId}、slug: {slug}）を検出しました。より新しいバージョンの提出として扱われます。",
    existingPluginOidcHint: "今後の GitHub Release を自動で公開したい場合は、",
    existingPluginOidcLink: "パブリッシャーコンソールで OIDC 設定テンプレートを生成",
    noEligibleReleases:
      "サイズ上限内の .jar または .zip アセットを含む非ドラフトリリースが見つかりませんでした。",
    selectReleaseLabel: "対象リリースタグ",
    selectAssetLabel: "リリースアセット (.jar / .zip)",
    optionalFieldsTitle: "ディレクトリスラッグ・表示情報の設定",
    optionalFieldsConfiguredBadge: "{count} 件設定済み",
    optionalFieldsCollapsedHint:
      "マニフェストのメタデータが揃っていればこのまま事前検査を実行できます。スラッグ・作者名・メディア・変更履歴を上書きする場合のみ展開してください。",
    expandOptionalFieldsButton: "オプションを展開",
    collapseOptionalFieldsButton: "オプションを折りたたむ",
    slugOverrideLabel: "ディレクトリスラッグ（任意）",
    slugOverridePlaceholder: "例: my-plugin",
    slugExistingLockedHint: "既存の掲載プラグインのスラッグ（{slug}）を使用します。",
    slugCollisionRecoveryTitle: "別のディレクトリスラッグを指定して再試行",
    slugCollisionRetryButton: "再検証して公開",
    slugCollisionRetrying: "再検証して公開中...",
    categoryFromManifestOption: "plugin.json の分類を使用",
    slugOverrideHint:
      "小文字の kebab-case。空欄の場合はプラグイン ID またはリポジトリ名から自動生成されます。",
    supportUrlHint:
      "公開 HTTPS URL のみ有効です（フィードバックフォーム、コミュニティ、Issues など）。",
    summaryOverridePlaceholder: "これは私の最初のプラグインで、Hello World 機能を提供します。",
    runPreflightButton: "オンライン事前検査を実行",
    runningPreflight: "パッケージを正規化して静的解析を実行中...",
    packingDirectoryProgress: "ローカルでフォルダをクリーンなアーカイブに圧縮中...",
    uploadingChunksProgress: "大容量パッケージを分割アップロード中 ({current}/{total})...",
    verifyingChunksProgress: "チャンクを再結合してバイトコード事前検査を実行中...",
    uploadProgressLabel: "アップロードと事前検査の進捗",
    uploadProgressChunksCount: "{completed} / {total} チャンク完了",
    uploadProgressBytesCount: "{uploaded} / {total}",
    uploadProgressResumedNotice: "以前アップロード済みの {count} チャンクを再利用しました",
    uploadProgressRetryingNotice: "チャンク {chunk} を再試行中 ({attempt}/{max})...",
    cancelUploadButton: "アップロードをキャンセル",
    uploadCancelledNotice:
      "アップロードをキャンセルしました。完了済みチャンクはこのセッションに保持されるため、同じパッケージで再試行すると途中から再開できます。",
    draftRestoredNotice: "このブラウザに保存されていたメタデータの下書きを復元しました。",
    clearDraftButton: "下書きをクリア",
    draftClearedNotice: "保存されていた下書きをクリアしました。",
    preflightIssuesTitle: "事前検査で問題が検出されました",
    preflightCategoryLabels: {
      overrides: "任意上書きフィールドのエラー",
      descriptor: "プラグインマニフェスト契約エラー",
      packaging: "パッケージ・アーカイブ形式エラー",
    },
    preflightLocateFieldButton: "入力欄へ移動",
    preflightManifestExampleTitle: "最小限の有効マニフェスト例（{file}）",
    preflightManifestExampleHint:
      "パッケージ内の {file} が標準オブジェクト形式（authors 配列および id・reason を含む permissions）を満たしているか確認してください。",
    preflightPackagingHint:
      "ビルド済み .jar、標準 Python .zip、またはプラグインフォルダが正しく構成されているか確認し、再度事前検査を実行してください。",
    copySnippetButton: "JSON をコピー",
    copiedSnippetStatus: "JSON サンプルをクリップボードにコピーしました",
    backToStep1: "ステップ 1 に戻る",
    l1ContractTitle: "パッケージ・所有権確認",
    firstClaimBadge: "初回プラグイン登録",
    updateReleaseBadge: "登録済みプラグインの新バージョン",
    slugLabel: "スラッグ",
    versionLabel: "バージョン / チャンネル",
    publicAuthorLabel: "公開表示作成者名",
    projectUrlLabel: "プロジェクト / ホームページ URL",
    sourceRevisionLabel: "ソース / ステージング SHA",
    artifactSizeLabel: "パッケージサイズ / SHA-256",
    pythonAuditNotice:
      "Python パッケージは自動静的セキュリティチェック（1 .py ファイル 2 MiB、Python ソース合計 16 MiB、最大 512 ファイル、構文深度 128）の対象となり、検出された機密呼び出しと宣言済み権限が照合されます。",
    l2AuditTitle: "Java セキュリティ・権限静的チェック",
    l2PythonAuditTitle: "Python セキュリティ・権限静的チェック",
    scannedClassesLabel: "検査済み .class 数",
    scannedPythonFilesLabel: "検査済み .py ファイル数",
    vendoredPythonFilesLabel: "スキップ済み依存ファイル数",
    nativeExtensionFilesLabel: "ネイティブ拡張バイナリ",
    nativeExtensionFilesWarningTitle: "ネイティブ拡張バイナリが検出されました",
    nativeExtensionFilesReviewHint:
      "このアーカイブにはコンパイル済みネイティブバイナリ（.so/.pyd/.dll/.dylib）が含まれています。提出時は自動マージがスキップされ、メンテナーによる手動セキュリティレビュー対象となります。",
    riskLevelLabel: "リスクレベル",
    riskLevelLabels: {
      none: "なし (None)",
      low: "低 (Low)",
      medium: "中 (Medium)",
      high: "高 (High)",
    },
    undeclaredCapabilitiesWarning: "未宣言の機密 API 呼び出しが検出されました：",
    undeclaredCapabilitiesReviewHint:
      "未宣言の機密機能が残ったまま提出すると、自動マージがスキップされメンテナーによる手動セキュリティレビュー待ちになります。自動マージを有効にするには、マニフェストに以下の権限を追記して再アップロードしてください。",
    undeclaredCapabilitiesRequiredPermissionsLabel: "追加が必要な権限 ID",
    undeclaredCapabilitiesManifestHint:
      "パッケージ内の {file} に以下の標準オブジェクト形式で permissions を追記してください。",
    undeclaredCapabilitiesSnippetTitle: "{file} 権限宣言サンプル",
    capabilityCategoryLabels: {
      process_execution: "外部プロセス実行",
      network_io: "ネットワーク通信",
      filesystem_io: "ファイルシステム操作",
      native_or_unsafe: "ネイティブ / Unsafe 低レベル呼び出し",
      dynamic_loading_or_reflection: "動的ロード / リフレクション",
    },
    capabilityCategoryHints: {
      process_execution: "外部コマンドやサブプロセスを起動する呼び出しが検出されました。",
      network_io: "HTTP リクエストやソケット通信などのネットワーク呼び出しが検出されました。",
      filesystem_io: "ローカルファイルの読み取りまたは書き込み操作が検出されました。",
      native_or_unsafe:
        "ネイティブライブラリのロード、JNI/ctypes、または Unsafe 呼び出しが検出されました。",
      dynamic_loading_or_reflection:
        "動的コードロード、クラスローダー、またはリフレクション呼び出しが検出されました。",
    },
    capabilityPermissionReasons: {
      "turboism.process.run": "プラグイン機能に必要な外部補助コマンドを実行します。",
      "turboism.network.fetch": "プラグイン機能に必要なリモート API やリソースを取得します。",
      "turboism.file.read": "ユーザーが指定したプロジェクトまたは設定ファイルを読み込みます。",
      "turboism.file.write": "生成結果やプラグイン設定をローカルディスクへ保存します。",
      "turboism.host.unsafe": "ネイティブ拡張や動的なホスト機能を使用します。",
    },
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
    changelogFieldLabel: "リリース変更履歴 (Markdown、任意)",
    changelogFieldHint:
      "任意・最大 64 KiB。空欄の場合はパッケージ内の CHANGELOG.md または GitHub リリースノートが自動使用されます。",
    changelogPlaceholder: "### 変更点\n- 追加...\n- 修正...",
    changelogEditTab: "編集",
    changelogPreviewTab: "プレビュー",
    changelogEmptyPreview: "変更履歴はまだ入力されていません。",
    changelogPrefilledNotice: "選択した GitHub リリースノートから自動入力されました。",
    changelogPreviewLabel: "サーバー無害化済み変更履歴プレビュー",
    noChangelogAvailable: "このリリースには変更履歴が含まれていません。",
    acknowledgementTitle: "提出者の同意事項",
    acknowledgementText:
      "私はこのプラグインの正当な公開権限を保持していること、Turboism がサードパーティ製プラグインの安全性や不具合を保証しないことを理解し、公開済み .jar または .zip アセットを差し替えないことを約束します。",
    acknowledgementDirectUploadText:
      "私はアップロードしたプラグインパッケージの正当な配布権限を保持していること、Turboism がサードパーティ製プラグインの安全性や不具合を保証しないことを理解し、自動ホスティングおよび公開に同意します。",
    submitPrButton: "自動マージして公開する",
    submittingPr: "パッケージをステージングし App Bot で自動マージ中...",
    submitManualReviewButton: "手動セキュリティレビュー向けに提出",
    submittingManualReviewPr: "パッケージをステージングし手動セキュリティレビュー用 PR を作成中...",
    preflightManualReviewBannerTitle: "提出後は手動セキュリティレビュー対象になります",
    preflightManualReviewBannerBody:
      "このパッケージは以下のセキュリティゲート条件に該当します。このまま提出すると自動マージはスキップされ、メンテナーによる手動セキュリティレビュー用の Pull Request が作成されます。",
    submitSuccessTitle: "App Bot による自動マージと公開が開始されました",
    submitManualReviewTitle: "PR を作成しました — 手動セキュリティレビュー待ち",
    submitManualReviewBody:
      "セキュリティゲートにより自動マージがスキップされました。メンテナーが以下の項目を確認したうえでマージ可否を判断します。",
    submitManualReviewNextStepsHint:
      "以下のレビュー理由一覧と GitHub Pull Request で審査状況を確認できます。",
    manualReviewReasonsTitle: "手動セキュリティレビューが必要な理由",
    manualReviewReasonLabels: {
      missing_security_audit: "静的セキュリティ監査レポートが不足しています",
      high_risk_level: "静的監査のリスクレベルが高（high）と判定されました",
      undeclared_capabilities: "未宣言の機密機能呼び出しが検出されました",
      native_extension_binaries: "ネイティブ拡張バイナリファイルが含まれています",
      skipped_python_audit: "Python 静的 AST 監査がスキップされました",
    },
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
};

/** Returns localized copy for the /submit wizard in the active language. */
export function getSubmitWizardCopy(language: Language): SubmitWizardCopy {
  return submitWizardCopy[language];
}
