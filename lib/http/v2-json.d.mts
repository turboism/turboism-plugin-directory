export const JSON_CONTENT_TYPE: "application/json";
export const NO_STORE_CACHE: "private, no-store";
export const MAX_PLUGIN_ID_LENGTH: 128;
export const RE_PLUGIN_ID: RegExp;

export type JsonResponseBuilder = (
  payload: unknown,
  status?: number,
  extraHeaders?: Record<string, string>,
  setCookies?: string[],
) => Response;

export type ErrorResponseBuilder = (
  status: number,
  code: string,
  message: string,
  extraHeaders?: Record<string, string>,
) => Response;

export interface JsonResponderOptions {
  corsHeaders?: Readonly<Record<string, string>>;
}

export interface JsonResponder {
  jsonResponse: JsonResponseBuilder;
  errorResponse: ErrorResponseBuilder;
}

export function createJsonResponder(options?: JsonResponderOptions): JsonResponder;

export function validatePluginId(raw: unknown): string;

export function invalidPluginIdResponse(
  errorResponse: ErrorResponseBuilder,
  message?: string,
): Response;

export type RequirePluginIdResult =
  { ok: true; pluginId: string } | { ok: false; response: Response };

export function requirePluginId(
  raw: unknown,
  errorResponse: ErrorResponseBuilder,
  message?: string,
): RequirePluginIdResult;

export interface ReadBoundedJsonBodyOptions {
  maxBytes: number;
  tooLargeStatus?: number;
  tooLargeErrorMessage?: string;
  emptyErrorMessage?: string;
  requireJsonContentType?: boolean;
}

export type BoundedJsonBodyResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status: number; code?: string; error: string };

export function readBoundedJsonBody(
  request: Request,
  options: ReadBoundedJsonBodyOptions,
): Promise<BoundedJsonBodyResult>;
