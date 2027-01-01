import type { Language } from "@/components/language-provider";

export interface PluginReviewsCopy {
  sectionTitle: string;
  sectionSubtitle: string;
  disclaimerNote: string;
  averageOutOfFive: string;
  reviewsCount: string;
  noReviewsYet: string;
  noFilteredReviews: string;
  noUnrepliedReviews: string;
  clearFilters: string;
  filterUnrepliedOnly: string;
  starRowLabel: string;
  filterByStarHint: string;
  sortLabel: string;
  sortNewest: string;
  sortHighest: string;
  sortLowest: string;
  filterRatingLabel: string;
  allRatings: string;
  starOption: string;
  filterPluginVersionLabel: string;
  allPluginVersions: string;
  filterCubismVersionLabel: string;
  allCubismVersions: string;
  writeReviewHeading: string;
  editReviewHeading: string;
  signInPromptTitle: string;
  signInPromptBody: string;
  ratingFieldLabel: string;
  selectStarLabel: string;
  pluginVersionFieldLabel: string;
  cubismVersionFieldLabel: string;
  cubismVersionOptionalNone: string;
  charCounter: string;
  submitReview: string;
  updateReview: string;
  submittingReview: string;
  deleteReview: string;
  deletingReview: string;
  reviewSavedNotice: string;
  reviewDeletedNotice: string;
  ratingRequiredError: string;
  loadFailedError: string;
  submitFailedError: string;
  deleteFailedError: string;
  rateLimitedError: string;
  editedBadge: string;
  pluginVersionTag: string;
  cubismVersionTag: string;
  maintainerBadge: string;
  replyHeading: string;
  replyAction: string;
  editReplyAction: string;
  deleteReplyAction: string;
  replyPlaceholder: string;
  saveReply: string;
  savingReply: string;
  cancelAction: string;
  replySavedNotice: string;
  replyDeletedNotice: string;
  replyFailedError: string;
  paginationNavLabel: string;
  paginationPageLabel: string;
  paginationRangeSummary: string;
  paginationStatus: string;
  liveStatusWithSort: string;
  previousPage: string;
  nextPage: string;
  loadingReviews: string;
  checkingSession: string;
  retryLoadReviews: string;
  deleteReviewConfirmTitle: string;
  deleteReviewConfirmDescription: string;
  deleteReviewConfirmButton: string;
  deleteReviewWithBodyConfirmTitle: string;
  deleteReviewWithBodyConfirmDescription: string;
  deleteReviewWithBodyConfirmButton: string;
  legacyReviewBodyPreservedNotice: string;
  legacyReviewBodySummaryLabel: string;
  deleteReplyConfirmTitle: string;
  deleteReplyConfirmDescription: string;
  deleteReplyConfirmButton: string;
  deletingReply: string;
  replyTargetAuthorLabel: string;
  deleteReplyFailedError: string;
  authRequiredError: string;
  notMaintainerError: string;
  pluginNotFoundError: string;
  reviewNotFoundError: string;
  reviewsUnavailableError: string;
  invalidPluginVersionError: string;
  invalidCubismVersionError: string;
  invalidReviewBodyError: string;
  invalidReplyBodyError: string;
  invalidRequestError: string;
}

