import type { Language } from "@/components/language-provider";

export type MetadataEditorCopy = {
  requiredIndicator: string;
  publicAuthorLabel: string;
  publicAuthorManagedHint: string;
  editAuthorProfileButton: string;
  categoryLabel: string;
  categoryPlaceholder: string;
  tagsLabel: string;
  tagsPlaceholder: string;
  homepageUrlLabel: string;
  homepageUrlPlaceholder: string;
  supportUrlLabel: string;
  supportUrlPlaceholder: string;
  summariesLabel: string;
  summaryLocaleLabels: Record<"en" | "zh" | "ja" | "ko", string>;
  summaryLocalePlaceholders: Record<"en" | "zh" | "ja" | "ko", string>;
  discardConfirmPrompt: string;
  discardConfirmKeepEditingButton: string;
  discardConfirmDiscardButton: string;
  errors: {
    author_required: string;
    author_too_long: string;
    author_invalid_chars: string;
    author_reserved_brand: string;
    url_required: string;
    invalid_https_url: string;
    invalid_category: string;
    invalid_tags_type: string;
    tags_too_many: string;
    invalid_tag_format: string;
    summary_en_required: string;
    summary_too_long: string;
    unsupported_summary_locale: string;
    invalid_summary_type: string;
    no_editable_fields: string;
    generic: string;
  };
};

export type DashboardCopy = {
  pageTitle: string;
  pageSubtitle: string;
  loginRequiredTitle: string;
  loginRequiredBody: string;
  loadingDashboard: string;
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
  metricsSummaryHeading: string;
  summaryTotalDownloadsLabel: string;
  summaryTotalLikesLabel: string;
  summaryAverageRatingLabel: string;
  summaryReviewsCountSuffix: string;
  summaryUnrepliedReviewsLabel: string;
  metricDownloadsLabel: string;
  metricLikesLabel: string;
  metricRatingLabel: string;
  metricNoRatingYet: string;
  metricUnavailablePlaceholder: string;
  unrepliedReviewsBadge: string;
  unrepliedReviewsJumpTitle: string;
  viewReviewsJumpTitle: string;
  unrepliedFilterHint: string;
  unrepliedFilterActiveLabel: string;
  unrepliedFilterClearButton: string;
  unrepliedFilterEmptyNotice: string;
  summaryHiddenUnrepliedHint: string;
  hiddenPluginUnrepliedHint: string;
  statsDegradedAllNotice: string;
  statsDegradedMetricsNotice: string;
  statsDegradedReviewsNotice: string;
  metadataEditor: MetadataEditorCopy;
};

