import type { Language } from "@/components/language-provider";

export type PublisherProfileCopy = {
  officialTeamBadge: string;
  officialDescription: string;
  creatorDescription: string;
  githubProfileLinkLabel: string;
  websiteLinkLabel: string;
  emailLinkLabel: string;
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
    officialDescription: "Turboism 팀이 공식 유지보수하는 플러그인 모음",
    creatorDescription: "이 제작자가 공개한 플러그인 목록",
    githubProfileLinkLabel: "GitHub 프로필 열기",
    websiteLinkLabel: "개인 웹사이트 열기",
    emailLinkLabel: "이메일 보내기",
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
    officialDescription: "Official plugins maintained by the Turboism team",
    creatorDescription: "Public plugins published by this creator",
    githubProfileLinkLabel: "Open GitHub profile",
    websiteLinkLabel: "Open personal website",
    emailLinkLabel: "Send email",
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
    officialDescription: "由 Turboism 官方团队维护的全部公开插件",
    creatorDescription: "第三方创作者的公开插件作品集",
    githubProfileLinkLabel: "打开 GitHub 主页",
    websiteLinkLabel: "访问个人网址",
    emailLinkLabel: "发送邮件",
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
    officialDescription: "Turboism 公式チームが保守する公開プラグイン一覧",
    creatorDescription: "このクリエイターが公開しているプラグイン一覧",
    githubProfileLinkLabel: "GitHub プロフィールを開く",
    websiteLinkLabel: "個人サイトを開く",
    emailLinkLabel: "メールを送る",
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
