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

export function buildProfileActorKey(session: {
  githubId: number;
  provider?: "github" | "discord" | "google";
}): string;

export function toPublicProfilePayload(
  session: {
    login: string;
    provider?: "github" | "discord" | "google";
  },
  record?: {
    nickname?: string;
    website?: string;
    email?: string;
    updatedAt?: string | null;
  } | null,
): AuthorProfilePayload;

export function resolveAuthorDisplayName(input?: {
  nickname?: string | null;
  ownerLogin?: string | null;
  fallbackAuthor?: string | null;
}): string;

export function validateAuthorProfileInput(
  raw: unknown,
):
  | { ok: true; value: { nickname: string; website: string; email: string } }
  | { ok: false; code: string; message: string };

export function handleGetAuthorProfile(
  request: Request,
  options?: {
    env?: Record<string, string | undefined>;
    sqlImpl?: { query: (sql: string, params?: unknown[]) => Promise<unknown[]> };
  },
): Promise<Response>;

export function handleUpsertAuthorProfile(
  request: Request,
  options?: {
    env?: Record<string, string | undefined>;
    sqlImpl?: { query: (sql: string, params?: unknown[]) => Promise<unknown[]> };
  },
): Promise<Response>;