const dashboardCopy: Record<Language, DashboardCopy> = {
  ko: {
    pageTitle: "게시자 콘솔",
    pageSubtitle: "제출 기록을 확인하고 내 게시자 계정에 귀속된 서드파티 플러그인을 관리합니다.",
    loginRequiredTitle: "게시자 콘솔을 보려면 로그인하세요",
    loginRequiredBody:
      "지원하는 계정으로 로그인하면 제출 및 자동 게시 상태를 확인하고 소유가 확인된 플러그인의 새 버전을 제출할 수 있습니다.",
    loadingDashboard: "제출 내역 및 소유 플러그인을 불러오는 중...",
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
    metricsSummaryHeading: "플러그인 운영 요약",
    summaryTotalDownloadsLabel: "총 다운로드",
    summaryTotalLikesLabel: "총 좋아요",
    summaryAverageRatingLabel: "평균 평점",
    summaryReviewsCountSuffix: "리뷰 {count}개",
    summaryUnrepliedReviewsLabel: "미답변 리뷰",
    metricDownloadsLabel: "다운로드",
    metricLikesLabel: "좋아요",
    metricRatingLabel: "평점",
    metricNoRatingYet: "평점 없음",
    metricUnavailablePlaceholder: "확인 불가",
    unrepliedReviewsBadge: "미답변 {count}건",
    unrepliedReviewsJumpTitle: "{name}의 미답변 리뷰 {count}건 확인 및 답변하기",
    viewReviewsJumpTitle: "{name} 리뷰 보기",
    unrepliedFilterHint: "클릭하여 미답변 리뷰가 있는 플러그인만 보기",
    unrepliedFilterActiveLabel: "미답변 리뷰가 있는 플러그인만 표시 중",
    unrepliedFilterClearButton: "필터 해제",
    unrepliedFilterEmptyNotice: "공개 플러그인 중 미답변 리뷰가 있는 항목이 없습니다.",
    summaryHiddenUnrepliedHint: "숨김 플러그인에 미답변 {count}건 포함",
    hiddenPluginUnrepliedHint:
      "숨김 상태의 플러그인입니다. 다시 표시하면 공개 리뷰 페이지에서 답변할 수 있습니다.",
    statsDegradedAllNotice:
      "다운로드·평점 및 리뷰 통계 서비스를 일시적으로 불러올 수 없습니다. 일부 지표가 제한되지만 플러그인 관리는 정상적으로 이용할 수 있습니다.",
    statsDegradedMetricsNotice:
      "다운로드·좋아요·평점 통계 서비스를 일시적으로 불러올 수 없습니다. 플러그인 관리 기능은 정상적으로 이용할 수 있습니다.",
    statsDegradedReviewsNotice:
      "미답변 리뷰 집계 서비스를 일시적으로 불러올 수 없습니다. 플러그인 관리 기능은 정상적으로 이용할 수 있습니다.",
    metadataEditor: {
      requiredIndicator: "필수",
      publicAuthorLabel: "공개 작성자 표시 이름",
      publicAuthorManagedHint:
        "계정 작성자 정보에서 일괄 관리되며 이 계정의 모든 플러그인에 적용됩니다.",
      editAuthorProfileButton: "작성자 정보 편집",
      categoryLabel: "플러그인 카테고리",
      categoryPlaceholder: "카테고리를 선택하세요",
      tagsLabel: "태그 (선택, 쉼표로 구분)",
      tagsPlaceholder: "예: rigging, symmetry, helper (최대 12개)",
      homepageUrlLabel: "프로젝트 / 홈페이지 URL",
      homepageUrlPlaceholder: "https://example.com 또는 GitHub 저장소 URL",
      supportUrlLabel: "지원 / 피드백 URL",
      supportUrlPlaceholder: "https://example.com/support 또는 GitHub Issues URL",
      summariesLabel: "언어별 한 줄 요약",
      summaryLocaleLabels: { en: "영어", zh: "중국어", ja: "일본어", ko: "한국어" },
      summaryLocalePlaceholders: {
        en: "영어로 플러그인의 핵심 기능을 한 문장으로 설명해 주세요.",
        zh: "중국어 요약 (선택)",
        ja: "일본어 요약 (선택)",
        ko: "한국어 요약 (선택)",
      },
      discardConfirmPrompt: "저장하지 않은 변경 사항이 있습니다. 변경 내용을 버릴까요?",
      discardConfirmKeepEditingButton: "계속 편집",
      discardConfirmDiscardButton: "변경 사항 버리기",
      errors: {
        author_required: "표시 작성자 이름을 입력해 주세요.",
        author_too_long: "작성자 이름은 최대 {max}자까지 입력할 수 있습니다.",
        author_invalid_chars: "작성자 이름에 제어 문자나 양방향 제어 문자를 포함할 수 없습니다.",
        author_reserved_brand: "작성자 이름에는 공식 브랜드나 예약된 명칭을 사용할 수 없습니다.",
        url_required: "공개 HTTPS URL을 입력해 주세요.",
        invalid_https_url:
          "인증 정보나 로컬 주소(localhost)가 포함되지 않은 유효한 공개 HTTPS URL을 입력해 주세요.",
        invalid_category: "목록에서 공식 카테고리를 선택해 주세요.",
        invalid_tags_type: "태그는 쉼표로 구분된 소문자 kebab-case 형식으로 입력해 주세요.",
        tags_too_many: "태그는 최대 {max}개까지 입력할 수 있습니다.",
        invalid_tag_format:
          '"{tag}" 태그는 {min}~{max}자의 영문 소문자, 숫자, 하이픈(-)으로 구성된 kebab-case여야 합니다.',
        summary_en_required: "영어 요약은 필수 입력 항목입니다.",
        summary_too_long: "요약은 최대 {max}자까지 입력할 수 있습니다.",
        unsupported_summary_locale: "지원하지 않는 요약 언어입니다.",
        invalid_summary_type: "요약 값은 텍스트여야 합니다.",
        no_editable_fields: "수정할 항목을 하나 이상 입력해 주세요.",
        generic: "입력 값을 다시 확인해 주세요.",
      },
    },
  },
  en: {
    pageTitle: "Publisher Console",
    pageSubtitle:
      "Track your submission records and manage third-party plugins claimed by your publisher account.",
    loginRequiredTitle: "Sign in to view your publisher console",
    loginRequiredBody:
      "Sign in with a supported account to inspect your submission status and publish new releases for plugins claimed under your account.",
    loadingDashboard: "Loading your submissions and claimed plugins...",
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
    noClaimedPlugins: "No directory plugins are currently claimed by your account.",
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
    metricsSummaryHeading: "Plugin Performance Overview",
    summaryTotalDownloadsLabel: "Total downloads",
    summaryTotalLikesLabel: "Total likes",
    summaryAverageRatingLabel: "Average rating",
    summaryReviewsCountSuffix: "{count} reviews",
    summaryUnrepliedReviewsLabel: "Unreplied reviews",
    metricDownloadsLabel: "Downloads",
    metricLikesLabel: "Likes",
    metricRatingLabel: "Rating",
    metricNoRatingYet: "No ratings yet",
    metricUnavailablePlaceholder: "Unavailable",
    unrepliedReviewsBadge: "{count} unreplied",
    unrepliedReviewsJumpTitle: "View and reply to {count} unreplied reviews for {name}",
    viewReviewsJumpTitle: "View reviews for {name}",
    unrepliedFilterHint: "Click to filter plugins with unreplied reviews",
    unrepliedFilterActiveLabel: "Showing plugins with unreplied reviews",
    unrepliedFilterClearButton: "Clear filter",
    unrepliedFilterEmptyNotice: "No visible plugins currently have unreplied reviews.",
    summaryHiddenUnrepliedHint: "+{count} in hidden plugins",
    hiddenPluginUnrepliedHint:
      "Hidden plugin. Make it visible again to reply on its public reviews page.",
    statsDegradedAllNotice:
      "Metrics and review statistics are temporarily unavailable. Some counts cannot be displayed right now, but plugin management remains available.",
    statsDegradedMetricsNotice:
      "Download, like, and rating metrics are temporarily unavailable. Plugin management remains available.",
    statsDegradedReviewsNotice:
      "Unreplied review statistics are temporarily unavailable. Plugin management remains available.",
    metadataEditor: {
      requiredIndicator: "Required",
      publicAuthorLabel: "Public author attribution",
      publicAuthorManagedHint:
        "Managed centrally from your account author profile and applied across all plugins under your account.",
      editAuthorProfileButton: "Edit author profile",
      categoryLabel: "Plugin category",
      categoryPlaceholder: "Select a category",
      tagsLabel: "Tags (optional, comma-separated)",
      tagsPlaceholder: "e.g. rigging, symmetry, helper (up to 12)",
      homepageUrlLabel: "Project / homepage URL",
      homepageUrlPlaceholder: "https://example.com or GitHub repository URL",
      supportUrlLabel: "Support / feedback URL",
      supportUrlPlaceholder: "https://example.com/support or GitHub Issues URL",
      summariesLabel: "Localized one-sentence summaries",
      summaryLocaleLabels: { en: "English", zh: "Chinese", ja: "Japanese", ko: "Korean" },
      summaryLocalePlaceholders: {
        en: "Describe what your plugin does in one clear sentence.",
        zh: "Optional Chinese summary",
        ja: "Optional Japanese summary",
        ko: "Optional Korean summary",
      },
      discardConfirmPrompt: "You have unsaved changes. Discard them?",
      discardConfirmKeepEditingButton: "Keep editing",
      discardConfirmDiscardButton: "Discard changes",
      errors: {
        author_required: "Enter a display author or studio name.",
        author_too_long: "Author name must be at most {max} characters.",
        author_invalid_chars:
          "Author name cannot contain control or bidirectional override characters.",
        author_reserved_brand: "Author name cannot use reserved official or brand terminology.",
        url_required: "Enter a public HTTPS URL.",
        invalid_https_url:
          "Enter a valid public HTTPS URL without credentials or localhost hostnames.",
        invalid_category: "Select one of the official plugin categories.",
        invalid_tags_type: "Enter tags as comma-separated lowercase kebab-case tokens.",
        tags_too_many: "Enter at most {max} tags.",
        invalid_tag_format:
          'Tag "{tag}" must be {min}–{max} characters in lowercase kebab-case (letters, numbers, and hyphens).',
        summary_en_required: "English summary is required.",
        summary_too_long: "Summary must be at most {max} characters.",
        unsupported_summary_locale: "This summary language is not supported.",
        invalid_summary_type: "Summary must be plain text.",
        no_editable_fields: "Provide at least one editable metadata field.",
        generic: "Please check this field and try again.",
      },
    },
  },
  zh: {
    pageTitle: "发布者控制台",
    pageSubtitle: "查看您发起的插件提交记录，并管理名下已认领上架的第三方插件。",
    loginRequiredTitle: "登录后查看发布者控制台",
    loginRequiredBody:
      "使用已启用的账号登录后，可查看插件提交与自动发布状态，并为名下已认领插件提交新版本。",
    loadingDashboard: "正在加载提交记录与名下插件...",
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
    noClaimedPlugins: "当前账号名下暂无已认领上架的目录插件。",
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
    metricsSummaryHeading: "插件运营概览",
    summaryTotalDownloadsLabel: "总下载量",
    summaryTotalLikesLabel: "总点赞数",
    summaryAverageRatingLabel: "综合评分",
    summaryReviewsCountSuffix: "{count} 条评价",
    summaryUnrepliedReviewsLabel: "待回复评论",
    metricDownloadsLabel: "下载",
    metricLikesLabel: "点赞",
    metricRatingLabel: "评分",
    metricNoRatingYet: "暂无评分",
    metricUnavailablePlaceholder: "暂不可用",
    unrepliedReviewsBadge: "{count} 条待回复",
    unrepliedReviewsJumpTitle: "前往查看并回复 {name} 的 {count} 条待回复评论",
    viewReviewsJumpTitle: "查看 {name} 的用户评价",
    unrepliedFilterHint: "点击筛选有待回复评论的插件",
    unrepliedFilterActiveLabel: "仅展示有待回复评论的插件",
    unrepliedFilterClearButton: "清除筛选",
    unrepliedFilterEmptyNotice: "当前没有存在待回复评论的公开插件。",
    summaryHiddenUnrepliedHint: "另有 {count} 条位于已隐藏插件",
    hiddenPluginUnrepliedHint: "插件已隐藏，恢复公开显示后可前往评价区回复。",
    statsDegradedAllNotice:
      "指标与评论统计服务暂时不可用，部分数据暂无法展示，但您仍可正常管理插件可见性、编辑信息或提交新版本。",
    statsDegradedMetricsNotice: "下载量、点赞数与评分统计服务暂时不可用，但不影响您正常管理插件。",
    statsDegradedReviewsNotice: "待回复评论统计服务暂时不可用，但不影响您正常管理插件。",
    metadataEditor: {
      requiredIndicator: "必填",
      publicAuthorLabel: "公开作者署名",
      publicAuthorManagedHint: "由账号作者信息统一管理，并同步应用于您名下的全部插件。",
      editAuthorProfileButton: "编辑作者信息",
      categoryLabel: "插件分类",
      categoryPlaceholder: "请选择分类",
      tagsLabel: "标签（可选，逗号分隔）",
      tagsPlaceholder: "例如：rigging, symmetry, helper（最多 12 个）",
      homepageUrlLabel: "项目 / 主页 URL",
      homepageUrlPlaceholder: "https://example.com 或 GitHub 仓库链接",
      supportUrlLabel: "支持 / 反馈 URL",
      supportUrlPlaceholder: "https://example.com/support 或 GitHub Issues 链接",
      summariesLabel: "多语言一句话简介",
      summaryLocaleLabels: { en: "英文", zh: "中文", ja: "日文", ko: "韩文" },
      summaryLocalePlaceholders: {
        en: "用一句简明的英文介绍插件的核心功能。",
        zh: "中文简介（可选）",
        ja: "日文简介（可选）",
        ko: "韩文简介（可选）",
      },
      discardConfirmPrompt: "您有尚未保存的更改，确定要放弃吗？",
      discardConfirmKeepEditingButton: "继续编辑",
      discardConfirmDiscardButton: "放弃更改",
      errors: {
        author_required: "请填写展示作者或工作室名称。",
        author_too_long: "作者名称最多不能超过 {max} 个字符。",
        author_invalid_chars: "作者名称不能包含控制字符或双向文本控制符。",
        author_reserved_brand: "作者名称不能包含官方或受保护的品牌保留词。",
        url_required: "请填写公开的 HTTPS 链接。",
        invalid_https_url: "请输入有效的公开 HTTPS 链接，不能包含账号凭据或 localhost 本地地址。",
        invalid_category: "请从官方分类列表中选择一项。",
        invalid_tags_type: "请使用逗号分隔的小写 kebab-case 标签。",
        tags_too_many: "最多只能填写 {max} 个标签。",
        invalid_tag_format:
          "标签“{tag}”须为 {min}–{max} 位小写 kebab-case（仅限小写字母、数字和连字符）。",
        summary_en_required: "英文简介为必填项，不能为空。",
        summary_too_long: "简介长度不能超过 {max} 个字符。",
        unsupported_summary_locale: "不支持该简介语言。",
        invalid_summary_type: "简介内容必须为纯文本。",
        no_editable_fields: "请至少修改一项基本信息。",
        generic: "请检查该项输入后重试。",
      },
    },
  },
  ja: {
    pageTitle: "パブリッシャーコンソール",
    pageSubtitle: "提出履歴を確認し、あなたの公開者アカウントに紐づく掲載プラグインを管理します。",
    loginRequiredTitle: "コンソールを表示するにはサインインしてください",
    loginRequiredBody:
      "対応するアカウントでサインインすると、提出・自動公開の状況確認や所有登録済みプラグインの新バージョン提出を行えます。",
    loadingDashboard: "提出履歴と登録済みプラグインを読み込み中...",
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
    noClaimedPlugins: "このアカウントに紐づく掲載プラグインはまだありません。",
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
    metricsSummaryHeading: "プラグイン実績サマリー",
    summaryTotalDownloadsLabel: "総ダウンロード数",
    summaryTotalLikesLabel: "総いいね数",
    summaryAverageRatingLabel: "平均評価",
    summaryReviewsCountSuffix: "{count} 件のレビュー",
    summaryUnrepliedReviewsLabel: "未返信レビュー",
    metricDownloadsLabel: "ダウンロード",
    metricLikesLabel: "いいね",
    metricRatingLabel: "評価",
    metricNoRatingYet: "評価なし",
    metricUnavailablePlaceholder: "取得不可",
    unrepliedReviewsBadge: "{count} 件未返信",
    unrepliedReviewsJumpTitle: "{name} の未返信レビュー {count} 件を確認して返信する",
    viewReviewsJumpTitle: "{name} のレビューを見る",
    unrepliedFilterHint: "クリックして未返信レビューがあるプラグインのみ表示",
    unrepliedFilterActiveLabel: "未返信レビューがあるプラグインのみ表示中",
    unrepliedFilterClearButton: "フィルターを解除",
    unrepliedFilterEmptyNotice: "未返信レビューがある公開プラグインはありません。",
    summaryHiddenUnrepliedHint: "非表示プラグインに未返信 {count} 件",
    hiddenPluginUnrepliedHint:
      "非表示のプラグインです。再表示すると公開レビューページから返信できます。",
    statsDegradedAllNotice:
      "統計およびレビュー集計サービスが一時的に利用できません。一部の数値は表示できませんが、プラグイン管理機能は引き続き利用できます。",
    statsDegradedMetricsNotice:
      "ダウンロード・いいね・評価の統計が一時的に利用できません。プラグイン管理機能は引き続き利用できます。",
    statsDegradedReviewsNotice:
      "未返信レビューの集計が一時的に利用できません。プラグイン管理機能は引き続き利用できます。",
    metadataEditor: {
      requiredIndicator: "必須",
      publicAuthorLabel: "公開される作成者名",
      publicAuthorManagedHint:
        "アカウントの作者情報で一元管理され、このアカウントのすべてのプラグインに反映されます。",
      editAuthorProfileButton: "作者情報を編集",
      categoryLabel: "プラグインカテゴリ",
      categoryPlaceholder: "カテゴリを選択してください",
      tagsLabel: "タグ（任意・カンマ区切り）",
      tagsPlaceholder: "例: rigging, symmetry, helper（最大 12 件）",
      homepageUrlLabel: "プロジェクト / ホームページ URL",
      homepageUrlPlaceholder: "https://example.com または GitHub リポジトリ URL",
      supportUrlLabel: "サポート / フィードバック URL",
      supportUrlPlaceholder: "https://example.com/support または GitHub Issues URL",
      summariesLabel: "各言語の一言サマリー",
      summaryLocaleLabels: { en: "英語", zh: "中国語", ja: "日本語", ko: "韓国語" },
      summaryLocalePlaceholders: {
        en: "プラグインの概要を英語で簡潔に一文で入力してください。",
        zh: "中国語サマリー（任意）",
        ja: "日本語サマリー（任意）",
        ko: "韓国語サマリー（任意）",
      },
      discardConfirmPrompt: "未保存の変更があります。変更を破棄しますか？",
      discardConfirmKeepEditingButton: "編集を続ける",
      discardConfirmDiscardButton: "変更を破棄",
      errors: {
        author_required: "表示作成者またはスタジオ名を入力してください。",
        author_too_long: "作成者名は {max} 文字以内で入力してください。",
        author_invalid_chars: "作成者名に制御文字や双方向制御文字は使用できません。",
        author_reserved_brand: "作成者名に公式ブランドや予約語は使用できません。",
        url_required: "公開 HTTPS URL を入力してください。",
        invalid_https_url:
          "認証情報や localhost を含まない有効な公開 HTTPS URL を入力してください。",
        invalid_category: "公式カテゴリから選択してください。",
        invalid_tags_type: "タグはカンマ区切りの小文字 kebab-case で入力してください。",
        tags_too_many: "タグは最大 {max} 件まで指定できます。",
        invalid_tag_format:
          "タグ「{tag}」は {min}〜{max} 文字の小文字 kebab-case（英小文字・数字・ハイフン）で入力してください。",
        summary_en_required: "英語サマリーは必須です。",
        summary_too_long: "サマリーは {max} 文字以内で入力してください。",
        unsupported_summary_locale: "サポートされていないサマリー言語です。",
        invalid_summary_type: "サマリーはテキストで入力してください。",
        no_editable_fields: "更新する項目を 1 つ以上指定してください。",
        generic: "入力内容を確認してもう一度お試しください。",
      },
    },
  },
};

/** Returns localized copy for the /dashboard publisher console in the active language. */
export function getDashboardCopy(language: Language): DashboardCopy {
  return dashboardCopy[language];
}
