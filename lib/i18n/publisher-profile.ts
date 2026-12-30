import type { Language } from "@/components/language-provider";

export type PublisherProfileCopy = {
  officialTeamBadge: string;
  verifiedCreatorBadge: string;
  officialDescription: string;
  verifiedCreatorDescription: string;
  githubProfileLinkLabel: string;
  alsoPublishedAsLabel: string;
  statPluginsLabel: string;
  statDownloadsLabel: string;
  statLikesLabel: string;
  statRatingLabel: string;
  statRatingCountLabel: string;
  statNoRatingsLabel: string;
  backToPublisherProfile: string;
};

const PUBLISHER_PROFILE_COPY: Record<Language, PublisherProfileCopy> = {
  ko: {
    officialTeamBadge: "공식 팀",
    verifiedCreatorBadge: "인증된 제작자",
    officialDescription: "Turboism 팀이 공식 유지보수하는 플러그인 모음입니다.",
    verifiedCreatorDescription:
      "GitHub 소유권이 인증된 서드파티 제작자의 공개 플러그인 목록입니다.",
    githubProfileLinkLabel: "GitHub 프로필 열기",
    alsoPublishedAsLabel: "이전 표시 이름",
    statPluginsLabel: "게시된 플러그인",
    statDownloadsLabel: "총 다운로드",
    statLikesLabel: "총 좋아요",
    statRatingLabel: "가중 평균 평점",
    statRatingCountLabel: "리뷰 {count}건",
    statNoRatingsLabel: "평점 없음",
    backToPublisherProfile: "제작자 프로필로 돌아가기",
  },
  en: {
    officialTeamBadge: "Official Team",
    verifiedCreatorBadge: "Verified Creator",
    officialDescription: "Official plugins maintained by the Turboism team.",
    verifiedCreatorDescription:
      "Public plugins published by a GitHub-verified third-party creator.",
    githubProfileLinkLabel: "Open GitHub profile",
    alsoPublishedAsLabel: "Also published as",
    statPluginsLabel: "Published Plugins",
    statDownloadsLabel: "Total Downloads",
    statLikesLabel: "Total Likes",
    statRatingLabel: "Weighted Rating",
    statRatingCountLabel: "{count} ratings",
    statNoRatingsLabel: "No ratings yet",
    backToPublisherProfile: "Back to Creator Profile",
  },
  zh: {
    officialTeamBadge: "官方团队",
    verifiedCreatorBadge: "已验证创作者",
    officialDescription: "由 Turboism 官方团队维护的全部公开插件。",
    verifiedCreatorDescription: "已通过 GitHub 归属验证的第三方创作者公开作品集。",
    githubProfileLinkLabel: "打开 GitHub 主页",
    alsoPublishedAsLabel: "曾用展示名",
    statPluginsLabel: "已发布插件",
    statDownloadsLabel: "总下载量",
    statLikesLabel: "总点赞数",
    statRatingLabel: "综合评分",
    statRatingCountLabel: "{count} 条评分",
    statNoRatingsLabel: "暂无评分",
    backToPublisherProfile: "返回创作者主页",
  },
  ja: {
    officialTeamBadge: "公式チーム",
    verifiedCreatorBadge: "認証済みクリエイター",
    officialDescription: "Turboism 公式チームが保守する公開プラグイン一覧です。",
    verifiedCreatorDescription:
      "GitHub 所有権が認証されたサードパーティ製作者の公開プラグイン一覧です。",
    githubProfileLinkLabel: "GitHub プロフィールを開く",
    alsoPublishedAsLabel: "過去の表示名",
    statPluginsLabel: "公開プラグイン",
    statDownloadsLabel: "総ダウンロード数",
    statLikesLabel: "総いいね数",
    statRatingLabel: "加重平均評価",
    statRatingCountLabel: "{count} 件の評価",
    statNoRatingsLabel: "評価なし",
    backToPublisherProfile: "クリエイタープロフィールに戻る",
  },
};

export function getPublisherProfileCopy(language: Language): PublisherProfileCopy {
  return PUBLISHER_PROFILE_COPY[language] ?? PUBLISHER_PROFILE_COPY.en;
}
