import type { AuthorProfileCopy } from "@/lib/i18n/author-profile";
import type { AuthorProfilePayload } from "@/lib/profile/constants.mjs";

export type AuthorProfileModalStatus = "idle" | "loading" | "ready" | "load_error" | "saving";

export interface AuthorProfileFormFields {
  nickname: string;
  website: string;
  email: string;
}

export interface AuthorProfileErrorState {
  kind: "load" | "save";
  code?: string;
}

export interface AuthorProfileModalState {
  status: AuthorProfileModalStatus;
  fields: AuthorProfileFormFields;
  baselineProfile: AuthorProfileFormFields | null;
  error: AuthorProfileErrorState | null;
  saved: boolean;
  showDiscardConfirm: boolean;
  retryCount: number;
}

export type AuthorProfileModalAction =
  | {
      type: "OPEN";
      initialProfile?: Pick<AuthorProfilePayload, "nickname" | "website" | "email"> | null;
    }
  | { type: "CLOSE" }
  | { type: "LOAD_SUCCESS"; profile: Pick<AuthorProfilePayload, "nickname" | "website" | "email"> }
  | { type: "LOAD_ERROR"; code?: string }
  | { type: "RETRY_LOAD" }
  | { type: "UPDATE_FIELD"; field: keyof AuthorProfileFormFields; value: string }
  | { type: "SAVE_START" }
  | { type: "SAVE_SUCCESS"; profile: Pick<AuthorProfilePayload, "nickname" | "website" | "email"> }
  | { type: "SAVE_ERROR"; code?: string }
  | { type: "SHOW_DISCARD_CONFIRM" }
  | { type: "DISMISS_DISCARD_CONFIRM" };

const EMPTY_PROFILE_FIELDS: AuthorProfileFormFields = {
  nickname: "",
  website: "",
  email: "",
};

function toProfileFields(
  profile?: Pick<AuthorProfilePayload, "nickname" | "website" | "email"> | null,
): AuthorProfileFormFields {
  if (!profile) {
    return { ...EMPTY_PROFILE_FIELDS };
  }
  return {
    nickname: profile.nickname ?? "",
    website: profile.website ?? "",
    email: profile.email ?? "",
  };
}

/**
 * Compares the current form fields against the loaded remote baseline using the
 * same whitespace trimming rules as backend validation.
 */
export function isAuthorProfileDirty(
  fields: AuthorProfileFormFields,
  baselineProfile: AuthorProfileFormFields | null,
): boolean {
  if (!baselineProfile) return false;
  return (
    fields.nickname.trim() !== baselineProfile.nickname.trim() ||
    fields.website.trim() !== baselineProfile.website.trim() ||
    fields.email.trim() !== baselineProfile.email.trim()
  );
}

/**
 * Maps known backend author-profile error codes to localized UI copy and never
 * passes through raw English server fallback messages.
 */
export function resolveProfileErrorMessage(
  code: string | undefined,
  copy: AuthorProfileCopy,
  kind: "load" | "save" = "save",
): string {
  switch (code) {
    case "invalid_nickname":
      return copy.invalidNicknameError;
    case "invalid_website":
      return copy.invalidWebsiteError;
    case "invalid_email":
      return copy.invalidEmailError;
    case "auth_required":
      return copy.authRequiredError;
    case "invalid_request":
      return copy.invalidRequestError;
    case "profile_unavailable":
      return copy.profileUnavailableError;
    default:
      return kind === "load" ? copy.loadFailedError : copy.saveFailedError;
  }
}

export function createInitialAuthorProfileModalState(
  open: boolean,
  initialProfile?: Pick<AuthorProfilePayload, "nickname" | "website" | "email"> | null,
): AuthorProfileModalState {
  if (open) {
    return {
      status: "loading",
      fields: toProfileFields(initialProfile),
      baselineProfile: null,
      error: null,
      saved: false,
      showDiscardConfirm: false,
      retryCount: 0,
    };
  }
  return {
    status: "idle",
    fields: toProfileFields(initialProfile),
    baselineProfile: null,
    error: null,
    saved: false,
    showDiscardConfirm: false,
    retryCount: 0,
  };
}

