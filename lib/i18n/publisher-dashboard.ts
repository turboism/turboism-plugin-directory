import type { Language } from "@/components/language-provider";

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
};

const dashboardCopy: Record<Language, DashboardCopy> = {
  ko: {
    pageTitle: "게시자 콘솔",
    pageSubtitle: "내 GitHub 계정에 귀속된 플러그인과 진행 중인 제출 Pull Request를 관리합니다.",
    loginRequiredTitle: "게시자 콘솔을 보려면 로그인하세요",
    loginRequiredBody:
      "GitHub 계정으로 로그인하면 제출한 심사 PR 상태와 소유가 확인된 디렉터리 플러그인을 확인할 수 있습니다.",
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
  },
  en: {
    pageTitle: "Publisher Console",
    pageSubtitle:
      "Track your submission pull requests and manage third-party plugins claimed by your GitHub account.",
    loginRequiredTitle: "Sign in to view your publisher console",
    loginRequiredBody:
      "Authenticate with GitHub to inspect your active review pull requests and release updates for plugins claimed under your account.",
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
  zh: {
    pageTitle: "发布者控制台",
    pageSubtitle: "查看由您发起的插件审核 Pull Request，并管理名下已认领上架的第三方插件。",
    loginRequiredTitle: "登录后查看发布者控制台",
    loginRequiredBody: "使用 GitHub 登录后，可统一追踪待审核 PR 状态并一键为已认领插件提交新版本。",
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
  ja: {
    pageTitle: "パブリッシャーコンソール",
    pageSubtitle:
      "提出した審査 Pull Request と、あなたの GitHub アカウントに紐づく掲載プラグインを管理します。",
    loginRequiredTitle: "コンソールを表示するにはサインインしてください",
    loginRequiredBody:
      "GitHub でサインインすると、審査中の PR 状況や所有登録済みプラグインの新バージョン提出を行えます。",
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
};

/** Returns localized copy for the /dashboard publisher console in the active language. */
export function getDashboardCopy(language: Language): DashboardCopy {
  return dashboardCopy[language];
}
