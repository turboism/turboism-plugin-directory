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
  reviewBodyFieldLabel: string;
  reviewBodyPlaceholder: string;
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
  previousPage: string;
  nextPage: string;
  loadingReviews: string;
  checkingSession: string;
  retryLoadReviews: string;
  deleteReviewConfirmTitle: string;
  deleteReviewConfirmDescription: string;
  deleteReviewConfirmButton: string;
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
    sectionTitle: "Ratings & Reviews",
    sectionSubtitle: "Versioned community feedback for this plugin",
    disclaimerNote:
      "Community reviews reflect individual creator experiences and do not represent official Turboism security certification or ongoing compatibility guarantees.",
    averageOutOfFive: "{rating} / 5",
    reviewsCount: "{count} reviews",
    noReviewsYet: "No reviews yet. Be the first to share your experience with this plugin.",
    noFilteredReviews: "No reviews match the selected filters.",
    noUnrepliedReviews: "All reviews have been replied to.",
    clearFilters: "Clear filters",
    filterUnrepliedOnly: "Unreplied only",
    starRowLabel: "{star} stars",
    filterByStarHint: "Filter by {star}-star reviews",
    sortLabel: "Sort reviews",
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
    writeReviewHeading: "Write a review",
    editReviewHeading: "Update your review",
    signInPromptTitle: "Sign in to rate and review",
    signInPromptBody:
      "Sign in with GitHub, Discord, or Google to leave a 1–5 star rating and share your Cubism compatibility experience.",
    ratingFieldLabel: "Your rating",
    selectStarLabel: "Rate {star} out of 5 stars",
    pluginVersionFieldLabel: "Plugin version tested",
    cubismVersionFieldLabel: "Cubism Editor version (optional)",
    cubismVersionOptionalNone: "Not specified",
    reviewBodyFieldLabel: "Review (optional, plain text)",
    reviewBodyPlaceholder:
      "Share how this plugin works in your workflow, stability notes, or Cubism version observations...",
    charCounter: "{used} / {max}",
    submitReview: "Submit review",
    updateReview: "Update review",
    submittingReview: "Saving...",
    deleteReview: "Delete review",
    deletingReview: "Deleting...",
    reviewSavedNotice: "Your review has been saved.",
    reviewDeletedNotice: "Your review has been deleted.",
    ratingRequiredError: "Please select a 1–5 star rating before submitting.",
    loadFailedError: "Unable to load reviews right now.",
    submitFailedError: "Unable to save your review right now.",
    deleteFailedError: "Unable to delete your review right now.",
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
    paginationNavLabel: "Reviews pagination",
    paginationPageLabel: "Page {page}",
    paginationRangeSummary: "Showing {start}–{end} of {total}",
    paginationStatus: "Page {page} of {total}",
    previousPage: "Previous",
    nextPage: "Next",
    loadingReviews: "Loading reviews...",
    checkingSession: "Checking sign-in status...",
    retryLoadReviews: "Retry",
    deleteReviewConfirmTitle: "Delete your review?",
    deleteReviewConfirmDescription:
      "This action permanently removes your rating and review text and cannot be undone.",
    deleteReviewConfirmButton: "Delete review",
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
    reviewNotFoundError: "The target review could not be found or was already removed.",
    reviewsUnavailableError:
      "The reviews service is temporarily unavailable. Please try again shortly.",
    invalidPluginVersionError: "Please choose a valid plugin version before submitting.",
    invalidCubismVersionError: "Please choose a valid Cubism Editor version before submitting.",
    invalidReviewBodyError:
      "Review text contains unsupported characters or exceeds the maximum length.",
    invalidReplyBodyError: "Reply text is required and must be within the allowed length.",
    invalidRequestError:
      "The request parameters are invalid. Please check your input and try again.",
  },
  zh: {
    sectionTitle: "评分与版本化评价",
    sectionSubtitle: "按插件版本与 Cubism 版本记录的社区实测反馈",
    disclaimerNote:
      "社区评价仅代表创作者个人使用体验，不代表 Turboism 官方对第三方插件的安全认证或持续兼容性担保。",
    averageOutOfFive: "{rating} / 5",
    reviewsCount: "{count} 条评价",
    noReviewsYet: "暂无评价，欢迎成为第一位分享该插件实测体验的创作者。",
    noFilteredReviews: "没有符合当前筛选条件的评价。",
    noUnrepliedReviews: "当前所有评价均已回复。",
    clearFilters: "清除筛选",
    filterUnrepliedOnly: "仅看未回复",
    starRowLabel: "{star} 星",
    filterByStarHint: "仅查看 {star} 星评价",
    sortLabel: "评价排序",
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
    writeReviewHeading: "撰写评价",
    editReviewHeading: "编辑我的评价",
    signInPromptTitle: "登录后即可评分与撰写评价",
    signInPromptBody:
      "使用 GitHub、Discord 或 Google 登录，即可为该插件打分并记录当前插件版本与 Cubism 版本的实测表现。",
    ratingFieldLabel: "你的评分",
    selectStarLabel: "评为 {star} 星（满分 5 星）",
    pluginVersionFieldLabel: "体验的插件版本",
    cubismVersionFieldLabel: "Cubism Editor 版本（可选）",
    cubismVersionOptionalNone: "未指定",
    reviewBodyFieldLabel: "评价内容（可选，纯文本）",
    reviewBodyPlaceholder:
      "分享插件在实际工作流中的稳定性、易用性，或在特定 Cubism 版本下的兼容体验...",
    charCounter: "{used} / {max}",
    submitReview: "提交评价",
    updateReview: "更新评价",
    submittingReview: "正在保存...",
    deleteReview: "删除评价",
    deletingReview: "正在删除...",
    reviewSavedNotice: "评价已保存。",
    reviewDeletedNotice: "评价已删除。",
    ratingRequiredError: "请先选择 1–5 星评分后再提交。",
    loadFailedError: "暂时无法加载评价列表。",
    submitFailedError: "保存评价失败，请稍后重试。",
    deleteFailedError: "删除评价失败，请稍后重试。",
    rateLimitedError: "操作过于频繁，请稍后再试。",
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
    paginationNavLabel: "评价分页导航",
    paginationPageLabel: "第 {page} 页",
    paginationRangeSummary: "显示第 {start}–{end} 条，共 {total} 条评价",
    paginationStatus: "第 {page} / {total} 页",
    previousPage: "上一页",
    nextPage: "下一页",
    loadingReviews: "正在加载评价...",
    checkingSession: "正在检查登录状态...",
    retryLoadReviews: "重试",
    deleteReviewConfirmTitle: "确认删除你的评价？",
    deleteReviewConfirmDescription: "删除后，你的星级评分与评价正文将被永久移除且无法恢复。",
    deleteReviewConfirmButton: "确认删除",
    deleteReplyConfirmTitle: "确认删除维护者回复？",
    deleteReplyConfirmDescription: "删除后，该条维护者官方回复将被永久移除且无法恢复。",
    deleteReplyConfirmButton: "确认删除回复",
    deletingReply: "正在删除...",
    replyTargetAuthorLabel: "回复 @{author} 的评价",
    deleteReplyFailedError: "删除维护者回复失败，请稍后重试。",
    authRequiredError: "当前未登录或登录状态已过期，请重新登录后再试。",
    notMaintainerError: "仅该插件已验证的维护者可管理官方回复。",
    pluginNotFoundError: "未在当前插件目录中找到该插件。",
    reviewNotFoundError: "目标评价不存在或已被删除。",
    reviewsUnavailableError: "评价服务暂时不可用，请稍后再试。",
    invalidPluginVersionError: "请选择有效的插件版本后再提交。",
    invalidCubismVersionError: "请选择有效的 Cubism Editor 版本后再提交。",
    invalidReviewBodyError: "评价内容包含不支持的控制字符或超出字数上限。",
    invalidReplyBodyError: "回复内容不能为空且不得超出字数上限。",
    invalidRequestError: "请求参数无效，请检查输入后重试。",
  },
  ja: {
    sectionTitle: "評価とレビュー",
    sectionSubtitle: "プラグインと Cubism のバージョン別に記録されたコミュニティの感想",
    disclaimerNote:
      "コミュニティレビューは個人の利用体験であり、Turboism による公式なセキュリティ認証や継続的な互換性保証を意味するものではありません。",
    averageOutOfFive: "{rating} / 5",
    reviewsCount: "{count} 件のレビュー",
    noReviewsYet: "まだレビューはありません。最初のレビューを投稿しましょう。",
    noFilteredReviews: "条件に一致するレビューがありません。",
    noUnrepliedReviews: "すべてのレビューに返信済みです。",
    clearFilters: "フィルターを解除",
    filterUnrepliedOnly: "未返信のみ",
    starRowLabel: "星 {star}",
    filterByStarHint: "星 {star} のレビューで絞り込む",
    sortLabel: "並び替え",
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
    writeReviewHeading: "レビューを書く",
    editReviewHeading: "レビューを編集",
    signInPromptTitle: "ログインして評価・レビューを投稿",
    signInPromptBody:
      "GitHub、Discord、または Google でログインすると、1〜5 の星評価と Cubism の動作実績を投稿できます。",
    ratingFieldLabel: "評価",
    selectStarLabel: "5段階中 {star} を選択",
    pluginVersionFieldLabel: "試したプラグインバージョン",
    cubismVersionFieldLabel: "Cubism Editor バージョン（任意）",
    cubismVersionOptionalNone: "指定なし",
    reviewBodyFieldLabel: "レビュー本文（任意・プレーンテキスト）",
    reviewBodyPlaceholder:
      "ワークフローでの安定性や特定 Cubism バージョンでの動作状況などを共有してください...",
    charCounter: "{used} / {max}",
    submitReview: "レビューを投稿",
    updateReview: "レビューを更新",
    submittingReview: "保存中...",
    deleteReview: "レビューを削除",
    deletingReview: "削除中...",
    reviewSavedNotice: "レビューを保存しました。",
    reviewDeletedNotice: "レビューを削除しました。",
    ratingRequiredError: "投稿する前に 1〜5 の星評価を選択してください。",
    loadFailedError: "レビューを読み込めませんでした。",
    submitFailedError: "レビューを保存できませんでした。",
    deleteFailedError: "レビューを削除できませんでした。",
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
    paginationNavLabel: "レビューのページ移動",
    paginationPageLabel: "{page}ページ",
    paginationRangeSummary: "{total} 件中 {start}–{end} 件を表示",
    paginationStatus: "{page} / {total} ページ",
    previousPage: "前へ",
    nextPage: "次へ",
    loadingReviews: "レビューを読み込み中...",
    checkingSession: "ログイン状態を確認中...",
    retryLoadReviews: "再試行",
    deleteReviewConfirmTitle: "レビューを削除しますか？",
    deleteReviewConfirmDescription:
      "この操作により星評価とレビュー本文が完全に削除され、元に戻すことはできません。",
    deleteReviewConfirmButton: "レビューを削除",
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
    reviewNotFoundError: "対象のレビューが見つからないか、すでに削除されています。",
    reviewsUnavailableError:
      "レビューサービスは一時的に利用できません。しばらくしてから再試行してください。",
    invalidPluginVersionError: "有効なプラグインバージョンを選択してください。",
    invalidCubismVersionError: "有効な Cubism Editor バージョンを選択してください。",
    invalidReviewBodyError:
      "レビュー本文に使用できない制御文字が含まれているか、文字数上限を超えています。",
    invalidReplyBodyError: "返信本文を入力し、文字数上限以内で送信してください。",
    invalidRequestError: "リクエスト内容が正しくありません。入力内容を確認して再試行してください。",
  },
  ko: {
    sectionTitle: "평점 및 리뷰",
    sectionSubtitle: "플러그인 및 Cubism 버전별 커뮤니티 실사용 피드백",
    disclaimerNote:
      "커뮤니티 리뷰는 개별 사용자의 경험이며, Turboism의 공식 보안 인증이나 지속적인 호환성 보증을 의미하지 않습니다.",
    averageOutOfFive: "{rating} / 5",
    reviewsCount: "리뷰 {count}개",
    noReviewsYet: "아직 리뷰가 없습니다. 첫 번째 사용 후기를 남겨 보세요.",
    noFilteredReviews: "선택한 필터와 일치하는 리뷰가 없습니다.",
    noUnrepliedReviews: "모든 리뷰에 답변이 완료되었습니다.",
    clearFilters: "필터 초기화",
    filterUnrepliedOnly: "미답변만 보기",
    starRowLabel: "별 {star}개",
    filterByStarHint: "별 {star}개 리뷰만 보기",
    sortLabel: "리뷰 정렬",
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
    writeReviewHeading: "리뷰 작성",
    editReviewHeading: "내 리뷰 수정",
    signInPromptTitle: "로그인하여 평점과 리뷰 남기기",
    signInPromptBody:
      "GitHub, Discord 또는 Google로 로그인해 1~5점 별점과 Cubism 호환성 경험을 공유할 수 있습니다.",
    ratingFieldLabel: "내 평점",
    selectStarLabel: "5점 중 {star}점 선택",
    pluginVersionFieldLabel: "테스트한 플러그인 버전",
    cubismVersionFieldLabel: "Cubism Editor 버전 (선택)",
    cubismVersionOptionalNone: "지정 안 함",
    reviewBodyFieldLabel: "리뷰 내용 (선택, 일반 텍스트)",
    reviewBodyPlaceholder:
      "작업 환경에서의 안정성이나 특정 Cubism 버전에서의 동작 경험을 공유해 주세요...",
    charCounter: "{used} / {max}",
    submitReview: "리뷰 등록",
    updateReview: "리뷰 수정",
    submittingReview: "저장 중...",
    deleteReview: "리뷰 삭제",
    deletingReview: "삭제 중...",
    reviewSavedNotice: "리뷰가 저장되었습니다.",
    reviewDeletedNotice: "리뷰가 삭제되었습니다.",
    ratingRequiredError: "등록하기 전에 1~5점 별점을 선택해 주세요.",
    loadFailedError: "리뷰를 불러오지 못했습니다.",
    submitFailedError: "리뷰를 저장하지 못했습니다.",
    deleteFailedError: "리뷰를 삭제하지 못했습니다.",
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
    paginationNavLabel: "리뷰 페이지 탐색",
    paginationPageLabel: "{page}페이지",
    paginationRangeSummary: "전체 {total}개 중 {start}–{end} 표시",
    paginationStatus: "{page} / {total} 페이지",
    previousPage: "이전",
    nextPage: "다음",
    loadingReviews: "리뷰 불러오는 중...",
    checkingSession: "로그인 상태 확인 중...",
    retryLoadReviews: "다시 시도",
    deleteReviewConfirmTitle: "내 리뷰를 삭제할까요?",
    deleteReviewConfirmDescription:
      "삭제하면 별점과 리뷰 내용이 영구적으로 제거되며 되돌릴 수 없습니다.",
    deleteReviewConfirmButton: "리뷰 삭제",
    deleteReplyConfirmTitle: "메인테이너 답변을 삭제할까요?",
    deleteReplyConfirmDescription:
      "삭제하면 공식 메인테이너 답변이 영구적으로 제거되며 되돌릴 수 없습니다.",
    deleteReplyConfirmButton: "답변 삭제",
    deletingReply: "삭제 중...",
    replyTargetAuthorLabel: "@{author} 리뷰에 대한 답변",
    deleteReplyFailedError: "메인테이너 답변을 삭제하지 못했습니다.",
    authRequiredError:
      "로그인되어 있지 않거나 세션이 만료되었습니다. 다시 로그인한 후 시도해 주세요.",
    notMaintainerError: "이 플러그인의 인증된 메인테이너만 공식 답변을 관리할 수 있습니다.",
    pluginNotFoundError: "활성 디렉터리에서 이 플러그인을 찾을 수 없습니다.",
    reviewNotFoundError: "대상 리뷰를 찾을 수 없거나 이미 삭제되었습니다.",
    reviewsUnavailableError:
      "리뷰 서비스를 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.",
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
