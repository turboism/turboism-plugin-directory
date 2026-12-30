// Shared zero-dependency capability constants, permission normalization, risk scoring,
// and finding aggregation for submission static scanners (JVM bytecode and Python AST).

export const CAPABILITY_CATEGORIES = Object.freeze({
  PROCESS_EXECUTION: "process_execution",
  NETWORK_IO: "network_io",
  FILESYSTEM_IO: "filesystem_io",
  NATIVE_OR_UNSAFE: "native_or_unsafe",
  DYNAMIC_LOADING_OR_REFLECTION: "dynamic_loading_or_reflection",
});

export const RISK_LEVELS = Object.freeze({
  LOW: "low",
  MEDIUM: "medium",
  HIGH: "high",
});

import {
  PERMISSION_FILE_READ,
  PERMISSION_FILE_WRITE,
  PERMISSION_HOST_UNSAFE,
  PERMISSION_NETWORK_FETCH,
  PERMISSION_PROCESS_RUN,
} from "../permissions/taxonomy.mjs";

export {
  PERMISSION_FILE_READ,
  PERMISSION_FILE_WRITE,
  PERMISSION_HOST_UNSAFE,
  PERMISSION_NETWORK_FETCH,
  PERMISSION_PROCESS_RUN,
};

/**
 * Normalizes declared plugin.json permissions into a Set of trimmed non-empty permission IDs.
 * Reuses an existing Set directly so archive-level callers can normalize once per archive.
 * Safely ignores non-array inputs, null/malformed entries, and blank strings.
 * @param {unknown} declaredPermissions
 * @returns {Set<string>}
 */
export function normalizeDeclaredPermissions(declaredPermissions) {
  if (declaredPermissions instanceof Set) {
    return declaredPermissions;
  }
  const set = new Set();
  if (!Array.isArray(declaredPermissions)) {
    return set;
  }
  for (const item of declaredPermissions) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed) set.add(trimmed);
    } else if (item && typeof item === "object" && typeof item.id === "string") {
      const trimmed = item.id.trim();
      if (trimmed) set.add(trimmed);
    }
  }
  return set;
}

/**
 * Computes the overall audit risk level from collected findings and undeclared capability categories.
 * @param {readonly { category: string }[]} findings
 * @param {readonly string[]} undeclaredCapabilities
 * @returns {"low" | "medium" | "high"}
 */
export function computeRiskLevel(findings, undeclaredCapabilities) {
  if (findings.length === 0) {
    return RISK_LEVELS.LOW;
  }
  const hasHighRiskCategory = findings.some(
    (finding) =>
      finding.category === CAPABILITY_CATEGORIES.PROCESS_EXECUTION ||
      finding.category === CAPABILITY_CATEGORIES.NATIVE_OR_UNSAFE,
  );
  if (hasHighRiskCategory) {
    return RISK_LEVELS.HIGH;
  }
  if (
    undeclaredCapabilities.includes(CAPABILITY_CATEGORIES.DYNAMIC_LOADING_OR_REFLECTION) ||
    undeclaredCapabilities.length >= 2
  ) {
    return RISK_LEVELS.HIGH;
  }
  return RISK_LEVELS.MEDIUM;
}

/**
 * Returns deterministically sorted findings, sorted unique undeclared capabilities,
 * and the computed risk level without mutating the caller's findings array.
 * @template {{ category: string, className: string, symbol: string, declaredPermissionMatched: boolean }} T
 * @param {readonly T[]} findings
 * @returns {{ findings: T[], undeclaredCapabilities: string[], riskLevel: "low" | "medium" | "high" }}
 */
export function finalizeCapabilityFindings(findings) {
  const sortedFindings = Array.isArray(findings) ? [...findings] : [];
  sortedFindings.sort((a, b) => {
    if (a.category !== b.category) return a.category < b.category ? -1 : 1;
    if (a.className !== b.className) return a.className < b.className ? -1 : 1;
    return a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0;
  });

  const undeclaredCapabilities = [
    ...new Set(
      sortedFindings
        .filter((finding) => !finding.declaredPermissionMatched)
        .map((finding) => finding.category),
    ),
  ].sort();

  const riskLevel = computeRiskLevel(sortedFindings, undeclaredCapabilities);

  return {
    findings: sortedFindings,
    undeclaredCapabilities,
    riskLevel,
  };
}
