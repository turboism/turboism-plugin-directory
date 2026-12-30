export type CapabilityCategory =
  | "process_execution"
  | "network_io"
  | "filesystem_io"
  | "native_or_unsafe"
  | "dynamic_loading_or_reflection";

export type CapabilityRiskLevel = "low" | "medium" | "high";

export const CAPABILITY_CATEGORIES: Readonly<{
  PROCESS_EXECUTION: "process_execution";
  NETWORK_IO: "network_io";
  FILESYSTEM_IO: "filesystem_io";
  NATIVE_OR_UNSAFE: "native_or_unsafe";
  DYNAMIC_LOADING_OR_REFLECTION: "dynamic_loading_or_reflection";
}>;

export const RISK_LEVELS: Readonly<{
  LOW: "low";
  MEDIUM: "medium";
  HIGH: "high";
}>;

export const PERMISSION_PROCESS_RUN: "turboism.process.run";
export const PERMISSION_NETWORK_FETCH: "turboism.network.fetch";
export const PERMISSION_FILE_READ: "turboism.file.read";
export const PERMISSION_FILE_WRITE: "turboism.file.write";
export const PERMISSION_HOST_UNSAFE: "turboism.host.unsafe";

export interface CapabilityFinding {
  category: CapabilityCategory;
  className: string;
  symbol: string;
  declaredPermissionMatched: boolean;
}

export type DeclaredPermissionInput = string | { id: string };

export interface FinalizedCapabilityFindings<T extends CapabilityFinding = CapabilityFinding> {
  findings: T[];
  undeclaredCapabilities: CapabilityCategory[];
  riskLevel: CapabilityRiskLevel;
}

export function normalizeDeclaredPermissions(
  declaredPermissions?: readonly DeclaredPermissionInput[] | ReadonlySet<string> | unknown,
): Set<string>;

export function computeRiskLevel(
  findings: readonly Pick<CapabilityFinding, "category">[],
  undeclaredCapabilities: readonly CapabilityCategory[],
): CapabilityRiskLevel;

export function finalizeCapabilityFindings<T extends CapabilityFinding>(
  findings: readonly T[],
): FinalizedCapabilityFindings<T>;