export function authorProfileModalReducer(
  state: AuthorProfileModalState,
  action: AuthorProfileModalAction,
): AuthorProfileModalState {
  switch (action.type) {
    case "OPEN":
      return {
        status: "loading",
        fields: toProfileFields(action.initialProfile),
        baselineProfile: null,
        error: null,
        saved: false,
        showDiscardConfirm: false,
        retryCount: 0,
      };
    case "CLOSE":
      return {
        status: "idle",
        fields: { ...EMPTY_PROFILE_FIELDS },
        baselineProfile: null,
        error: null,
        saved: false,
        showDiscardConfirm: false,
        retryCount: 0,
      };
    case "LOAD_SUCCESS": {
      if (state.status !== "loading") return state;
      const loaded = toProfileFields(action.profile);
      return {
        ...state,
        status: "ready",
        fields: loaded,
        baselineProfile: loaded,
        error: null,
        saved: false,
        showDiscardConfirm: false,
      };
    }
    case "LOAD_ERROR": {
      if (state.status !== "loading") return state;
      return {
        ...state,
        status: "load_error",
        baselineProfile: null,
        error: { kind: "load", code: action.code },
        saved: false,
        showDiscardConfirm: false,
      };
    }
    case "RETRY_LOAD": {
      if (state.status !== "load_error") return state;
      return {
        ...state,
        status: "loading",
        baselineProfile: null,
        error: null,
        saved: false,
        showDiscardConfirm: false,
        retryCount: state.retryCount + 1,
      };
    }
    case "UPDATE_FIELD": {
      if (state.status !== "ready") return state;
      const nextFields: AuthorProfileFormFields = {
        ...state.fields,
        [action.field]: action.value,
      };
      return {
        ...state,
        fields: nextFields,
        error: null,
        saved: false,
        showDiscardConfirm:
          state.showDiscardConfirm && isAuthorProfileDirty(nextFields, state.baselineProfile),
      };
    }
    case "SAVE_START": {
      if (state.status !== "ready") return state;
      return {
        ...state,
        status: "saving",
        error: null,
        saved: false,
        showDiscardConfirm: false,
      };
    }
    case "SAVE_SUCCESS": {
      if (state.status !== "saving") return state;
      const synced = toProfileFields(action.profile);
      return {
        ...state,
        status: "ready",
        fields: synced,
        baselineProfile: synced,
        error: null,
        saved: true,
        showDiscardConfirm: false,
      };
    }
    case "SAVE_ERROR": {
      if (state.status !== "saving") return state;
      return {
        ...state,
        status: "ready",
        error: { kind: "save", code: action.code },
        saved: false,
        showDiscardConfirm: false,
      };
    }
    case "SHOW_DISCARD_CONFIRM": {
      if (state.status === "saving") return state;
      if (!isAuthorProfileDirty(state.fields, state.baselineProfile)) return state;
      return {
        ...state,
        showDiscardConfirm: true,
      };
    }
    case "DISMISS_DISCARD_CONFIRM": {
      if (!state.showDiscardConfirm) return state;
      return {
        ...state,
        showDiscardConfirm: false,
      };
    }
    default:
      return state;
  }
}

export type AuthorProfileCloseDecision = "ignore" | "confirm_discard" | "close";

/**
 * Evaluates a user-initiated close request (backdrop click, Escape, close button, or Cancel).
 */
export function evaluateAuthorProfileCloseRequest(
  state: AuthorProfileModalState,
): AuthorProfileCloseDecision {
  if (state.status === "saving") {
    return "ignore";
  }
  if (isAuthorProfileDirty(state.fields, state.baselineProfile)) {
    return "confirm_discard";
  }
  return "close";
}