const PLUGIN_REVIEWS_COPY: Record<Language, PluginReviewsCopy> = {
  en: {
    sectionTitle: "Community Ratings",
    sectionSubtitle: "Versioned community ratings for this plugin",
    disclaimerNote:
      "Community ratings reflect individual creator experiences and do not represent official Turboism security certification or ongoing compatibility guarantees.",
    averageOutOfFive: "{rating} / 5",
    reviewsCount: "{count} ratings",
    noReviewsYet: "No ratings yet. Be the first to rate this plugin.",
    noFilteredReviews: "No ratings match the selected filters.",
    noUnrepliedReviews: "All ratings have been replied to.",
    clearFilters: "Clear filters",
    filterUnrepliedOnly: "Unreplied only",
    starRowLabel: "{star} stars",
    filterByStarHint: "Filter by {star}-star ratings",
    sortLabel: "Sort ratings",
    sortNewest: "Newest first",
    sortHighest: "Highest rated",
    sortLowest: "Lowest rated",
    filterRatingLabel: "Filter by star rating",
    allRatings: "All stars",
    starOption: "{star} stars",
    filterPluginVersionLabel: "Filter by plugin version",
    allPluginVersions: "All plugin versions",
    filterCubismVersionLabel: "Filter by Cubism version",
    allCubismVersions: "All Cubism versions",
    writeReviewHeading: "Rate this plugin",
    editReviewHeading: "Update your rating",
    signInPromptTitle: "Sign in to rate this plugin",
    signInPromptBody:
      "Sign in with GitHub, Discord, or Google to leave a 1–5 star rating for your plugin and Cubism version.",
    ratingFieldLabel: "Your rating",
    selectStarLabel: "Rate {star} out of 5 stars",
    pluginVersionFieldLabel: "Plugin version tested",
    cubismVersionFieldLabel: "Cubism Editor version (optional)",
    cubismVersionOptionalNone: "Not specified",
    charCounter: "{used} / {max}",
    submitReview: "Submit rating",
    updateReview: "Update rating",
    submittingReview: "Saving...",
    deleteReview: "Delete rating",
    deletingReview: "Deleting...",
    reviewSavedNotice: "Your rating has been saved.",
    reviewDeletedNotice: "Your rating has been deleted.",
    ratingRequiredError: "Please select a 1–5 star rating before submitting.",
    loadFailedError: "Unable to load ratings right now.",
    submitFailedError: "Unable to save your rating right now.",
    deleteFailedError: "Unable to delete your rating right now.",
    rateLimitedError: "Too many updates in a short period. Please wait a moment and try again.",
    editedBadge: "edited",
    pluginVersionTag: "Plugin v{version}",
    cubismVersionTag: "Cubism {version}",
    maintainerBadge: "Maintainer",
    replyHeading: "Official maintainer reply",
    replyAction: "Reply as maintainer",
    editReplyAction: "Edit reply",
    deleteReplyAction: "Delete reply",
    replyPlaceholder: "Share a clarification, workaround, or fixed release version...",
    saveReply: "Post reply",
    savingReply: "Saving...",
    cancelAction: "Cancel",
    replySavedNotice: "Maintainer reply saved.",
    replyDeletedNotice: "Maintainer reply removed.",
    replyFailedError: "Unable to save maintainer reply.",
    paginationNavLabel: "Ratings pagination",
    paginationPageLabel: "Page {page}",
    paginationRangeSummary: "Showing {start}–{end} of {total}",
    paginationStatus: "Page {page} of {total}",
    liveStatusWithSort: "{summary} · Sorted by {sort}",
    previousPage: "Previous",
    nextPage: "Next",
    loadingReviews: "Loading ratings...",
    checkingSession: "Checking sign-in status...",
    retryLoadReviews: "Retry",
    deleteReviewConfirmTitle: "Delete your rating?",
    deleteReviewConfirmDescription:
      "This action permanently removes your star rating and cannot be undone.",
    deleteReviewConfirmButton: "Delete rating",
    deleteReviewWithBodyConfirmTitle: "Delete your rating and review?",
    deleteReviewWithBodyConfirmDescription:
      "This action permanently removes your star rating and historical written review and cannot be undone.",
    deleteReviewWithBodyConfirmButton: "Delete rating & review",
    legacyReviewBodyPreservedNotice:
      "Updating your rating or tested versions will keep your existing written review intact.",
    legacyReviewBodySummaryLabel: "View preserved review text",
    deleteReplyConfirmTitle: "Delete maintainer reply?",
    deleteReplyConfirmDescription:
      "This action permanently removes this official maintainer reply and cannot be undone.",
    deleteReplyConfirmButton: "Delete reply",
    deletingReply: "Deleting...",
    replyTargetAuthorLabel: "Reply to @{author}",
    deleteReplyFailedError: "Unable to delete maintainer reply right now.",
    authRequiredError:
      "Your session has expired or you are not signed in. Please sign in and try again.",
    notMaintainerError: "Only verified maintainers of this plugin can manage official replies.",
    pluginNotFoundError: "This plugin could not be found in the active directory.",
    reviewNotFoundError: "The target rating could not be found or was already removed.",
    reviewsUnavailableError:
      "The ratings service is temporarily unavailable. Please try again shortly.",
    invalidPluginVersionError: "Please choose a valid plugin version before submitting.",
    invalidCubismVersionError: "Please choose a valid Cubism Editor version before submitting.",
    invalidReviewBodyError:
      "Review text contains unsupported characters or exceeds the maximum length.",
    invalidReplyBodyError: "Reply text is required and must be within the allowed length.",
    invalidRequestError:
      "The request parameters are invalid. Please check your input and try again.",
  },
  zh: {
    sectionTitle: "社区评分",
    sectionSubtitle: "按插件版本与 Cubism 版本记录的社区实测评分",
    disclaimerNote:
      "社区评分仅代表创作者个人使用体验，不代表 Turboism 官方对第三方插件的安全认证或持续兼容性担保",
    averageOutOfFive: "{rating} / 5",
    reviewsCount: "{count} 条评分",
    noReviewsYet: "暂无评分，欢迎成为第一位为该插件打分的创作者",
    noFilteredReviews: "没有符合当前筛选条件的评分",
    noUnrepliedReviews: "当前所有评分均已回复",
    clearFilters: "清除筛选",
    filterUnrepliedOnly: "仅看未回复",
    starRowLabel: "{star} 星",
    filterByStarHint: "仅查看 {star} 星评分",
    sortLabel: "评分排序",
    sortNewest: "最新发布",
    sortHighest: "评分从高到低",
    sortLowest: "评分从低到高",
    filterRatingLabel: "按星级筛选",
    allRatings: "全部星级",
    starOption: "{star} 星",
    filterPluginVersionLabel: "按插件版本筛选",
    allPluginVersions: "全部插件版本",
    filterCubismVersionLabel: "按 Cubism 版本筛选",
    allCubismVersions: "全部 Cubism 版本",
    writeReviewHeading: "为插件打分",
    editReviewHeading: "修改我的评分",
    signInPromptTitle: "登录后即可为插件打分",
    signInPromptBody:
      "使用 GitHub、Discord 或 Google 登录，即可为该插件打分并记录当前插件版本与 Cubism 版本的体验",
    ratingFieldLabel: "你的评分",
    selectStarLabel: "评为 {star} 星（满分 5 星）",
    pluginVersionFieldLabel: "体验的插件版本",
    cubismVersionFieldLabel: "Cubism Editor 版本（可选）",
    cubismVersionOptionalNone: "未指定",
    charCounter: "{used} / {max}",
    submitReview: "提交评分",
    updateReview: "更新评分",
    submittingReview: "正在保存...",
    deleteReview: "删除评分",
    deletingReview: "正在删除...",
    reviewSavedNotice: "评分已保存",
    reviewDeletedNotice: "评分已删除",
    ratingRequiredError: "请先选择 1–5 星评分后再提交",
    loadFailedError: "暂时无法加载评分列表",
    submitFailedError: "保存评分失败，请稍后重试",
    deleteFailedError: "删除评分失败，请稍后重试",
    rateLimitedError: "操作过于频繁，请稍后再试",
    editedBadge: "已编辑",
    pluginVersionTag: "插件 v{version}",
    cubismVersionTag: "Cubism {version}",
    maintainerBadge: "维护者",
    replyHeading: "维护者官方回复",
    replyAction: "以维护者身份回复",
    editReplyAction: "编辑回复",
    deleteReplyAction: "删除回复",
    replyPlaceholder: "说明排查进展、临时规避方案或已修复的新版本号...",
    saveReply: "发布回复",
    savingReply: "正在保存...",
    cancelAction: "取消",
    replySavedNotice: "维护者回复已保存。",
    replyDeletedNotice: "维护者回复已删除。",
    replyFailedError: "保存维护者回复失败。",
    paginationNavLabel: "评分分页导航",
    paginationPageLabel: "第 {page} 页",
    paginationRangeSummary: "显示第 {start}–{end} 条，共 {total} 条评分",
    paginationStatus: "第 {page} / {total} 页",
    liveStatusWithSort: "{summary} · 排序：{sort}",
    previousPage: "上一页",
    nextPage: "下一页",
    loadingReviews: "正在加载评分...",
    checkingSession: "正在检查登录状态...",
    retryLoadReviews: "重试",
    deleteReviewConfirmTitle: "确认删除你的评分？",
    deleteReviewConfirmDescription: "删除后，你的星级评分将被永久移除且无法恢复。",
    deleteReviewConfirmButton: "删除评分",
    deleteReviewWithBodyConfirmTitle: "确认删除你的评分与历史评价？",
    deleteReviewWithBodyConfirmDescription:
      "删除后，你的星级评分与历史文字评价将被永久移除且无法恢复。",
    deleteReviewWithBodyConfirmButton: "删除评分与评价",
    legacyReviewBodyPreservedNotice:
      "更新星级评分或版本号不会清除你此前提交的历史文字评价，原文字内容将被保留。",
    legacyReviewBodySummaryLabel: "查看保留的历史文字评价",
    deleteReplyConfirmTitle: "确认删除维护者回复？",
    deleteReplyConfirmDescription: "删除后，该条维护者官方回复将被永久移除且无法恢复。",
    deleteReplyConfirmButton: "确认删除回复",
    deletingReply: "正在删除...",
    replyTargetAuthorLabel: "回复 @{author} 的评分",
    deleteReplyFailedError: "删除维护者回复失败，请稍后重试。",
    authRequiredError: "当前未登录或登录状态已过期，请重新登录后再试。",
    notMaintainerError: "仅该插件已验证的维护者可管理官方回复。",
    pluginNotFoundError: "未在当前插件目录中找到该插件。",
    reviewNotFoundError: "目标评分不存在或已被删除。",
    reviewsUnavailableError: "评分服务暂时不可用，请稍后再试。",
    invalidPluginVersionError: "请选择有效的插件版本后再提交。",
    invalidCubismVersionError: "请选择有效的 Cubism Editor 版本后再提交。",
    invalidReviewBodyError: "评价内容包含不支持的控制字符或超出字数上限。",
    invalidReplyBodyError: "回复内容不能为空且不得超出字数上限。",
    invalidRequestError: "请求参数无效，请检查输入后重试。",
  },
  ja: {
    sectionTitle: "コミュニティ評価",
    sectionSubtitle: "プラグインと Cubism のバージョン別に記録されたコミュニティ評価",
    disclaimerNote:
      "コミュニティ評価は個人の利用体験であり、Turboism による公式なセキュリティ認証や継続的な互換性保証を意味するものではありません。",
    averageOutOfFive: "{rating} / 5",
    reviewsCount: "{count} 件の評価",
    noReviewsYet: "まだ評価はありません。最初の評価を投稿しましょう。",
    noFilteredReviews: "条件に一致する評価がありません。",
    noUnrepliedReviews: "すべての評価に返信済みです。",
    clearFilters: "フィルターを解除",
    filterUnrepliedOnly: "未返信のみ",
    starRowLabel: "星 {star}",
    filterByStarHint: "星 {star} の評価で絞り込む",
    sortLabel: "評価の並び替え",
    sortNewest: "新着順",
    sortHighest: "評価が高い順",
    sortLowest: "評価が低い順",
    filterRatingLabel: "星評価で絞り込み",
    allRatings: "すべての評価",
    starOption: "星 {star}",
    filterPluginVersionLabel: "プラグインバージョンで絞り込み",
    allPluginVersions: "すべてのプラグインバージョン",
    filterCubismVersionLabel: "Cubism バージョンで絞り込み",
    allCubismVersions: "すべての Cubism バージョン",
    writeReviewHeading: "プラグインを評価",
    editReviewHeading: "評価を編集",
    signInPromptTitle: "ログインしてプラグインを評価",
    signInPromptBody:
      "GitHub、Discord、または Google でログインすると、プラグインと Cubism のバージョンに合わせて 1〜5 の星評価を投稿できます。",
    ratingFieldLabel: "評価",
    selectStarLabel: "5段階中 {star} を選択",
    pluginVersionFieldLabel: "試したプラグインバージョン",
    cubismVersionFieldLabel: "Cubism Editor バージョン（任意）",
    cubismVersionOptionalNone: "指定なし",
    charCounter: "{used} / {max}",
    submitReview: "評価を投稿",
    updateReview: "評価を更新",
    submittingReview: "保存中...",
    deleteReview: "評価を削除",
    deletingReview: "削除中...",
    reviewSavedNotice: "評価を保存しました。",
    reviewDeletedNotice: "評価を削除しました。",
    ratingRequiredError: "投稿する前に 1〜5 の星評価を選択してください。",
    loadFailedError: "評価を読み込めませんでした。",
    submitFailedError: "評価を保存できませんでした。",
    deleteFailedError: "評価を削除できませんでした。",
    rateLimitedError: "短時間に操作が集中しました。少し待ってから再試行してください。",
    editedBadge: "編集済み",
    pluginVersionTag: "プラグイン v{version}",
    cubismVersionTag: "Cubism {version}",
    maintainerBadge: "メンテナー",
    replyHeading: "メンテナーからの公式返信",
    replyAction: "メンテナーとして返信",
    editReplyAction: "返信を編集",
    deleteReplyAction: "返信を削除",
    replyPlaceholder: "調査状況や回避策、修正済みバージョンなどを記載してください...",
    saveReply: "返信を投稿",
    savingReply: "保存中...",
    cancelAction: "キャンセル",
    replySavedNotice: "メンテナーの返信を保存しました。",
    replyDeletedNotice: "メンテナーの返信を削除しました。",
    replyFailedError: "メンテナーの返信を保存できませんでした。",
    paginationNavLabel: "評価のページ移動",
    paginationPageLabel: "{page}ページ",
    paginationRangeSummary: "{total} 件中 {start}–{end} 件を表示",
    paginationStatus: "{page} / {total} ページ",
    liveStatusWithSort: "{summary} · 並び順：{sort}",
    previousPage: "前へ",
    nextPage: "次へ",
    loadingReviews: "評価を読み込み中...",
    checkingSession: "ログイン状態を確認中...",
    retryLoadReviews: "再試行",
    deleteReviewConfirmTitle: "評価を削除しますか？",
    deleteReviewConfirmDescription:
      "この操作により星評価が完全に削除され、元に戻すことはできません。",
    deleteReviewConfirmButton: "評価を削除",
    deleteReviewWithBodyConfirmTitle: "評価と過去のレビューを削除しますか？",
    deleteReviewWithBodyConfirmDescription:
      "この操作により星評価と過去のレビュー本文が完全に削除され、元に戻すことはできません。",
    deleteReviewWithBodyConfirmButton: "評価とレビューを削除",
    legacyReviewBodyPreservedNotice:
      "星評価やバージョンを更新しても、過去に投稿したレビュー本文はそのまま保持されます。",
    legacyReviewBodySummaryLabel: "保持される過去のレビュー本文を表示",
    deleteReplyConfirmTitle: "メンテナーの返信を削除しますか？",
    deleteReplyConfirmDescription:
      "この操作により公式メンテナーの返信が完全に削除され、元に戻すことはできません。",
    deleteReplyConfirmButton: "返信を削除",
    deletingReply: "削除中...",
    replyTargetAuthorLabel: "@{author} への返信",
    deleteReplyFailedError: "メンテナーの返信を削除できませんでした。",
    authRequiredError:
      "ログインしていないかセッションの有効期限が切れています。再度ログインしてください。",
    notMaintainerError: "公式返信を管理できるのはこのプラグインの確認済みメンテナーのみです。",
    pluginNotFoundError: "対象のプラグインがディレクトリに見つかりませんでした。",
    reviewNotFoundError: "対象の評価が見つからないか、すでに削除されています。",
    reviewsUnavailableError:
      "評価サービスは一時的に利用できません。しばらくしてから再試行してください。",
    invalidPluginVersionError: "有効なプラグインバージョンを選択してください。",
    invalidCubismVersionError: "有効な Cubism Editor バージョンを選択してください。",
    invalidReviewBodyError:
      "レビュー本文に使用できない制御文字が含まれているか、文字数上限を超えています。",
    invalidReplyBodyError: "返信本文を入力し、文字数上限以内で送信してください。",
    invalidRequestError: "リクエスト内容が正しくありません。入力内容を確認して再試行してください。",
  },
  ko: {
    sectionTitle: "커뮤니티 평점",
    sectionSubtitle: "플러그인 및 Cubism 버전별 커뮤니티 실사용 평점",
    disclaimerNote:
      "커뮤니티 평점은 개별 사용자의 경험이며, Turboism의 공식 보안 인증이나 지속적인 호환성 보증을 의미하지 않습니다.",
    averageOutOfFive: "{rating} / 5",
    reviewsCount: "평점 {count}개",
    noReviewsYet: "아직 평점이 없습니다. 첫 번째 평점을 남겨 보세요.",
    noFilteredReviews: "선택한 필터와 일치하는 평점이 없습니다.",
    noUnrepliedReviews: "모든 평점에 답변이 완료되었습니다.",
    clearFilters: "필터 초기화",
    filterUnrepliedOnly: "미답변만 보기",
    starRowLabel: "별 {star}개",
    filterByStarHint: "별 {star}개 평점만 보기",
    sortLabel: "평점 정렬",
    sortNewest: "최신순",
    sortHighest: "평점 높은순",
    sortLowest: "평점 낮은순",
    filterRatingLabel: "별점 필터",
    allRatings: "모든 별점",
    starOption: "별 {star}개",
    filterPluginVersionLabel: "플러그인 버전 필터",
    allPluginVersions: "모든 플러그인 버전",
    filterCubismVersionLabel: "Cubism 버전 필터",
    allCubismVersions: "모든 Cubism 버전",
    writeReviewHeading: "플러그인 평가하기",
    editReviewHeading: "내 평점 수정",
    signInPromptTitle: "로그인하여 플러그인 평가하기",
    signInPromptBody:
      "GitHub, Discord 또는 Google로 로그인해 플러그인 및 Cubism 버전에 대한 1~5점 별점을 남길 수 있습니다.",
    ratingFieldLabel: "내 평점",
    selectStarLabel: "5점 중 {star}점 선택",
    pluginVersionFieldLabel: "테스트한 플러그인 버전",
    cubismVersionFieldLabel: "Cubism Editor 버전 (선택)",
    cubismVersionOptionalNone: "지정 안 함",
    charCounter: "{used} / {max}",
    submitReview: "평점 등록",
    updateReview: "평점 수정",
    submittingReview: "저장 중...",
    deleteReview: "평점 삭제",
    deletingReview: "삭제 중...",
    reviewSavedNotice: "평점이 저장되었습니다.",
    reviewDeletedNotice: "평점이 삭제되었습니다.",
    ratingRequiredError: "등록하기 전에 1~5점 별점을 선택해 주세요.",
    loadFailedError: "평점을 불러오지 못했습니다.",
    submitFailedError: "평점을 저장하지 못했습니다.",
    deleteFailedError: "평점을 삭제하지 못했습니다.",
    rateLimitedError: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
    editedBadge: "수정됨",
    pluginVersionTag: "플러그인 v{version}",
    cubismVersionTag: "Cubism {version}",
    maintainerBadge: "메인테이너",
    replyHeading: "공식 메인테이너 답변",
    replyAction: "메인테이너로 답변",
    editReplyAction: "답변 수정",
    deleteReplyAction: "답변 삭제",
    replyPlaceholder: "원인 파악 결과, 임시 해결 방법 또는 수정된 버전을 안내해 주세요...",
    saveReply: "답변 등록",
    savingReply: "저장 중...",
    cancelAction: "취소",
    replySavedNotice: "메인테이너 답변이 저장되었습니다.",
    replyDeletedNotice: "메인테이너 답변이 삭제되었습니다.",
    replyFailedError: "메인테이너 답변을 저장하지 못했습니다.",
    paginationNavLabel: "평점 페이지 탐색",
    paginationPageLabel: "{page}페이지",
    paginationRangeSummary: "전체 {total}개 중 {start}–{end} 표시",
    paginationStatus: "{page} / {total} 페이지",
    liveStatusWithSort: "{summary} · 정렬: {sort}",
    previousPage: "이전",
    nextPage: "다음",
    loadingReviews: "평점 불러오는 중...",
    checkingSession: "로그인 상태 확인 중...",
    retryLoadReviews: "다시 시도",
    deleteReviewConfirmTitle: "내 평점을 삭제할까요?",
    deleteReviewConfirmDescription: "삭제하면 별점이 영구적으로 제거되며 되돌릴 수 없습니다.",
    deleteReviewConfirmButton: "평점 삭제",
    deleteReviewWithBodyConfirmTitle: "내 평점과 기존 리뷰를 삭제할까요?",
    deleteReviewWithBodyConfirmDescription:
      "삭제하면 별점과 기존 텍스트 리뷰가 영구적으로 제거되며 되돌릴 수 없습니다.",
    deleteReviewWithBodyConfirmButton: "평점 및 리뷰 삭제",
    legacyReviewBodyPreservedNotice:
      "별점이나 버전을 수정해도 이전에 작성한 텍스트 리뷰는 그대로 유지됩니다.",
    legacyReviewBodySummaryLabel: "유지되는 기존 텍스트 리뷰 보기",
    deleteReplyConfirmTitle: "메인테이너 답변을 삭제할까요?",
    deleteReplyConfirmDescription:
      "삭제하면 공식 메인테이너 답변이 영구적으로 제거되며 되돌릴 수 없습니다.",
    deleteReplyConfirmButton: "답변 삭제",
    deletingReply: "삭제 중...",
    replyTargetAuthorLabel: "@{author} 평점에 대한 답변",
    deleteReplyFailedError: "메인테이너 답변을 삭제하지 못했습니다.",
    authRequiredError:
      "로그인되어 있지 않거나 세션이 만료되었습니다. 다시 로그인한 후 시도해 주세요.",
    notMaintainerError: "이 플러그인의 인증된 메인테이너만 공식 답변을 관리할 수 있습니다.",
    pluginNotFoundError: "활성 디렉터리에서 이 플러그인을 찾을 수 없습니다.",
    reviewNotFoundError: "대상 평점을 찾을 수 없거나 이미 삭제되었습니다.",
    reviewsUnavailableError:
      "평점 서비스를 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.",
    invalidPluginVersionError: "유효한 플러그인 버전을 선택한 후 다시 시도해 주세요.",
    invalidCubismVersionError: "유효한 Cubism Editor 버전을 선택한 후 다시 시도해 주세요.",
    invalidReviewBodyError:
      "리뷰 내용에 지원되지 않는 제어 문자가 포함되었거나 글자 수 제한을 초과했습니다.",
    invalidReplyBodyError: "답변 내용을 입력하고 허용된 글자 수 이내로 작성해 주세요.",
    invalidRequestError: "요청 값이 올바르지 않습니다. 입력 내용을 확인한 후 다시 시도해 주세요.",
  },
};

export function getPluginReviewsCopy(language: Language): PluginReviewsCopy {
  return PLUGIN_REVIEWS_COPY[language] ?? PLUGIN_REVIEWS_COPY.en;
}
