export const DEFAULT_OIDC_WORKFLOW_PATH: string;
export const DEFAULT_OIDC_PUBLIC_ORIGIN: string;
export const MAX_WORKFLOW_PATH_LENGTH: number;
export const MAX_ENVIRONMENT_NAME_LENGTH: number;
export const MAX_ASSET_FILE_NAME_LENGTH: number;

export type OidcWorkflowPathErrorCode =
  "workflow_required" | "workflow_traversal" | "workflow_too_long" | "workflow_invalid_format";

export type OidcEnvironmentErrorCode =
  "environment_whitespace" | "environment_too_long" | "environment_control_chars";

export type OidcAssetFileNameErrorCode =
  "asset_whitespace" | "asset_too_long" | "asset_invalid_chars";

export type OidcValidationErrors = {
  workflowPath?: OidcWorkflowPathErrorCode;
  environment?: OidcEnvironmentErrorCode;
  assetFileName?: OidcAssetFileNameErrorCode;
};

export type OidcValidatedValues = {
  workflowPath: string;
  environment: string | null;
  assetFileName: string | null;
};

export function validateOidcWorkflowPath(
  rawWorkflow: string,
): { ok: true; value: string } | { ok: false; code: OidcWorkflowPathErrorCode };

export function validateOidcEnvironment(
  rawEnvironment: string,
): { ok: true; value: string | null } | { ok: false; code: OidcEnvironmentErrorCode };

export function validateOidcAssetFileName(
  rawAssetFileName: string,
): { ok: true; value: string | null } | { ok: false; code: OidcAssetFileNameErrorCode };

export function validateOidcSetupInputs(input: {
  workflowPath: string;
  environment?: string;
  assetFileName?: string;
}):
  | { ok: true; values: OidcValidatedValues; errors: OidcValidationErrors }
  | { ok: false; errors: OidcValidationErrors };

export function formatYamlScalar(value: string): string;

export function generatePublishersManifestSnippet(options: {
  workflowPath: string;
  environment?: string | null;
  publisherLogin?: string | null;
}): string;

export function generateGitHubActionsWorkflowYaml(options: {
  ownerRepo: string;
  origin: string;
  endpointUrl: string;
  environment?: string | null;
  assetFileName?: string | null;
  dryRun?: boolean;
}): string;
