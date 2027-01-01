export type PermissionRiskTier = "system" | "model_data" | "editor_ui";

export type SystemPermissionNamespace = "file" | "network" | "process" | "host";

export type PermissionNamespaceKey =
  | SystemPermissionNamespace
  | "cubism"
  | "config"
  | "mcp"
  | "action"
  | "event"
  | "performance"
  | "plugin"
  | "ui"
  | "unknown";

export interface DirectoryPermissionSummary {
  total: number;
  hasSystemAccess: boolean;
  systemPermissionIds?: string[];
  systemNamespaces?: SystemPermissionNamespace[];
}

export interface PermissionTaxonomyEntry {
  readonly riskTier: PermissionRiskTier;
  readonly namespaceKey: PermissionNamespaceKey;
}

export interface PermissionClassification {
  id: string;
  riskTier: PermissionRiskTier;
  isSystem: boolean;
  known: boolean;
  namespaceKey: PermissionNamespaceKey;
}

export interface ClassifiedPermission<T extends { id: string }> {
  permission: T;
  classification: PermissionClassification;
}

export interface PermissionRiskGroup<T extends { id: string }> {
  tier: PermissionRiskTier;
  permissions: ClassifiedPermission<T>[];
}

export interface PermissionRiskSummary<T extends { id: string }> {
  total: number;
  hasSystemAccess: boolean;
  systemPermissions: ClassifiedPermission<T>[];
  counts: Record<PermissionRiskTier, number>;
  groups: PermissionRiskGroup<T>[];
}

export type ReleaseDiffPermissionStatus = "added" | "removed" | "unchanged";

export interface ClassifiedReleaseDiffPermission<T extends { id: string; scope: string }> {
  permission: T;
  classification: PermissionClassification;
  status: ReleaseDiffPermissionStatus;
}

export interface ClassifiedReleaseDiffPermissions<T extends { id: string; scope: string }> {
  selected: ClassifiedReleaseDiffPermission<T>[];
  latest: ClassifiedReleaseDiffPermission<T>[];
  addedSystemCount: number;
}

export interface PermissionTitleLabels {
  byId?: Record<string, string>;
  byNamespace?: Record<string, string>;
}

export const PERMISSION_PROCESS_RUN: "turboism.process.run";
export const PERMISSION_NETWORK_FETCH: "turboism.network.fetch";
export const PERMISSION_FILE_READ: "turboism.file.read";
export const PERMISSION_FILE_WRITE: "turboism.file.write";
export const PERMISSION_HOST_UNSAFE: "turboism.host.unsafe";

export const SENSITIVE_SYSTEM_PERMISSIONS: readonly string[];
export const SYSTEM_PERMISSION_NAMESPACES: readonly SystemPermissionNamespace[];
export const PERMISSION_RISK_TIERS: Readonly<{
  SYSTEM: "system";
  MODEL_DATA: "model_data";
  EDITOR_UI: "editor_ui";
}>;
export const PERMISSION_RISK_TIER_ORDER: readonly PermissionRiskTier[];
export const PERMISSION_TAXONOMY: Readonly<Record<string, PermissionTaxonomyEntry>>;
export const CANONICAL_PERMISSION_IDS: readonly string[];

export function isKnownPermissionId(permissionId: unknown): boolean;
export function classifyPermission(permissionId: unknown): PermissionClassification;
export function permissionIdentityKey(permission: { id?: string; scope?: string }): string;
export function groupPermissionsByRiskTier<T extends { id: string }>(
  permissions: readonly T[] | null | undefined,
): PermissionRiskGroup<T>[];
export function summarizePermissionRisks<T extends { id: string }>(
  permissions: readonly T[] | null | undefined,
): PermissionRiskSummary<T>;
export function buildCompactPermissionSummary<T extends { id: string }>(
  permissions: readonly T[] | null | undefined,
): DirectoryPermissionSummary;
export function classifyReleaseDiffPermissions<T extends { id: string; scope: string }>(
  diffPermissions:
    | {
        selected?: readonly T[];
        latest?: readonly T[];
        addedInLatest?: readonly T[];
        removedInLatest?: readonly T[];
      }
    | null
    | undefined,
): ClassifiedReleaseDiffPermissions<T>;
export function resolvePermissionTitle(
  permissionId: string,
  labels: PermissionTitleLabels | null | undefined,
): string;
