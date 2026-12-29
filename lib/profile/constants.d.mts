export const MAX_NICKNAME_LENGTH: number;
export const MAX_WEBSITE_LENGTH: number;
export const MAX_EMAIL_LENGTH: number;

export interface AuthorProfilePayload {
  login: string;
  provider: "github" | "discord" | "google";
  nickname: string;
  website: string;
  email: string;
  updatedAt: string | null;
}
