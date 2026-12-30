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
  declaredPermissions?: readonly DeclaredPermissionInput[] | ReadonlySet<string>,
): PythonSourceScanResult;

export function scanPythonZip(
  zipPathOrBytes: string | Buffer | Uint8Array | Record<string, unknown>,
  declaredPermissions?: readonly DeclaredPermissionInput[],
  options?: { vendorDir?: string | null; archiveContext?: Record<string, unknown> },
): BytecodeAuditReport;

export function scanPythonZipAsync(
  zipPathOrBytes: string | Buffer | Uint8Array | Record<string, unknown>,
  declaredPermissions?: readonly DeclaredPermissionInput[],
  options?: { vendorDir?: string | null; archiveContext?: Record<string, unknown> },
): Promise<BytecodeAuditReport>;
