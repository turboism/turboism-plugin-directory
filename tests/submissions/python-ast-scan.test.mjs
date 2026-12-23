import assert from "node:assert/strict";
import test from "node:test";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import { scanPythonSource, scanPythonZip } from "../../lib/submissions/python-ast-scan.mjs";
import { formatBytecodeAuditMarkdown } from "../../lib/submissions/bytecode-scan.mjs";
import { runSubmissionPreflight } from "../../lib/submissions/preflight.mjs";
import { OWNERSHIP_FORMAT, OWNERSHIP_SCHEMA_VERSION } from "../../lib/submissions/ownership.mjs";

const DIRECTORY_REPO = "turboism/turboism-plugin-directory";

function makePythonZipWithSource(sourceCode, permissions = ["turboism.action.register"]) {
  const descriptor = {
    schemaVersion: 2,
    id: "com.example.py-audit",
    name: "Python Audit Sample",
    version: "1.0.0",
    description: "Python plugin for AST audit testing.",
    language: "py",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    authors: [{ name: "Audit Tester" }],
    permissions,
  };
  return makeZip([
    { name: "py-audit/plugin.json", data: JSON.stringify(descriptor) },
    { name: "py-audit/main.py", data: sourceCode },
  ]);
}

test("Python AST scanner detects subprocess, socket, eval, ctypes, and filesystem writes", () => {
  const source = [
    "import subprocess as sp",
    "import socket",
    "import ctypes",
    "from pathlib import Path",
    "",
    "def enable():",
    "    sp.run(['echo', 'hi'])",
    "    s = socket.socket()",
    "    s.connect(('example.com', 443))",
    "    eval('1 + 1')",
    "    ctypes.CDLL('libc.so.6')",
    "    Path('/tmp/out.txt').write_text('hello')",
    "    open('/tmp/other.txt', 'w')",
  ].join("\n");

  const zipBytes = makePythonZipWithSource(source, []);
  const report = scanPythonZip(zipBytes, []);

  assert.equal(report.status, "python-ast");
  assert.equal(report.scannedClassCount, 1);
  assert.equal(report.riskLevel, "high");
  assert.deepEqual(report.undeclaredCapabilities, [
    "dynamic_loading_or_reflection",
    "filesystem_io",
    "native_or_unsafe",
    "network_io",
    "process_execution",
  ]);
  assert.ok(
    report.findings.some(
      (f) => f.category === "process_execution" && f.symbol.includes("subprocess"),
    ),
  );
  assert.ok(
    report.findings.some((f) => f.category === "network_io" && f.symbol.includes("socket")),
  );
  assert.ok(
    report.findings.some(
      (f) => f.category === "dynamic_loading_or_reflection" && f.symbol === "eval",
    ),
  );
  assert.ok(
    report.findings.some((f) => f.category === "native_or_unsafe" && f.symbol.includes("ctypes")),
  );
  assert.ok(
    report.findings.some((f) => f.category === "filesystem_io" && f.symbol.includes("write_text")),
  );
});

test("Python AST scanner matches declared permissions and clears undeclaredCapabilities", () => {
  const source = [
    "import socket",
    "def fetch():",
    "    return socket.create_connection(('example.com', 443))",
  ].join("\n");

  const zipBytes = makePythonZipWithSource(source, ["turboism.network.fetch"]);
  const report = scanPythonZip(zipBytes, [{ id: "turboism.network.fetch" }]);

  assert.equal(report.status, "python-ast");
  assert.equal(report.riskLevel, "medium");
  assert.deepEqual(report.undeclaredCapabilities, []);
  assert.ok(report.findings.length > 0);
  assert.ok(report.findings.every((f) => f.declaredPermissionMatched));
});

test("Python AST scanner ignores comments and string literals", () => {
  const source = [
    "# import subprocess; eval('bad'); socket.connect()",
    'DOC = """',
    "import ctypes",
    "subprocess.Popen(['rm', '-rf', '/'])",
    "exec('evil')",
    '"""',
    'MSG = \'open("/etc/passwd", "w")\'',
    "",
    "def enable():",
    "    return MSG",
  ].join("\n");

  const res = scanPythonSource(source, "main.py", []);
  assert.deepEqual(res.findings, []);
});

