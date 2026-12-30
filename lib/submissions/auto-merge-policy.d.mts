import type { BytecodeAuditReport } from "./bytecode-scan.d.mts";
import type { SubmissionManifest } from "./preflight.d.mts";

export type AutoMergeManualReviewReasonCode =
  | "missing_security_audit"
  | "high_risk_level"
  | "undeclared_capabilities"
  | "native_extension_binaries"
  | "skipped_python_audit";

export interface AutoMergeManualReviewReason {
  code: AutoMergeManualReviewReasonCode;
  message: string;
  details?: string[];
}

export interface AutoMergeEligibility {
  eligible: boolean;
  manualReviewReasons: AutoMergeManualReviewReason[];
}

export type AutoMergePolicyInput =
  SubmissionManifest | { bytecodeAudit?: Partial<BytecodeAuditReport> | null } | null | undefined;

export function evaluateAutoMergeEligibility(manifest: AutoMergePolicyInput): AutoMergeEligibility;
