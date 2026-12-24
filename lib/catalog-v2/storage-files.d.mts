import type { OwnershipClaim } from "../submissions/ownership.mjs";

export const MAX_OWNERSHIP_BYTES: number;

export function readRegularFileStamp(filePath: string): string | null;
export function defaultTrustedKeysFile(): string;
export function defaultOwnershipFile(): string;
export function loadBundledOwnershipClaims(ownershipFile: string): Record<string, OwnershipClaim>;
export function computeVerifiedGenerationFingerprint(
  dir: string,
  trustedKeysFile: string,
): string | null;
