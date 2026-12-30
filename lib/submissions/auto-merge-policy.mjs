// Zero-dependency, client-safe auto-merge security policy gate shared between
// the server submission pipeline and the Step 2 preflight wizard UI.

/**
 * Pure policy gate evaluating whether a validated SubmissionManifest (or
 * preflight preview audit payload) is eligible for automatic squash-merge or
 * must be held for manual maintainer security review.
 * @param {object | null | undefined} manifest
 * @returns {{ eligible: boolean, manualReviewReasons: Array<{ code: string, message: string, details?: string[] }> }}
 */
export function evaluateAutoMergeEligibility(manifest) {
  const audit = manifest?.bytecodeAudit;
  const manualReviewReasons = [];

  if (!audit || typeof audit !== "object") {
    manualReviewReasons.push({
      code: "missing_security_audit",
      message: "Static security audit report is missing.",
    });
    return {
      eligible: false,
      manualReviewReasons,
    };
  }

  if (audit?.riskLevel === "high") {
    manualReviewReasons.push({
      code: "high_risk_level",
      message: "Static security audit reported high risk level.",
    });
  }

  const undeclared = Array.isArray(audit?.undeclaredCapabilities)
    ? audit.undeclaredCapabilities.filter((item) => typeof item === "string" && item.length > 0)
    : [];
  if (undeclared.length > 0) {
    manualReviewReasons.push({
      code: "undeclared_capabilities",
      message: `Undeclared sensitive capabilities detected: ${undeclared.join(", ")}.`,
      details: [...undeclared],
    });
  }

  const nativeExtensionFiles = Array.isArray(audit?.nativeExtensionFiles)
    ? audit.nativeExtensionFiles.filter((item) => typeof item === "string" && item.length > 0)
    : [];
  if (nativeExtensionFiles.length > 0) {
    manualReviewReasons.push({
      code: "native_extension_binaries",
      message: `Package contains native extension binaries: ${nativeExtensionFiles.join(", ")}.`,
      details: [...nativeExtensionFiles],
    });
  }

  if (audit?.status === "skipped-python") {
    manualReviewReasons.push({
      code: "skipped_python_audit",
      message: "Python static AST audit was skipped.",
    });
  }

  return {
    eligible: manualReviewReasons.length === 0,
    manualReviewReasons,
  };
}
