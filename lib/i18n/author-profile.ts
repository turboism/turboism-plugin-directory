import type { Language } from "@/components/language-provider";

export interface AuthorProfileCopy {
  editProfileButton: string;
  editProfileAria: string;
  modalTitle: string;
  modalDescription: string;
  closeLabel: string;
  nicknameLabel: string;
  nicknamePlaceholder: string;
  nicknameHint: string;
  websiteLabel: string;
  websitePlaceholder: string;
  emailLabel: string;
  emailPlaceholder: string;
  saveAction: string;
  savingAction: string;
  cancelAction: string;
  savedNotice: string;
  loadFailedError: string;
  saveFailedError: string;
  invalidWebsiteError: string;
  invalidEmailError: string;
  invalidNicknameError: string;
}

const AUTHOR_PROFILE_COPY: Record<Language, AuthorProfileCopy> = {
  en: {
    editProfileButton: "Author profile",
    editProfileAria: "Edit your author profile",
    modalTitle: "Edit author profile",
    modalDescription:
      "Your nickname is displayed on plugin cards by default; if left blank, your GitHub or Google login ID is shown",
    closeLabel: "Close",
    nicknameLabel: "Nickname",
    nicknamePlaceholder: "Leave blank to use @{login}",
    nicknameHint: "Shown on your plugin cards and publisher page",
    websiteLabel: "Personal website",
    websitePlaceholder: "https://example.com",
    emailLabel: "Email",
    emailPlaceholder: "you@example.com",
    saveAction: "Save profile",
    savingAction: "Saving...",
    cancelAction: "Cancel",
    savedNotice: "Author profile saved",
    loadFailedError: "Unable to load your author profile right now",
    saveFailedError: "Unable to save your author profile right now",
    invalidWebsiteError: "Please enter a valid http:// or https:// URL",
    invalidEmailError: "Please enter a valid email address",
    invalidNicknameError: "Nickname must be 60 characters or fewer",
  },
  zh: {
    editProfileButton: "作者信息",
    editProfileAria: "编辑我的作者信息",
    modalTitle: "编辑作者信息",
    modalDescription: "所有插件卡片默认显示你的昵称；未填写时将显示 GitHub / Gmail 登录默认 ID",
    closeLabel: "关闭",
    nicknameLabel: "昵称",
    nicknamePlaceholder: "留空则默认显示 @{login}",
    nicknameHint: "将显示在插件卡片与发布者主页上",
    websiteLabel: "个人网址",
    websitePlaceholder: "https://example.com",
    emailLabel: "邮箱",
    emailPlaceholder: "you@example.com",
    saveAction: "保存信息",
    savingAction: "正在保存...",
    cancelAction: "取消",
    savedNotice: "作者信息已保存",
    loadFailedError: "暂时无法加载作者信息",
    saveFailedError: "保存作者信息失败，请稍后重试",
    invalidWebsiteError: "请输入有效的 http:// 或 https:// 网址",
    invalidEmailError: "请输入有效的邮箱地址",
    invalidNicknameError: "昵称长度不能超过 60 个字符",
  },
  ja: {
    editProfileButton: "作者情報",
    editProfileAria: "作者情報を編集",
    modalTitle: "作者情報を編集",
    modalDescription:
      "プラグインカードにはデフォルトでニックネームが表示されます。未設定の場合は GitHub / Google のログイン ID が表示されます",
    closeLabel: "閉じる",
    nicknameLabel: "ニックネーム",
    nicknamePlaceholder: "空欄の場合は @{login} を表示",
    nicknameHint: "プラグインカードと公開者ページに表示されます",
    websiteLabel: "個人サイト",
    websitePlaceholder: "https://example.com",
    emailLabel: "メールアドレス",
    emailPlaceholder: "you@example.com",
    saveAction: "保存する",
    savingAction: "保存中...",
    cancelAction: "キャンセル",
    savedNotice: "作者情報を保存しました",
    loadFailedError: "作者情報を読み込めませんでした",
    saveFailedError: "作者情報を保存できませんでした",
    invalidWebsiteError: "有効な http:// または https:// URL を入力してください",
    invalidEmailError: "有効なメールアドレスを入力してください",
    invalidNicknameError: "ニックネームは 60 文字以内で入力してください",
  },
  ko: {
    editProfileButton: "작성자 정보",
    editProfileAria: "내 작성자 정보 수정",
    modalTitle: "작성자 정보 수정",
    modalDescription:
      "플러그인 카드에는 기본적으로 닉네임이 표시되며, 비워 두면 GitHub / Google 로그인 기본 ID가 표시됩니다",
    closeLabel: "닫기",
    nicknameLabel: "닉네임",
    nicknamePlaceholder: "비워 두면 @{login} 표시",
    nicknameHint: "플러그인 카드와 게시자 페이지에 표시됩니다",
    websiteLabel: "개인 웹사이트",
    websitePlaceholder: "https://example.com",
    emailLabel: "이메일",
    emailPlaceholder: "you@example.com",
    saveAction: "저장",
    savingAction: "저장 중...",
    cancelAction: "취소",
    savedNotice: "작성자 정보가 저장되었습니다",
    loadFailedError: "작성자 정보를 불러오지 못했습니다",
    saveFailedError: "작성자 정보를 저장하지 못했습니다",
    invalidWebsiteError: "유효한 http:// 또는 https:// 주소를 입력해 주세요",
    invalidEmailError: "유효한 이메일 주소를 입력해 주세요",
    invalidNicknameError: "닉네임은 60자 이하로 입력해 주세요",
  },
};

export function getAuthorProfileCopy(language: Language): AuthorProfileCopy {
  return AUTHOR_PROFILE_COPY[language] ?? AUTHOR_PROFILE_COPY.en;
}
