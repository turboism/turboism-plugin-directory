import type { BytecodeAuditReport } from "./bytecode-scan.d.mts";
import type { OwnershipRegistry } from "./ownership.d.mts";

export const SUBMISSION_FORMAT: "turboism.plugin.submission";
export const SUBMISSION_SCHEMA_VERSION: 1;
export const REVIEWED_THIRD_PARTY_TRUST: "reviewed-third-party";

export interface PreflightIssue {
  path: string;
  message: string;
  code?: string;
  params?: Record<string, string | number>;
}

export type SubmissionVerificationReason =
  | "repo_owner"
  | "org_public_member"
  | "publishers_manifest"
  | "direct_package_upload"
  | "trusted_ci_workflow";

export interface SubmissionSubmitterInput {
  githubId: number;
  login: string;
  name?: string;
  verificationReason?: SubmissionVerificationReason;
}

export interface SubmissionRepositoryInput {
  id: number;
  url: string;
  releaseTag: string;
  fullName?: string;
  defaultBranch?: string;
}

export interface SubmissionOverridesInput {
  author?: string;
  homepageUrl?: string;
  supportUrl?: string;
  summaryOverrides?: Partial<Record<"en" | "zh" | "zh-Hans" | "zh-Hant" | "ja" | "ko", string>>;
  changelogs?: string | Partial<Record<"en" | "zh" | "ja" | "ko", string>>;
}

export interface SubmissionPreflightInput {
  jarPathOrBytes: string | Buffer | Uint8Array;
  archiveContext?: Record<string, unknown>;
  slug: string;
  assetFileName: string;
  artifactUrl: string;
  releaseUrl: string;
  channel?: "stable" | "preview";
  publishedAt: string;
  sourceRevision: string;
  submitter: SubmissionSubmitterInput;
  repository: SubmissionRepositoryInput;
  catalog: { plugins: Array<Record<string, unknown>> };
  ownership: OwnershipRegistry;
  repoReadmes?: Partial<Record<"en" | "zh" | "ja" | "ko", string>>;
  repoChangelogs?: Partial<Record<"en" | "zh" | "ja" | "ko", string>>;
  submittedAt?: string;
  overrides?: SubmissionOverridesInput;
}

export interface SubmissionManifest {
  format: "turboism.plugin.submission";
  schemaVersion: 1;
  submittedAt: string;
  submitter: {
    githubId: number;
    login: string;
    name: string;
    verificationReason: string;
  };
  repository: {
    id: number;
    fullName: string;
    url: string;
    defaultBranch: string;
    releaseTag: string;
    releaseUrl: string;
    sourceRevision: string;
    publishedAt: string;
  };
  overrides?: {
    author?: string;
    homepageUrl?: string;
    supportUrl?: string;
    summaryOverrides?: Record<string, string>;
    changelogs?: Partial<Record<"en" | "zh" | "ja" | "ko", string>>;
  };
  plugin: Record<string, unknown>;
  release: Record<string, unknown>;
  bytecodeAudit: BytecodeAuditReport;
  readmes: Partial<Record<"en" | "zh" | "ja" | "ko", string>>;
  changelogs?: Partial<Record<"en" | "zh" | "ja" | "ko", string>>;
}

export type SubmissionPreflightResult =
  | { ok: true; manifest: SubmissionManifest; isFirstClaim: boolean }
  | { ok: false; errors: PreflightIssue[] };

export type ValidateSubmissionManifestResult =
  { ok: true; manifest: SubmissionManifest } | { ok: false; errors: PreflightIssue[] };

export type NormalizeOverridesResult =
  | {
      ok: true;
      overrides: {
        author?: string;
        homepageUrl?: string;
        supportUrl?: string;
        summaryOverrides?: Record<string, string>;
        changelogs?: Partial<Record<"en" | "zh" | "ja" | "ko", string>>;
      };
    }
  | { ok: false; errors: PreflightIssue[] };

export interface FinalizeDirectUploadManifestInput {
  manifest: SubmissionManifest;
  artifactUrl: string;
  releaseUrl: string;
  publishedAt: string;
  sourceRevision: string;
  repository: SubmissionRepositoryInput;
  submittedAt?: string;
}

export function normalizeSubmissionOverrides(rawOverrides: unknown): NormalizeOverridesResult;
export function parseJavaProperties(content: string): Record<string, string>;
export function validateSubmissionManifest(manifest: unknown): ValidateSubmissionManifestResult;
export function finalizeDirectUploadManifest(
  input: FinalizeDirectUploadManifestInput,
): ValidateSubmissionManifestResult;
export function validatePep440RequiresPython(
  specifier: string,
): { ok: true } | { ok: false; message: string };
export function runSubmissionPreflight(input: SubmissionPreflightInput): SubmissionPreflightResult;
export function runSubmissionPreflightAsync(
  input: SubmissionPreflightInput,
): Promise<SubmissionPreflightResult>;
