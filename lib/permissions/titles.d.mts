export type PermissionTitleLocale = "ko" | "en" | "zh" | "ja";

export declare const PERMISSION_TITLES: Readonly<
  Record<PermissionTitleLocale, Readonly<Record<string, string>>>
>;

export declare const PERMISSION_NAMESPACE_SHORT_LABELS: Readonly<
  Record<PermissionTitleLocale, Readonly<Record<"file" | "network" | "process" | "host", string>>>
>;

export declare const PERMISSION_SWITCH_HINTS: Readonly<Record<PermissionTitleLocale, string>>;