test("Python preflight returns non-skipped python-ast audit with undeclared findings", () => {
  const source = [
    "import subprocess",
    "import socket",
    "def enable():",
    "    subprocess.Popen(['id'])",
    "    socket.socket()",
    "    eval('2+2')",
  ].join("\n");
  const zipBytes = makePythonZipWithSource(source, ["turboism.action.register"]);

  const result = runSubmissionPreflight({
    jarPathOrBytes: zipBytes,
    slug: "py-audit-sample",
    assetFileName: "py-audit-sample.zip",
    artifactUrl: `https://github.com/${DIRECTORY_REPO}/releases/download/third-party-py-audit-sample-v1.0.0/py-audit-sample.zip`,
    releaseUrl: `https://github.com/${DIRECTORY_REPO}/releases/tag/third-party-py-audit-sample-v1.0.0`,
    publishedAt: "2026-09-01T00:00:00Z",
    sourceRevision: "b".repeat(40),
    submitter: {
      githubId: 889002,
      login: "py-samples",
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: 1309015710,
      url: `https://github.com/${DIRECTORY_REPO}`,
      releaseTag: "third-party-py-audit-sample-v1.0.0",
    },
    catalog: {
      format: "turboism.plugin.catalog",
      schemaVersion: 2,
      catalogVersion: 1,
      publishedAt: "2026-09-01T00:00:00Z",
      plugins: [],
    },
    ownership: {
      format: OWNERSHIP_FORMAT,
      schemaVersion: OWNERSHIP_SCHEMA_VERSION,
      claims: {},
    },
  });

  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const audit = result.manifest.bytecodeAudit;
  assert.equal(audit.status, "python-ast");
  assert.equal(audit.scannedClassCount, 1);
  assert.equal(audit.riskLevel, "high");
  assert.deepEqual(audit.undeclaredCapabilities, [
    "dynamic_loading_or_reflection",
    "network_io",
    "process_execution",
  ]);
  const md = formatBytecodeAuditMarkdown(audit);
  assert.match(md, /### Python AST Static Audit/);
  assert.match(md, /Scanned Python files/);
});

test("Python AST scanner enforces file count limit", () => {
  const entries = [];
  for (let i = 0; i < 513; i += 1) {
    entries.push({ name: `pkg/mod_${i}.py`, data: "x = 1\n" });
  }
  const zipBytes = makeZip(entries);
  assert.throws(() => scanPythonZip(zipBytes, []), /more than 512 \.py files/);
});

test("Python AST scanner analyzes f-string expressions and aliased dynamic builtins", () => {
  const fStringSource = [
    'name = "demo"',
    'msg = f"Hello {name}"',
    "hidden = f\"{__import__('subprocess').run(['id'])}\"",
    "alias = eval",
    'alias("1 + 1")',
    'builtins_map = __builtins__["eval"]("2 + 2")',
  ].join("\n");
  const result = scanPythonSource(fStringSource, "main.py", []);
  assert.ok(
    result.findings.some(
      (finding) =>
        finding.category === "dynamic_loading_or_reflection" &&
        finding.symbol === "token __import__",
    ),
    "f-string expression imports must be analyzed",
  );
  assert.ok(
    result.findings.some(
      (finding) =>
        finding.category === "dynamic_loading_or_reflection" && finding.symbol === "token eval",
    ),
    "aliased eval references must be detected",
  );
  assert.ok(
    result.findings.some(
      (finding) =>
        finding.category === "dynamic_loading_or_reflection" &&
        finding.symbol === "token __builtins__",
    ),
    "__builtins__ subscript access must be detected",
  );
  assert.ok(
    !result.findings.some((finding) => finding.symbol.includes("Hello")),
    "plain f-string literal text must not create findings",
  );

  const benign = scanPythonSource('label = f"count={len(items)}"', "ok.py", []);
  assert.ok(
    !benign.findings.some((finding) => finding.category === "dynamic_loading_or_reflection"),
  );
});
