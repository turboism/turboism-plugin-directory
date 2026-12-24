import type {
  BytecodeAuditReport,
  BytecodeFinding,
  DeclaredPermissionInput,
} from "./bytecode-scan.mjs";

export interface PythonSourceScanResult {
  fileName: string;
  findings: BytecodeFinding[];
}

export function scanPythonSource(
  source: string,
  entryName?: string,
  declaredPermissions?: readonly DeclaredPermissionInput[],
): PythonSourceScanResult;

export function scanPythonZip(
  zipPathOrBytes: string | Buffer | Uint8Array,
  declaredPermissions?: readonly DeclaredPermissionInput[],
  options?: { vendorDir?: string },
): BytecodeAuditReport;
