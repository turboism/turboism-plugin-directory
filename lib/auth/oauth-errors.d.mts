export type OAuthProviderId = "github" | "discord" | "google";

export type OAuthCallbackErrorCode =
  | "oauth_access_denied"
  | "oauth_flow_invalid"
  | "oauth_state_mismatch"
  | "oauth_not_configured"
  | "oauth_exchange_failed";

export declare const OAUTH_ERROR_QUERY_PARAM: "authError";
export declare const OAUTH_PROVIDER_QUERY_PARAM: "authProvider";
export declare const OAUTH_PROVIDERS: readonly OAuthProviderId[];
export declare const OAUTH_CALLBACK_ERROR_CODES: readonly OAuthCallbackErrorCode[];

export declare function normalizeOAuthProvider(value: unknown): OAuthProviderId | null;
export declare function parseOAuthCallbackErrorParam(value: unknown): OAuthCallbackErrorCode | null;
export declare function normalizeOAuthErrorCode(value: unknown): OAuthCallbackErrorCode;
